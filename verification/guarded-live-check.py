"""Bounded real GLM -> Google read-tool check in a disposable workspace."""
import argparse
import json
from pathlib import Path
import subprocess

root=Path(__file__).resolve().parents[1]
parser=argparse.ArgumentParser()
parser.add_argument('--clef',action='store_true')
clef=parser.parse_args().clef
label='guarded-live-clef' if clef else 'guarded-live-switch'
target=root/'verification'/label
target.mkdir(exist_ok=False)
def run():
    work=root/'.cache'/(label+'-01')
    work.mkdir(exist_ok=False)
    work.chmod(0o777)
    policy=json.loads((root/'eval/transport-policy.json').read_text())
    policy['maxHttpRequests']=4 if clef else 3
    (work/'policy.json').write_text(json.dumps(policy))
    setup="""set -eu
mkdir -p /tmp/pi /tmp/work/auth
cp /google/auth.json /tmp/pi/auth.json
cp /cf/cloudflare.json /tmp/pi/cloudflare.json
chmod 600 /tmp/pi/*.json
chown -R node:node /tmp/pi /tmp/work
printf '%s\n' 'SWITCH_OK_84' > /tmp/work/auth/note.txt
cd /tmp/work
exec su -s /bin/sh node -c 'node /learning/eval/guarded-pi.mjs --print --mode json --offline --session-dir /proof/sessions --no-extensions --no-skills --no-mcp --no-context-files --no-prompt-templates --no-themes --tools read --model routed-harness/auto --thinking off -e /learning/eval/harbor-heldout.ts "Use the read tool exactly once on auth/note.txt. Respond only with its contents."'
"""
    cmd=['docker','run','--rm','--pull','never','--user','root','--entrypoint','sh',
         '-e','PI_CODING_AGENT_DIR=/tmp/pi','-e','ROUTER_CLOUDFLARE_CREDENTIALS=/tmp/pi/cloudflare.json',
         '-e','ROUTER_EVAL_CONDITION=Best','-e','ROUTER_EVALUATION_PURPOSE=development',
         '-e','ROUTER_TASK_ID='+label+'-01','-e','ROUTER_BUDGET_DIR=/proof',
         '-v','router-harness-google-credentials:/google:ro','-v','router-harness-cloudflare-credentials:/cf:ro',
         '-v',f'{work}:/proof']
    for name in ['src','config','eval']:
        cmd+=['-v',f'{root/name}:/learning/{name}:ro']
    if clef:
        engine=json.loads((root/'config/decision-engine.json').read_text())
        engine['selected']='clef-flash'
        (work/'engine.json').write_text(json.dumps(engine))
        cmd+=['-v',f'{work}/engine.json:/learning/config/decision-engine.json:ro']
    cmd+=['-v',f'{work}/policy.json:/learning/eval/transport-policy.json:ro','router-harness-learning:pi-1.8.0','-c',setup]
    result=subprocess.run(cmd,capture_output=True,text=True,timeout=240)
    for name in ['transport-receipt.json','http-events.jsonl']:
        if (work/name).exists():(target/name).write_bytes((work/name).read_bytes())
    messages=[]
    for line in result.stdout.splitlines():
        try:event=json.loads(line)
        except ValueError:continue
        if event.get('type')!='message_end':continue
        m=event.get('message',{})
        if m.get('role')=='assistant':
            messages.append({k:m.get(k) for k in ['provider','model','stopReason','usage','thinkingLevel']})
            messages[-1]['expectedReply']=any(p.get('text','').strip()=='SWITCH_OK_84' for p in m.get('content',[]))
        elif m.get('role')=='toolResult':
            messages.append({'tool':m.get('toolName'),'error':m.get('isError')})
    summary={'exitCode':result.returncode,'messages':messages,'stderrBytes':len(result.stderr),'evidence':'live development only'}
    if messages and messages[-1].get('expectedReply'):
        summary['reply']='SWITCH_OK_84'
    (target/'summary.json').write_text(json.dumps(summary,indent=2)+'\n')
    print(json.dumps(summary))

run()
