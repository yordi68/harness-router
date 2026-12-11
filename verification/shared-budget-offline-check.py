"""Real Pi cross-session budget and HTTP-cap regressions. Network disabled; no credentials."""
import json
import os
from pathlib import Path
import select
import subprocess
import tempfile
import time
import uuid

root = Path(__file__).resolve().parent.parent
results = []
with tempfile.TemporaryDirectory(prefix='router-shared-offline-') as temporary:
    store = Path(temporary)
    store.chmod(0o777)  # Empty synthetic store writable by the runtime's UID 1000.
    for mode in ['budget', 'http']:
        for session in [1, 2]:
            name = 'router-shared-offline-' + uuid.uuid4().hex[:10]
            extension = 'google-continuation-fixture.ts' if mode == 'budget' else 'http-cap-fixture.ts'
            setup = r'''set -eu
mkdir -p /tmp/pi-offline /tmp/work/auth
printf '%s\n' 'POOL_OK_17' > /tmp/work/auth/note.txt
printf '%s\n' 'POOL_OK_17' > /tmp/work/note.txt
cd /tmp/work
exec /workspace/node_modules/.bin/pi --offline --mode rpc --no-session \
 --no-mcp --no-extensions --no-skills --no-prompt-templates --no-context-files \
 --no-themes --tools read --model routed-harness/auto --thinking off \
 --system-prompt 'Synthetic offline shared budget and HTTP regression.' \
 -e /learning/src/index.ts -e /learning/verification/EXTENSION
'''.replace('EXTENSION', extension)
            command = ['docker','run','--rm','--pull','never','-i','--network','none','--name',name,
                       '-e','PI_CODING_AGENT_DIR=/tmp/pi-offline','-e','ROUTER_EVIDENCE_KIND=scripted-offline',
                       '-e','GEMINI_API_KEY=offline-placeholder','-e','CLOUDFLARE_ACCOUNT_ID='+'0'*32,
                       '-e','CLOUDFLARE_API_TOKEN=offline-placeholder','-e','GOOGLE_SIGNATURE_FIXTURE=baseline',
                       '-e',f'ROUTER_TASK_ID=offline-{mode}', '-e','ROUTER_BUDGET_DIR=/shared',
                       '-v',f'{store}:/shared']
            if mode == 'http': command += ['-e','NODE_OPTIONS=--import /learning/verification/pool-live-guard.mjs']
            for folder in ['src','config','verification']:
                command += ['-v',f'{root / folder}:/learning/{folder}:ro']
            command += ['--entrypoint','sh','trp2-routed-harness-dev:0.1.0','-c',setup]
            child = subprocess.Popen(command,stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.PIPE)
            pending = b''
            records = []
            def receive(deadline):
                global pending
                while b'\n' not in pending:
                    left=deadline-time.monotonic()
                    if left <= 0 or not select.select([child.stdout],[],[],left)[0]: raise TimeoutError('Offline Pi fixture timed out')
                    chunk=os.read(child.stdout.fileno(),65536)
                    if not chunk: raise RuntimeError('Pi exited: '+child.stderr.read().decode()[-3000:])
                    pending+=chunk
                line,pending=pending.split(b'\n',1)
                event=json.loads(line.rstrip(b'\r'))
                if event.get('type')=='extension_ui_request':
                    msg=event.get('message','')
                    for prefix in ['CAP_CHECK ','SIGNATURE_CHECK ']:
                        if msg.startswith(prefix): records.append(json.loads(msg[len(prefix):]))
                    if msg.startswith('Routing evidence exported: '): records.append({'kind':'export','message':msg})
                return event
            def ask(kind,**fields):
                request_id=uuid.uuid4().hex
                child.stdin.write((json.dumps({'id':request_id,'type':kind,**fields})+'\n').encode());child.stdin.flush()
                deadline=time.monotonic()+45
                while True:
                    event=receive(deadline)
                    if event.get('id')==request_id and event.get('type')=='response':
                        assert event.get('success'),event
                        return event.get('data',{})
            try:
                ask('set_auto_retry',enabled=False)
                ask('set_auto_compaction',enabled=False)
                ask('prompt',message='Read auth/note.txt.' if mode=='budget' else 'Keep reading note.txt.')
                deadline=time.monotonic()+45
                settled='fixture_settled' if mode=='budget' else 'settled'
                while not any(r['kind']==settled for r in records): receive(deadline)
                ask('prompt',message='/route export /tmp/offline-export')
                exported=next(r['message'] for r in records if r['kind']=='export')
                directory=exported.split('Routing evidence exported: ',1)[1].split(' (decisions.jsonl',1)[0]
                target=store / f'artifacts-{mode}-{session}'
                subprocess.run(['docker','cp',f'{name}:{directory}',str(target)],check=True,capture_output=True)
                receipt=json.loads((target/'receipt.json').read_text())
                decisions=[json.loads(line)['decision'] for line in (target/'decisions.jsonl').read_text().splitlines()]
                if mode=='budget':
                    calls=[r for r in records if r['kind']=='mock_http']
                    if session==1:
                        assert len(calls)==2 and calls[-1]['status']==400,records
                        assert receipt['accounting']['retainedAllowanceUsd']==0.360448,receipt
                    else:
                        # Session 1 observed auth/, so the shared sensitive floor
                        # now forbids the economy model. Google's full allowance
                        # does not fit the remaining shared ceiling: no HTTP call.
                        assert len(calls)==0,records
                        assert receipt['sharedBudget']['sensitiveFloor'] is True,receipt
                        assert decisions and decisions[-1]['blocked'] is True,decisions
                        assert any(c.get('rule')=='task_budget_limit' for c in decisions[-1]['considered']),decisions
                    assert receipt['sharedBudget']['usedUsd'] < 0.5,receipt
                else:
                    end=next(r for r in records if r['kind']=='settled')
                    assert end['serverRequests']==(3 if session==1 else 0),records
                    attempts=[r for r in end['audit'] if r['kind']=='http_attempt']
                    assert len(attempts)==(3 if session==1 else 0),records
                    assert any(r['kind']=='http_denied' and r['reason']=='http_request_limit' for r in end['audit']),records
                # Save sanitized observations only; full temporary ledgers use synthetic identities.
                (root/'verification'/f'shared-{mode}-offline-session-{session}.jsonl').write_text(''.join(json.dumps(r)+'\n' for r in records))
                results.append({'mode':mode,'session':session,'passed':True})
            finally:
                child.stdin.close()
                try: child.wait(timeout=3)
                except subprocess.TimeoutExpired:
                    subprocess.run(['docker','stop','--time','1',name],capture_output=True)
                    child.wait(timeout=5)
    # Include aggregate amounts/counts, never identities/paths or local auth.
    states=[json.loads(p.read_text()) for p in store.glob('*.json')]
    totals=[{'task':s['taskId'],'usedUsd':sum(c.get('settledUsd',c['reservedUsd']) for c in s['calls']),
             'httpRequests':sum(c['request'] for c in s['calls'])} for s in states]
result={'piVersion':'1.8.0','evidence':'scripted-offline; real Pi, real serializers, loopback HTTP for cap cases',
        'network':'none','liveCalls':0,'realCredentialsLoaded':False,'scenarios':results,'totals':totals,'passed':True}
(root/'verification/shared-budget-offline-check.json').write_text(json.dumps(result,indent=2)+'\n')
print(json.dumps(result))
