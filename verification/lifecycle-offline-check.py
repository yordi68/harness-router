"""Real Pi reload, process restart, tree navigation, quota checkpoints and resume."""
import json
import os
from pathlib import Path
import select
import subprocess
import tempfile
import time
import uuid
root=Path(__file__).resolve().parent.parent
summaries=[]
class Pi:
    def __init__(self,store,scenario,session='main'):
        self.name='router-lifecycle-'+uuid.uuid4().hex[:10];self.pending=b'';self.records=[];self.notifications=[];self.settled=0
        setup=r'''set -eu
mkdir -p /tmp/pi-test /shared/work/auth
printf '%s\n' '{"scripts":{"test":"node test.cjs"}}' > /shared/work/package.json
printf '%s\n' 'process.exit(require("fs").readFileSync("/shared/test-result","utf8")==="pass"?0:1)' > /shared/work/test.cjs
if [ ! -f /shared/work/source.txt ]; then printf '%s\n' 'original source' > /shared/work/source.txt; fi
printf '%s\n' 'Public sensitive fixture' > /shared/work/auth/note.txt
cd /shared/work
exec /workspace/node_modules/.bin/pi --offline --mode rpc --session /shared/SESSION.jsonl \
 --no-mcp --no-extensions --no-skills --no-prompt-templates --no-context-files --no-themes \
 --tools read,bash --model routed-harness/auto --thinking off --system-prompt 'Offline lifecycle fixture.' \
 -e /learning/src/index.ts -e /learning/verification/lifecycle-fixture.ts
'''.replace('SESSION',session)
        cmd=['docker','run','--rm','--pull','never','-i','--network','none','--name',self.name,
          '-e','PI_CODING_AGENT_DIR=/tmp/pi-test','-e','ROUTER_TASK_ID=lifecycle-'+scenario,'-e','ROUTER_BUDGET_DIR=/shared/budgets',
          '-e','ROUTER_EVIDENCE_KIND=scripted-offline','-e','CLOUDFLARE_ACCOUNT_ID='+'0'*32,'-e','CLOUDFLARE_API_TOKEN=offline-placeholder','-e','GEMINI_API_KEY=offline-placeholder','-v',f'{store}:/shared']
        for folder in ['src','config','verification']:cmd+=['-v',f'{root/folder}:/learning/{folder}:ro']
        cmd+=['--entrypoint','sh','trp2-routed-harness-dev:0.1.0','-c',setup]
        self.child=subprocess.Popen(cmd,stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.PIPE)
        self.ask('set_auto_retry',enabled=False);self.ask('set_auto_compaction',enabled=False)
    def receive(self,deadline):
        while b'\n' not in self.pending:
            left=deadline-time.monotonic()
            if left<=0 or not select.select([self.child.stdout],[],[],left)[0]:raise TimeoutError('Offline Pi lifecycle timed out')
            chunk=os.read(self.child.stdout.fileno(),65536)
            if not chunk:raise RuntimeError(self.child.stderr.read().decode()[-2500:])
            self.pending+=chunk
        line,self.pending=self.pending.split(b'\n',1);e=json.loads(line.rstrip(b'\r'))
        if e.get('type')=='extension_ui_request':
            msg=e.get('message','');self.notifications.append(msg)
            if msg.startswith('LIFECYCLE_CHECK '):self.records.append(json.loads(msg[len('LIFECYCLE_CHECK '):]))
        if e.get('type')=='agent_settled':self.settled+=1
        return e
    def ask(self,kind,expect_success=True,**fields):
        rid=uuid.uuid4().hex;self.child.stdin.write((json.dumps({'id':rid,'type':kind,**fields})+'\n').encode());self.child.stdin.flush();deadline=time.monotonic()+45
        while True:
            e=self.receive(deadline)
            if e.get('type')=='response' and e.get('id')==rid:
                if expect_success:assert e.get('success'),e
                else:assert not e.get('success'),e
                return e.get('data',{})
    def command(self,message,expect_success=True):return self.ask('prompt',message=message,expect_success=expect_success)
    def prompt(self,message):
        wanted=self.settled+1;self.command(message);deadline=time.monotonic()+45
        while self.settled<wanted:self.receive(deadline)
    def status(self):
        self.command('/route');return self.notifications[-1]
    def http(self):return [r for r in self.records if r['kind']=='mock_http']
    def export(self,target):
        self.command('/route export /tmp/lifecycle-export')
        msg=next(n for n in reversed(self.notifications) if n.startswith('Routing evidence exported: '))
        directory=msg.split('Routing evidence exported: ',1)[1].split(' (decisions.jsonl',1)[0]
        target.mkdir(parents=True,exist_ok=True);subprocess.run(['docker','cp',f'{self.name}:{directory}/.',str(target)],check=True,capture_output=True)
        (target/'observations.jsonl').write_text(''.join(json.dumps(r)+'\n' for r in self.records))
        return [json.loads(l) for l in (target/'events.jsonl').read_text().splitlines()]
    def close(self):
        self.child.stdin.close()
        try:self.child.wait(timeout=4)
        except subprocess.TimeoutExpired:subprocess.run(['docker','stop','--time','1',self.name],capture_output=True);self.child.wait(timeout=5)
