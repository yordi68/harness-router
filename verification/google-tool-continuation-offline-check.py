"""Regression: real Pi loop and serializers, synthetic fetch, Docker network disabled."""
import json
import os
from pathlib import Path
import select
import subprocess
import time
import uuid

root = Path(__file__).resolve().parent.parent
summaries = []
for scenario in ['baseline', 'fixed']:
    name = 'google-signature-offline-' + uuid.uuid4().hex[:10]
    setup = r'''set -eu
mkdir -p /tmp/pi-offline /tmp/work/auth
printf '%s\n' 'POOL_OK_17' > /tmp/work/auth/note.txt
cd /tmp/work
exec /workspace/node_modules/.bin/pi --offline --mode rpc --no-session \
 --no-mcp --no-extensions --no-skills --no-prompt-templates --no-context-files \
 --no-themes --tools read --model routed-harness/auto --thinking off \
 --system-prompt 'Synthetic offline signature regression.' \
 -e /learning/src/index.ts -e /learning/verification/google-continuation-fixture.ts
'''
    command = ['docker','run','--rm','--pull','never','-i','--network','none','--name',name,
               '-e','PI_CODING_AGENT_DIR=/tmp/pi-offline','-e',f'ROUTER_TASK_ID=signature-{scenario}','-e','ROUTER_BUDGET_DIR=/tmp/offline-budgets','-e','ROUTER_EVIDENCE_KIND=scripted-offline',
               '-e','GEMINI_API_KEY=offline-placeholder','-e','CLOUDFLARE_ACCOUNT_ID='+'0'*32,
               '-e','CLOUDFLARE_API_TOKEN=offline-placeholder','-e',f'GOOGLE_SIGNATURE_FIXTURE={scenario}']
    for folder in ['src','config','verification']:
        command += ['-v',f'{root / folder}:/learning/{folder}:ro']
    command += ['--entrypoint','sh','trp2-routed-harness-dev:0.1.0','-c',setup]
    child = subprocess.Popen(command,stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.PIPE)
    pending = b''
    records = []
    def receive(deadline):
        global pending
        while b'\n' not in pending:
            left = deadline-time.monotonic()
            if left <= 0 or not select.select([child.stdout],[],[],left)[0]:
                raise TimeoutError('Offline fixture timed out')
            chunk = os.read(child.stdout.fileno(),65536)
            if not chunk:
                raise RuntimeError('Offline Pi exited: '+child.stderr.read().decode()[-2000:])
            pending += chunk
        line,pending=pending.split(b'\n',1)
        event=json.loads(line.rstrip(b'\r'))
        if event.get('type')=='extension_ui_request':
            message=event.get('message','')
            if message.startswith('SIGNATURE_CHECK '): records.append(json.loads(message[len('SIGNATURE_CHECK '):]))
            elif message.startswith(('Route:','Policy floor raised:')): records.append({'kind':'status','message':message})
        if event.get('type')=='extension_error': raise RuntimeError(str(event))
        return event
    def ask(kind,**fields):
        request_id=uuid.uuid4().hex
        child.stdin.write((json.dumps({'id':request_id,'type':kind,**fields})+'\n').encode());child.stdin.flush()
        deadline=time.monotonic()+45
        while True:
            event=receive(deadline)
            if event.get('type')=='response' and event.get('id')==request_id:
                assert event.get('success'),event
                return event.get('data',{})
    try:
        ask('set_auto_retry',enabled=False)
        ask('set_auto_compaction',enabled=False)
        ask('prompt',message='Read auth/note.txt and reply with its contents.')
        deadline=time.monotonic()+45
        while not any(r['kind']=='fixture_settled' for r in records): receive(deadline)
        assistants=[r for r in records if r['kind']=='assistant']
        http=[r for r in records if r['kind']=='mock_http']
        assert assistants[0]['provider']=='cloudflare-workers-ai' and assistants[0]['stopReason']=='toolUse',records
        assert assistants[1]['provider']=='google' and assistants[1]['effort']=='medium',records
        if scenario=='baseline':
            assert assistants[-1]['stopReason']=='error' and assistants[-1]['signatureError'],records
            assert len(http)==2 and http[-1]['status']==400,records
        else:
            assert assistants[-1]['stopReason']=='stop' and assistants[-1]['text']=='POOL_OK_17',records
            assert len(http)==3 and http[-1]['nativeSignaturePreserved'],records
            assert len([r for r in records if r['kind']=='tool_result' and not r['isError']])==2,records
        (root/'verification'/f'google-signature-offline-{scenario}.jsonl').write_text(''.join(json.dumps(r)+'\n' for r in records))
        summaries.append({'scenario':scenario,'mockHttpRequests':len(http),'passed':True})
    finally:
        child.stdin.close()
        try: child.wait(timeout=3)
        except subprocess.TimeoutExpired:
            subprocess.run(['docker','stop','--time','1',name],capture_output=True)
            child.wait(timeout=5)
result={'piVersion':'1.8.0','googleSdkVersion':'3.6.1','evidence':'scripted-offline; actual Pi loop and provider serializers; synthetic HTTP contract responses',
        'dockerNetwork':'none','realCredentialsLoaded':False,'liveProviderRequests':0,'scenarios':summaries,'passed':True}
(root/'verification/google-tool-continuation-offline-check.json').write_text(json.dumps(result,indent=2)+'\n')
print(json.dumps(result))
