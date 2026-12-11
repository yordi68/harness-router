"""Actual Pi serializers, tools, retry/cap/budget gates; network-disabled Docker."""
import json
import os
from pathlib import Path
import select
import subprocess
import tempfile
import time
import uuid
import sys

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT))
from eval.metrics import correlate_coding_calls
results = []
assistants_by_mode={}
with tempfile.TemporaryDirectory(prefix='router-eval-transport-') as temporary:
    store = Path(temporary)
    store.chmod(0o777)
    for mode, session in [('B-retry',1),('A-budget',1),('A-budget',2),('B-cap',1),('B-cap',2)]:
        name = 'router-eval-transport-' + uuid.uuid4().hex[:8]
        condition = mode[0]
        model = 'google/gemini-3.1-flash-lite' if condition=='A' else 'cloudflare-workers-ai/@cf/zai-org/glm-4.7-flash'
        extension = '' if condition=='A' else '-e /learning/eval/harbor-cloudflare.ts --thinking off'
        setup = '''set -eu
mkdir -p /tmp/pi-eval /tmp/pi-eval-work
node -e 'require("fs").writeFileSync("/tmp/pi-eval/cloudflare.json",JSON.stringify({accountId:"0".repeat(32),apiToken:"offline-placeholder"}),{mode:0o600})'
printf '%s\\n' 'fixture data' > /tmp/pi-eval-work/note.txt
cd /tmp/pi-eval-work
exec node /learning/verification/evaluation-transport-fixture.mjs --offline --mode rpc --session-dir /shared/pi-sessions/EVALRUN \\
 --no-extensions --no-skills --no-prompt-templates --no-context-files --no-mcp --no-themes \\
 --tools read --model MODEL EXTENSION
'''.replace('MODEL',model).replace('EXTENSION',extension).replace('EVALRUN',mode+'-'+str(session))
        command=['docker','run','--rm','--pull','never','-i','--network','none','--name',name,
                 '-e','PI_CODING_AGENT_DIR=/tmp/pi-eval','-e','ROUTER_PI_ENTRY=/workspace/node_modules/.bin/pi',
                 '-e','ROUTER_CLOUDFLARE_CREDENTIALS=/tmp/pi-eval/cloudflare.json','-e','GEMINI_API_KEY=offline-placeholder',
                 '-e','ROUTER_EVALUATION_PURPOSE=heldout','-e','ROUTER_SELECTION_ID='+'f'*64,
                 '-e',f'ROUTER_EVAL_CONDITION={condition}','-e',f'ROUTER_TASK_ID=eval-{mode}','-e','ROUTER_BUDGET_DIR=/shared',
                 '-e',f'EVAL_FIXTURE_MODE={mode}','-e',f'EVAL_FIXTURE_SESSION={session}', '-v',f'{store}:/shared']
        for folder in ['src','config','eval','verification']:
            command+=['-v',f'{ROOT/folder}:/learning/{folder}:ro']
        command+=['--entrypoint','sh','trp2-routed-harness-dev:0.1.0','-c',setup]
        child=subprocess.Popen(command,stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.PIPE)
        pending=b''
        events=[]
        def receive(deadline):
            global pending
            while b'\n' not in pending:
                left=deadline-time.monotonic()
                if left<=0 or not select.select([child.stdout],[],[],left)[0]: raise TimeoutError('Guarded Pi offline fixture timed out')
                chunk=os.read(child.stdout.fileno(),65536)
                if not chunk: raise RuntimeError('Guarded Pi exited: '+child.stderr.read().decode()[-3000:])
                pending+=chunk
            line,pending=pending.split(b'\n',1)
            event=json.loads(line)
            events.append(event)
            return event
        def ask(kind,**fields):
            identity=uuid.uuid4().hex
            child.stdin.write((json.dumps({'id':identity,'type':kind,**fields})+'\n').encode());child.stdin.flush()
            deadline=time.monotonic()+45
            while True:
                event=receive(deadline)
                if event.get('id')==identity and event.get('type')=='response':
                    assert event.get('success'),event
                    return event.get('data')
        try:
            ask('set_auto_retry',enabled=mode=='B-retry')
            ask('set_auto_compaction',enabled=False)
            state=ask('get_state')
            assert state['model']['provider']==('google' if condition=='A' else 'cloudflare-workers-ai'),state
            ask('prompt',message='Read note.txt repeatedly.' if mode=='B-cap' else 'Reply EVAL_OK.')
            deadline=time.monotonic()+55
            while True:
                event=receive(deadline)
                if event.get('type')=='agent_end' and not event.get('willRetry'): break
            serverfile=store/f'fixture-server-{mode}-{session}.jsonl'
            server=[json.loads(line) for line in serverfile.read_text().splitlines()] if serverfile.exists() else []
            expected={'B-retry':2,'A-budget':1 if session==1 else 0,'B-cap':3 if session==1 else 0}[mode]
            assert len(server)==expected,(mode,session,len(server),[e.get('type') for e in events[-5:]])
            if mode=='B-retry':
                assert any(e.get('type')=='message_end' and e.get('message',{}).get('stopReason')=='stop' for e in events),events[-4:]
            if mode=='B-cap' and session==1:
                assert sum(e.get('type')=='tool_execution_end' for e in events)==3,events[-5:]
            sessions=sorted((store/f'pi-sessions/{mode}-{session}').glob('*.jsonl'))
            assert len(sessions)==1,sessions
            target=ROOT/'verification/evaluation-transport-sessions'
            target.mkdir(exist_ok=True)
            (target/f'{mode}-{session}.jsonl').write_bytes(sessions[0].read_bytes())
            assistants=assistants_by_mode.setdefault(mode,{})
            for line in sessions[0].read_text().splitlines():
                row=json.loads(line)
                if row.get('type')=='message' and row.get('message',{}).get('role')=='assistant':
                    assistants[row['id']]=row['message']
            receipt=json.loads((store/'transport-receipt.json').read_text())
            assert receipt['selectionId']=='f'*64 and receipt['purpose']=='heldout',receipt
            assert receipt['requests']==(2 if mode=='B-retry' else 1 if mode=='A-budget' else 3),receipt
            if mode=='A-budget': assert receipt['usedUsd']==0.360448 and receipt['retainedUsd']==0.360448,receipt
            if mode=='B-cap': assert receipt['retainedUsd']==0,receipt
            (ROOT/f'verification/evaluation-transport-{mode}-{session}-receipt.json').write_text(json.dumps(receipt,indent=2)+'\n')
            request_ids={row['data']['decisionId'] for row in receipt['entries'] if row.get('customType')=='routed-harness-budget-reserved'}
            current_audit=[json.loads(line) for line in (store/'http-events.jsonl').read_text().splitlines()]
            admissions={row['requestId']:row for row in current_audit if row.get('kind')=='http_admitted' and row['requestId'] in request_ids}
            durations,unmatched=correlate_coding_calls(admissions,assistants)
            assert not unmatched,(mode,session,unmatched)
            observations={'codingCallLatenciesMs':durations,'unmatchedCodingHttpAttempts':len(unmatched),'mode':mode,'session':session,'loopbackRequests':len(server),'initialEffort':state['thinkingLevel'],'passed':True}
            results.append(observations)
            (ROOT/f'verification/evaluation-transport-{mode}-{session}.jsonl').write_text(''.join(json.dumps(row)+'\n' for row in server))
        finally:
            child.stdin.close()
            subprocess.run(['docker','stop','--time','1',name],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
            child.wait(timeout=10)
    audit=[json.loads(line) for line in (store/'http-events.jsonl').read_text().splitlines()]
    assert not any(row.get('reason')=='stream_or_accounting_failure' for row in audit),audit
    assert any(row.get('kind')=='http_settled' for row in audit),audit
    assert sum(row.get('kind')=='http_end' for row in audit)==sum(row.get('kind')=='http_admitted' for row in audit),audit
    assert all(row['usage']['cacheReported'] is False for row in audit if row.get('kind')=='http_usage'),audit
    assert all(row.get('selectionId')=='f'*64 and row.get('purpose')=='heldout' for row in audit if row.get('kind')=='guard_ready'),audit
    assert all(row.get('evidenceKind')=='scripted-offline' for row in audit if row.get('kind')=='guard_ready'),audit
    assert any(row.get('reason')=='http_request_limit' for row in audit),audit
    assert any(row.get('reason')=='task_budget_limit' for row in audit),audit
    (ROOT/'verification/evaluation-transport-audit.jsonl').write_text(''.join(json.dumps(row)+'\n' for row in audit))
summary={'piVersion':'1.8.0','evidence':'actual Pi source CLI, serializers and tools; loopback HTTP; synthetic responses','network':'none','realCredentialsLoaded':False,'liveProviderRequests':0,'fixtureHttpLimit':3,'evaluationHttpLimit':200,'cacheCounterOmissionVerified':True,'latencyCoverageVerified':True,'syntheticSelectionIdForwardingVerified':True,'scenarios':results,'passed':True}
(ROOT/'verification/evaluation-transport-check.json').write_text(json.dumps(summary,indent=2)+'\n')
print(json.dumps(summary))
