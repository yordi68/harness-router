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
class Pi:
    def __init__(self,store,scenario,session='main',guarded=False):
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
        if guarded:
            setup=setup.replace('exec /workspace/node_modules/.bin/pi','exec node /learning/verification/evaluation-quota-fixture.mjs')
            cmd+=['-e','ROUTER_EVAL_CONDITION=Best','-e','ROUTER_PI_ENTRY=/workspace/node_modules/.bin/pi',
                  '-v',f'{root}/eval:/learning/eval:ro']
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
