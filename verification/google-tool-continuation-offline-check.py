"""Regression: real Pi loop and serializers, synthetic fetch, Docker network disabled."""
import argparse
import json
import os
from pathlib import Path
import select
import subprocess
import time
import tempfile
import uuid

root = Path(__file__).resolve().parent.parent
parser=argparse.ArgumentParser(description=__doc__)
parser.add_argument('--guarded',action='store_true')
args=parser.parse_args()
prefix='google-signature-guarded' if args.guarded else 'google-signature-offline'
summaries = []
for scenario in ['baseline', 'fixed']:
    name = prefix + '-' + uuid.uuid4().hex[:10]
    temporary = tempfile.TemporaryDirectory(prefix=prefix+'-')
    store = Path(temporary.name)
    store.chmod(0o777)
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
    if args.guarded:
        setup=setup.replace('exec /workspace/node_modules/.bin/pi','exec node /learning/verification/guarded-signature-fixture.mjs').replace('--no-session','--session-dir /shared/pi-sessions')
    command = ['docker','run','--rm','--pull','never','-i','--network','none','--name',name,
               '-e','PI_CODING_AGENT_DIR=/tmp/pi-offline','-e',f'ROUTER_TASK_ID=signature-{scenario}','-e','ROUTER_BUDGET_DIR=/tmp/offline-budgets','-e','ROUTER_EVIDENCE_KIND=scripted-offline',
               '-e','GEMINI_API_KEY=offline-placeholder','-e','CLOUDFLARE_ACCOUNT_ID='+'0'*32,
               '-e','CLOUDFLARE_API_TOKEN=offline-placeholder','-e',f'GOOGLE_SIGNATURE_FIXTURE={scenario}']
    if args.guarded:
        command += ['-v',f'{store}:/shared','-e','ROUTER_BUDGET_DIR=/shared',
                    '-e','ROUTER_PI_ENTRY=/workspace/node_modules/.bin/pi','-e','ROUTER_EVAL_CONDITION=Best',
                    '-e','ROUTER_EVALUATION_PURPOSE=development','-e','GOOGLE_SIGNATURE_GUARDED=1']
    for folder in ['src','config','eval','verification']:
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
        if args.guarded:
            server=[json.loads(line) for line in (store/'signature-server.jsonl').read_text().splitlines()]
            assert not any(row['kind']=='fixture_error' for row in server),server
            records.extend(server)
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
        if args.guarded:
            sessions=list((store/'pi-sessions').glob('*.jsonl'))
            assert len(sessions)==1,sessions
            session_bytes=sessions[0].read_bytes()
            messages=[row['message'] for row in map(json.loads,session_bytes.splitlines()) if row.get('type')=='message' and row.get('message',{}).get('role')=='assistant']
            assert [m['provider'] for m in messages]==(['cloudflare-workers-ai','google'] if scenario=='baseline' else ['cloudflare-workers-ai','google','google']),messages
            imported_call=next(part for part in messages[0]['content'] if part['type']=='toolCall')
            assert 'thoughtSignature' not in imported_call and 'skip_thought_signature_validator' not in json.dumps(imported_call),imported_call
            if scenario=='fixed':
                native_call=next(part for part in messages[1]['content'] if part['type']=='toolCall')
                assert native_call.get('thoughtSignature')=='bmF0aXZlLWdvb2dsZS1zaWduYXR1cmU=',native_call
            (root/'verification'/f'{prefix}-{scenario}-session.jsonl').write_bytes(session_bytes)
            audit=[json.loads(line) for line in (store/'http-events.jsonl').read_text().splitlines()]
            receipt=json.loads((store/'transport-receipt.json').read_text())
            admitted=[row for row in audit if row['kind']=='http_admitted']
            settled=[row for row in audit if row['kind']=='http_settled']
            assert len(admitted)==len(http)==receipt['requests'],(audit,receipt)
            assert [row['model'] for row in admitted]==(['glm','google'] if scenario=='baseline' else ['glm','google','google']),audit
            assert len(settled)==(1 if scenario=='baseline' else 3),audit
            assert receipt['retainedUsd']==(0.360448 if scenario=='baseline' else 0),receipt
            assert all(row['evidenceKind']=='scripted-offline' for row in audit if row['kind']=='guard_ready'),audit
            assert len([row for row in audit if row['kind']=='http_end'])==len(http),audit
            assert not any(row.get('reason')=='stream_or_accounting_failure' for row in audit),audit
            assert not any(row['kind']=='http_denied' for row in audit),audit
            (root/'verification'/f'{prefix}-{scenario}-receipt.json').write_text(json.dumps(receipt,indent=2)+'\n')
            (root/'verification'/f'{prefix}-{scenario}-audit.jsonl').write_text(''.join(json.dumps(row)+'\n' for row in audit))
        (root/'verification'/f'{prefix}-{scenario}.jsonl').write_text(''.join(json.dumps(r)+'\n' for r in records))
        summaries.append({'scenario':scenario,'mockHttpRequests':len(http),'guardedLauncher':args.guarded,'passed':True})
    finally:
        child.stdin.close()
        try: child.wait(timeout=3)
        except subprocess.TimeoutExpired:
            subprocess.run(['docker','stop','--time','1',name],capture_output=True)
            child.wait(timeout=5)
        temporary.cleanup()
result={'piVersion':'1.8.0','googleSdkVersion':'3.6.1','evidence':'scripted-offline; actual Pi loop and provider serializers; synthetic HTTP contract responses',
        'dockerNetwork':'none','guardedLauncher':args.guarded,'realCredentialsLoaded':False,'liveProviderRequests':0,'scenarios':summaries,'passed':True}
(root/('verification/google-tool-continuation-guarded-check.json' if args.guarded else 'verification/google-tool-continuation-offline-check.json')).write_text(json.dumps(result,indent=2)+'\n')
print(json.dumps(result))