with tempfile.TemporaryDirectory(prefix='router-lifecycle-') as temp:
    store=Path(temp);store.chmod(0o777);(store/'mode').write_text('fail-two');(store/'mode').chmod(0o666);(store/'test-result').write_text('fail');(store/'test-result').chmod(0o666)
    p=Pi(store,'state')
    try:
        p.prompt('Two failing tests before reloading.')
        assert 'New test failures in effort window: 2.' in p.status(),p.notifications
        p.command('/lifecycle_fixture reload')
        assert 'New test failures in effort window: 2.' in p.status(),p.notifications
        p.command('/lifecycle_fixture fail-one');p.prompt('The third failure must escalate.')
        ds=[r['decision'] for r in p.records if r['kind']=='decision']
        assert ds[-1]['model']['provider']=='google' and ds[-1]['chosenEffort']=='low',ds
        p.command('/lifecycle_fixture pass');p.prompt('Run the same-source passing test.')
        assert 'Latest recognized test result: passed.' in p.status(),p.notifications
        assert 'Consecutive successful turns: 2.' in p.status(),p.notifications
        p.export(root/'verification/lifecycle-fixtures/state-before-restart')
    finally:p.close()
    p=Pi(store,'state')
    try:
        assert 'Latest recognized test result: passed.' in p.status(),p.notifications
        assert 'Consecutive successful turns: 2.' in p.status(),p.notifications
        p.command('/lifecycle_fixture tree')
        assert any(r['kind']=='actual_tree_event' for r in p.records),p.records
        p.command('/lifecycle_fixture plain');p.prompt('Continue on the old branch without a tier downgrade.')
        d=[r['decision'] for r in p.records if r['kind']=='decision'][-1];assert d['model']['provider']=='google' and d['chosenEffort']=='low',d
        p.prompt('Now the third clean turn permits exactly one effort decrease.')
        d=[r['decision'] for r in p.records if r['kind']=='decision'][-1];assert d['chosenEffort']=='minimal',d
        p.command('/lifecycle_fixture mutate');p.command('/lifecycle_fixture reload')
        assert 'Latest recognized test result: unknown or stale.' in p.status(),p.notifications
        assert 'Consecutive successful turns: 0.' in p.status(),p.notifications
        p.export(root/'verification/lifecycle-fixtures/state-after-restart')
        summaries.append({'scenario':'reload-restart-tree-freshness','passed':True})
    finally:p.close()
