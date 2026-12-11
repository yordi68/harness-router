"""Explicit bounded live GLM tool-use and policy-driven Google continuation.
Never imported by offline tests. Credentials stay inside the container.
"""
import argparse
import json
import os
from pathlib import Path
import select
import subprocess
import time
import uuid

ROOT = Path(__file__).resolve().parent.parent
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('--execute-live', action='store_true')
args = parser.parse_args()
parser.exit(2, 'Live calls remain paused. No Docker process or provider request was started.\n')
if not args.execute_live:
    parser.exit(2, 'Live execution disabled by default. Inspect POOL_LIVE_CHECK.md before an explicit run.\n')
# Fail closed while cross-run retained allowances exceed the shared task ceiling.
prior_receipts = list((ROOT / 'verification').glob('pool-live-*/receipt.json'))
retained = sum(json.loads(p.read_text())['accounting']['retainedAllowanceUsd'] or 0 for p in prior_receipts)
if retained > 0:
    parser.exit(2, 'Unresolved retained allowances from earlier pool checks remain unresolved; no new live request.\n')
RUN = 'pool-live-' + uuid.uuid4().hex[:10]
OUTPUT = ROOT / 'verification' / RUN
OUTPUT.mkdir(mode=0o700)
SETUP = r'''set -eu
mkdir -p /tmp/pi-pool /tmp/work/auth
cp /credentials/auth.json /tmp/pi-pool/auth.json
chmod 600 /tmp/pi-pool/auth.json
printf '%s\n' 'POOL_OK_17' > /tmp/work/auth/note.txt
cd /tmp/work
export NODE_OPTIONS='--import /learning/verification/pool-live-guard.mjs'
exec /workspace/node_modules/.bin/pi --offline --mode rpc --no-session \
 --no-mcp --no-extensions --no-skills --no-prompt-templates --no-context-files \
 --no-themes --tools read --model routed-harness/auto --thinking off \
 --system-prompt 'This is a public synthetic connection check. Follow the user instructions briefly.' \
 -e /learning/src/index.ts -e /learning/verification/pool-live-observer.ts
'''
COMMAND = ['docker', 'compose', 'run', '--pull', 'never', '--rm', '--no-deps', '-T',
           '--name', RUN, '-e', 'PI_CODING_AGENT_DIR=/tmp/pi-pool',
           '-e', 'ROUTER_TASK_ID=pool-live-check',
           '-v', 'model_routing_pi-agent-home:/credentials:ro',
           '-v', f'{ROOT}/src:/learning/src:ro', '-v', f'{ROOT}/config:/learning/config:ro',
           '-v', f'{ROOT}/verification:/learning/verification:ro',
           '--entrypoint', 'sh', 'pi', '-c', SETUP]
