"""Run a scripted Google to OpenAI tool continuation in network-disabled Pi."""
import json
from pathlib import Path
import subprocess

root=Path(__file__).resolve().parents[1]
command=['docker','run','--rm','--network','none','--pull','never',
         '--entrypoint','sh','-e','PI_CODING_AGENT_DIR=/tmp/router-google-openai',
         '-e','ROUTER_MODEL_POOL=google-openai','-e','ROUTER_ALLOW_OPENAI_API=1','-e','ROUTER_TASK_ID=offline-continuation',
         '-e','ROUTER_EVAL_CONDITION=Best','-e','ROUTER_EVIDENCE_KIND=scripted-offline',
         '-e','ROUTER_BUDGET_DIR=/tmp/ledger']
for name in ('src','config','eval/guarded-pi.mjs','eval/transport-guard.mjs',
             'eval/transport-policy-google-openai.json','verification/google-openai-offline.mjs'):
    command+=['-v',f'{root/name}:/learning/{name}:ro']
command+=['router-harness-learning:pi-1.8.0','-c','''
set -eu
mkdir /tmp/work
cd /tmp/work
node /learning/verification/google-openai-offline.mjs --offline -p --mode json --session-dir /tmp/sessions \
 --no-mcp --no-extensions --no-skills --no-prompt-templates --no-context-files --no-themes \
 --tools read --model routed-harness/auto --thinking minimal --system-prompt "Scripted serializer test." \
 -e /learning/src/index.ts "Read auth/note.txt and reply with its contents."
cat /tmp/ledger/http-events.jsonl
cat /tmp/ledger/transport-receipt.json
''']
result=subprocess.run(command,text=True,capture_output=True,timeout=60)
if result.returncode:
    raise RuntimeError(result.stderr[-1800:]+result.stdout[-1600:])
rows=[json.loads(line) for line in (result.stderr+'\n'+result.stdout).splitlines() if line.startswith('{')]
observed=[r for r in rows if r.get('type')=='fixture_observed']
assert len(observed)==1,(result.stderr[-1800:],rows[-6:])
assistants=[r['message'] for r in rows if r.get('type')=='message_end' and r['message'].get('role')=='assistant']
assert [(r['provider'],r['stopReason']) for r in assistants]==[('google','toolUse'),('openai','stop')],assistants
assert assistants[-1]['content'][0]['text']=='SWITCH_OK_84',assistants
admitted=[r for r in rows if r.get('kind')=='http_admitted']
assert [r['model'] for r in admitted]==['google','openai'],admitted
assert [round(r['reservedUsd'],6) for r in admitted]==[0.360448,0.373728],admitted
assert not [r for r in rows if r.get('kind') in ('http_denied','http_unsettled')]
receipt=rows[-1]
assert receipt['requests']==2 and receipt['retainedUsd']==0 and receipt['evidenceKind']=='scripted-offline',receipt
summary={'piVersion':'1.8.0','dockerNetwork':'none','liveProviderRequests':0,'realCredentialsLoaded':False,
         'evidence':'scripted-offline, actual Pi CLI, serializers and guarded fetch. No proof of provider acceptance.',
         'reservedUsd':[r['reservedUsd'] for r in admitted],'checks':observed[0],'models':[r['model'] for r in assistants],'reply':assistants[-1]['content'][0]['text'],
         'requests':receipt['requests'],'retainedUsd':receipt['retainedUsd'],'estimatedUsd':receipt['usedUsd']}
(root/'verification/google-openai-offline.json').write_text(json.dumps(summary,indent=2)+'\n')
print(json.dumps(summary))