with tempfile.TemporaryDirectory(prefix='router-quota-') as temp:
    store=Path(temp);store.chmod(0o777);(store/'mode').write_text('quota');(store/'mode').chmod(0o666);(store/'test-result').write_text('fail');(store/'test-result').chmod(0o666)
    p=Pi(store,'quota')
    try:
        p.prompt('Public quota fixture.')
        assert len(p.http())==1,p.records
        assert 'Task quota state: paused' in p.status(),p.notifications
        p.prompt('Do not retry while paused.');assert len(p.http())==1,p.records
        events=p.export(root/'verification/lifecycle-fixtures/quota-before-restart')
        checkpoint=next(e['data'] for e in reversed(events) if e['type']=='routed-harness-checkpoint')
        target=root/'verification/lifecycle-fixtures/quota-checkpoint';target.mkdir(parents=True,exist_ok=True)
        subprocess.run(['docker','cp',f'{p.name}:{checkpoint["directory"]}/.',str(target)],check=True,capture_output=True)
        resume=json.loads((target/'resume.json').read_text());assert resume['sessionFile']=='/shared/main.jsonl',resume
    finally:p.close()
    p=Pi(store,'quota')
    try:
        assert 'Task quota state: paused' in p.status(),p.notifications
        p.prompt('A restart must not bypass the pause.');assert len(p.http())==0,p.records
        p.command('/route resume')
        assert 'Task quota state: paused' in p.status(),p.notifications
        assert len(p.http())==0,p.records
        p.command('/lifecycle_fixture recover');p.command('/route resume quota-available')
        assert len(p.http())==0,p.records
        p.prompt('Continue after explicit availability confirmation.');assert len(p.http())==1,p.records
        p.export(root/'verification/lifecycle-fixtures/quota-after-restart')
        receipt=json.loads((root/'verification/lifecycle-fixtures/quota-after-restart/receipt.json').read_text())
        assert receipt['sharedBudget']['pause'] is None and receipt['sharedBudget']['retainedUsd']>0,receipt
        summaries.append({'scenario':'quota-checkpoint-restart-resume','passed':True})
    finally:p.close()
with tempfile.TemporaryDirectory(prefix='router-shared-floor-') as temp:
    store=Path(temp);store.chmod(0o777);(store/'mode').write_text('sensitive-quota');(store/'mode').chmod(0o666);(store/'test-result').write_text('fail');(store/'test-result').chmod(0o666)
    p=Pi(store,'sensitive')
    try:
        p.prompt('Read the public auth fixture, then observe a synthetic quota limit.')
        assert len(p.http())==2,p.records
        assert 'Task quota state: paused' in p.status(),p.notifications
        assert 'minimum tier: higher' in p.status(),p.notifications
        p.export(root/'verification/lifecycle-fixtures/shared-floor-original-session')
    finally:p.close()
    p=Pi(store,'sensitive',session='new-context')
    try:
        assert 'minimum tier: higher' in p.status(),p.notifications
        p.command('/route resume quota-available')
        assert 'Task quota state: paused' in p.status(),p.notifications
        p.prompt('Do not bypass the shared floor or retained budget.')
        assert len(p.http())==0,p.records
        p.export(root/'verification/lifecycle-fixtures/shared-floor-new-session')
        receipt=json.loads((root/'verification/lifecycle-fixtures/shared-floor-new-session/receipt.json').read_text())
        assert receipt['sharedBudget']['sensitiveFloor'] and receipt['sharedBudget']['pause'] is not None,receipt
        assert receipt['sharedBudget']['retainedUsd']==0.360448,receipt
        summaries.append({'scenario':'shared-floor-pause-and-denied-unaffordable-resume','passed':True})
    finally:p.close()
result={'piVersion':'1.8.0','policyVersion':json.loads((root/'config/policy.json').read_text())['version'],'network':'none','evidence':'actual Pi reload, restart and tree actions; real tools; synthetic provider HTTP','liveProviderCalls':0,'scenarios':summaries,'passed':True}
(root/'verification/lifecycle-offline-check.json').write_text(json.dumps(result,indent=2)+'\n');print(json.dumps(result))