# Override the service image without building or modifying production Compose.
OVERRIDE = OUTPUT / 'runtime.compose.yaml'
OVERRIDE.write_text('services:\n  pi:\n    image: trp2-routed-harness-dev:0.1.0\n')
COMMAND[2:2] = ['-f', str(ROOT / 'compose.yaml'), '-f', str(OVERRIDE)]
child = subprocess.Popen(COMMAND, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
pending = b''
records = []

def keep(data):
    records.append(data)
    with (OUTPUT / 'observations.jsonl').open('a') as stream:
        stream.write(json.dumps(data) + '\n')

def receive(deadline):
    global pending
    while b'\n' not in pending:
        remaining = deadline - time.monotonic()
        if remaining <= 0 or not select.select([child.stdout], [], [], remaining)[0]:
            raise RuntimeError('timeout_no_retry')
        chunk = os.read(child.stdout.fileno(), 65536)
        if not chunk:
            raise RuntimeError('runtime_exited_no_retry')
        pending += chunk
    line, pending = pending.split(b'\n', 1)
    event = json.loads(line.rstrip(b'\r'))
    if event.get('type') == 'extension_ui_request':
        message = event.get('message', '')
        if message.startswith('POOL_CHECK '):
            keep(json.loads(message[len('POOL_CHECK '):]))
        elif message.startswith(('Route:', 'Policy floor raised:', 'Routing evidence exported:')):
            keep({'kind':'plugin_status', 'message':message})
    elif event.get('type') == 'agent_settled':
        keep({'kind':'agent_settled', 'outcome':event.get('outcome'), 'aborted':event.get('aborted')})
    return event

def ask(kind, **fields):
    request_id = uuid.uuid4().hex
    child.stdin.write((json.dumps({'id':request_id, 'type':kind, **fields})+'\n').encode())
    child.stdin.flush()
    deadline = time.monotonic()+55
    while True:
        event = receive(deadline)
        if event.get('type') == 'response' and event.get('id') == request_id:
            if not event.get('success'):
                raise RuntimeError('rpc_failed_' + kind)
            return event.get('data', {})

summary = {'kind':'bounded-live-pool-check', 'evidence':'live-public-synthetic-development-check',
           'maximumHttpAttempts':3, 'maximumOutputTokensPerCall':2048, 'maximumEstimatedUsd':0.5,
           'automaticRetries':False, 'engine':'rules',
           'accessBasis':'existing user-confirmed free-tier accounts; billing not independently inspected',
           'prompt':'Read auth/note.txt with the read tool, then reply exactly with the file contents. Do not use any other tools.',
           'passed':False}
try:
    ask('set_auto_retry', enabled=False)
    ask('set_auto_compaction', enabled=False)
    state = ask('get_state')
    if state['model']['provider'] != 'routed-harness':
        raise RuntimeError('router_not_selected')
    startup = OUTPUT / 'http-startup.jsonl'
    copied = subprocess.run(['docker', 'cp', f'{RUN}:/tmp/pool-http.jsonl', str(startup)], capture_output=True)
    if copied.returncode or not any(json.loads(line).get('kind') == 'guard_installed' for line in startup.read_text().splitlines()):
        raise RuntimeError('http_guard_not_installed_no_inference')
    ask('prompt', message='/route engine rules')
    ask('prompt', message=summary['prompt'])
    deadline = time.monotonic()+55
    while not any(r['kind']=='agent_settled' for r in records):
        receive(deadline)
    audit_copy = subprocess.run(['docker', 'cp', f'{RUN}:/tmp/pool-http.jsonl', str(OUTPUT / 'http.jsonl')], capture_output=True)
    if audit_copy.returncode:
        raise RuntimeError('http_guard_evidence_missing')
    for line in (OUTPUT / 'http.jsonl').read_text().splitlines():
        keep(json.loads(line))
    # Export even when the provider check fails. Outcome remains unknown.
    ask('prompt', message='/route export /tmp/pool-exports')
    notices = [r['message'] for r in records if r['kind']=='plugin_status' and r['message'].startswith('Routing evidence exported: ')]
    if notices:
        directory = notices[-1].split('Routing evidence exported: ', 1)[1].split(' (decisions.jsonl', 1)[0]
        result = subprocess.run(['docker', 'cp', f'{RUN}:{directory}/.', str(OUTPUT)], capture_output=True)
        if result.returncode:
            raise RuntimeError('export_copy_failed')
    results = [r for r in records if r['kind']=='assistant_result']
    summary['httpAttempts'] = len([r for r in records if r['kind']=='http_attempt'])
    summary['glmToolUse'] = any(r['provider']=='cloudflare-workers-ai' and r['stopReason']=='toolUse' and any(t['name']=='read' and t['arguments']=={'path':'auth/note.txt'} for t in r['toolCalls']) for r in results)
    summary['readSucceeded'] = any(r['kind']=='tool_result' and not r['isError'] for r in records)
    summary['googleReplyMatches'] = any(r['provider']=='google' and r['stopReason']=='stop' and r['text'].strip()=='POOL_OK_17' for r in results)
    summary['passed'] = summary['httpAttempts'] == 2 and summary['glmToolUse'] and summary['readSucceeded'] and summary['googleReplyMatches']
except Exception as error:
    # Never forward provider error text or raw RPC errors.
    summary['failure'] = str(error) if isinstance(error, RuntimeError) else type(error).__name__
finally:
    (OUTPUT / 'summary.json').write_text(json.dumps(summary, indent=2)+'\n')
    child.stdin.close()
    try:
        child.wait(timeout=3)
    except subprocess.TimeoutExpired:
        subprocess.run(['docker', 'stop', '--time', '1', RUN], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        child.wait(timeout=5)
    OVERRIDE.unlink()
print(json.dumps({'directory':str(OUTPUT), **summary}))
raise SystemExit(0 if summary['passed'] else 1)
