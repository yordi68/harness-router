"""Actual parent and child Pi processes; written-spec routing; no external network."""
import argparse
import json
import os
from pathlib import Path
import select
import subprocess
import time
import uuid

root=Path(__file__).resolve().parent.parent
parser=argparse.ArgumentParser()
parser.add_argument('--guarded',action='store_true')
guarded=parser.parse_args().guarded
summaries=[]
for scenario in ['success','scope','quota','request-cap']:
    name='router-subtask-offline-'+uuid.uuid4().hex[:10]
    setup=r'''set -eu
mkdir -p /tmp/pi-test /tmp/work/auth /tmp/budget
printf '%s\n' 'SUBTASK_OK_61' > /tmp/work/auth/note.txt
printf '%s\n' 'Must not be read' > /tmp/work/unlisted.txt
cd /tmp/work
exec /workspace/node_modules/.bin/pi --offline --mode rpc --no-session \
 --no-mcp --no-extensions --no-skills --no-prompt-templates --no-context-files \
 --no-themes --tools read,route_subtask --model routed-harness/auto --thinking off \
 --system-prompt 'Synthetic parent sub-task test.' -e /learning/src/index.ts
'''
    command=['docker','run','--rm','--pull','never','-i','--network','none','--name',name,
      '-e','PI_CODING_AGENT_DIR=/tmp/pi-test','-e','ROUTER_TASK_ID=subtask-'+scenario,
      '-e','ROUTER_BUDGET_DIR=/tmp/budget','-e','ROUTER_EVIDENCE_KIND=scripted-offline',
      '-e','GEMINI_API_KEY=offline-placeholder','-e','CLOUDFLARE_ACCOUNT_ID='+'0'*32,
      '-e','CLOUDFLARE_API_TOKEN=offline-placeholder','-e','SUBTASK_SCENARIO='+scenario,
      '-e','NODE_OPTIONS=--import /learning/verification/subtask-offline-fetch.mjs']
    if guarded:
        command=command[:-2]+['-e','ROUTER_EVAL_CONDITION=Best','-e','ROUTER_PI_ENTRY=/workspace/node_modules/.bin/pi']
        setup=setup.replace('exec /workspace/node_modules/.bin/pi','exec node /learning/verification/guarded-subtask-fixture.mjs')
    for folder in ['src','config','eval','verification']:command+=['-v',f'{root/folder}:/learning/{folder}:ro']
    command+=['--entrypoint','sh','trp2-routed-harness-dev:0.1.0','-c',setup]
    child=subprocess.Popen(command,stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.PIPE)
    pending=b'';records=[];errors=[]
    def receive(deadline):
        global pending
        while b'\n' not in pending:
            left=deadline-time.monotonic()
            if left<=0 or not select.select([child.stdout],[],[],left)[0]:raise TimeoutError('Offline parent timed out')
            chunk=os.read(child.stdout.fileno(),65536)
            if not chunk:raise RuntimeError('Pi exited: '+child.stderr.read().decode()[-3000:])
            pending+=chunk
        line,pending=pending.split(b'\n',1);event=json.loads(line.rstrip(b'\r'))
        if event.get('type')=='message_end' and event.get('message',{}).get('errorMessage'):errors.append(event['message']['errorMessage'])
        if event.get('type')=='extension_error':errors.append(event)
        if event.get('type')=='extension_ui_request' and event.get('message','').startswith('Routing evidence exported: '):records.append(event['message'])
        return event
    def ask(kind,**fields):
        request_id=uuid.uuid4().hex;child.stdin.write((json.dumps({'id':request_id,'type':kind,**fields})+'\n').encode());child.stdin.flush()
        deadline=time.monotonic()+45
        while True:
            e=receive(deadline)
            if e.get('type')=='response' and e.get('id')==request_id:
                assert e.get('success'),e
                return e.get('data',{})
    try:
        ask('set_auto_retry',enabled=False);ask('set_auto_compaction',enabled=False)
        ask('prompt',message='PARENT_HISTORY_CANARY_48. Delegate the public fixture inspection with a written spec.')
        deadline=time.monotonic()+55
        while receive(deadline).get('type')!='agent_settled':pass
        ask('prompt',message='/route export /tmp/parent-export')
        target=root/('verification/guarded-subtask-fixtures' if guarded else 'verification/subtask-fixtures')/scenario;target.mkdir(parents=True,exist_ok=True)
        exported=records[-1].split('Routing evidence exported: ',1)[1].split(' (decisions.jsonl',1)[0]
        subprocess.run(['docker','cp',f'{name}:{exported}/.',str(target)],check=True,capture_output=True)
        events=[json.loads(line) for line in (target/'events.jsonl').read_text().splitlines()]
        automatic=[e['data'] for e in events if e['type']=='routed-harness-auto-export']
        assert automatic,events
        subprocess.run(['docker','cp',f'{name}:{automatic[-1]["directory"]}/receipt.json',str(target/'auto-receipt.json')],check=True,capture_output=True)
        results=[e['data'] for e in events if e['type']=='routed-harness-subtask' and e['data']['phase']=='result']
        assert len(results)==1,(errors,[(e["type"],e["data"].get("phase")) for e in events])
        result=results[0]
        subprocess.run(['docker','cp',f'{name}:/tmp/subtask-http.jsonl',str(target/'http.jsonl')],check=True,capture_output=True)
        http=[json.loads(line) for line in (target/'http.jsonl').read_text().splitlines()]
        child_http=[row for row in http if row['child']]
        if guarded:
            for filename in ['http-events.jsonl','transport-receipt.json']:
                subprocess.run(['docker','cp',f'{name}:/tmp/budget/{filename}',str(target/filename)],check=True,capture_output=True)
            transport=json.loads((target/'transport-receipt.json').read_text())
            audit=[json.loads(line) for line in (target/'http-events.jsonl').read_text().splitlines()]
            assert sum(row['kind']=='guard_ready' for row in audit)==2,audit
            assert transport['requests']==len(http)==sum(row['kind']=='http_admitted' for row in audit),audit
            assert transport['usedUsd']<=0.5 and bool(transport['pause'])==(scenario=='quota'),transport
        subprocess.run(['docker','cp',f'{name}:{result["artifactDirectory"]}/.',str(target/'child')],check=True,capture_output=True)
        subprocess.run(['docker','cp',f'{name}:{result["specPath"]}',str(target/'child-spec.json')],check=True,capture_output=True)
        subprocess.run(['docker','cp',f'{name}:{Path(result["specPath"]).parent}/result.json',str(target/'child-result.json')],check=True,capture_output=True)
        child_trace=[json.loads(line) for line in (target/'child/decisions.jsonl').read_text().splitlines()]
        assert all(row['decision'].get('model',{}).get('provider')=='google' for row in child_trace if not row['decision']['blocked']),child_trace
        assert all(row['decision'].get('chosenEffort')=='medium' for row in child_trace if not row['decision']['blocked']),child_trace
        assert all(row['childContextExcludesCanary'] for row in child_http),http
        if scenario=='success':
            assert result['status']=='completed_unverified' and result['answer']=='SUBTASK_OK_61',result
            assert len(child_http)==2,http
        elif scenario=='request-cap':
            assert result['status']=='failed_or_paused' and len(child_http)==3,result
            assert child_trace[-1]['decision']['blocked'] and child_trace[-1]['decision']['errorCode']=='http_request_limit',child_trace
        elif scenario=='scope':
            assert result['status']=='failed_or_paused' and len(child_http)==1,result
            assert 'Must not be read' not in result['answer'],result
        else:
            assert result['status']=='failed_or_paused' and len(child_http)==1,result
            assert result['accounting']['retainedAllowanceUsd']==0.360448,result
        receipt=json.loads((target/'receipt.json').read_text());assert receipt['sharedBudget']['usedUsd']<=0.5,receipt
        summaries.append({'scenario':scenario,'childRequests':len(child_http),'childStatus':result['status'],'sharedBudgetUsd':receipt['sharedBudget']['usedUsd'],'passed':True})
    finally:
        child.stdin.close()
        try:child.wait(timeout=3)
        except subprocess.TimeoutExpired:
            subprocess.run(['docker','stop','--time','1',name],capture_output=True);child.wait(timeout=5)
result={'piVersion':'1.8.0','policyVersion':json.loads((root/'config/policy.json').read_text())['version'],'network':'none','liveProviderCalls':0,'evidence':'actual parent/child Pi processes, synthetic HTTP responses','scenarios':summaries,'passed':True}
(root/('verification/guarded-subtask-check.json' if guarded else 'verification/subtask-offline-check.json')).write_text(json.dumps(result,indent=2)+'\n');print(json.dumps(result))
