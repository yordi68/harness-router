"""Exercise real Pi summarization and context rebuilding with synthetic providers."""
import argparse
import json
import os
from pathlib import Path
import select
import subprocess
import tempfile
import time
import uuid
root=Path(__file__).resolve().parent.parent
parser=argparse.ArgumentParser()
parser.add_argument('--guarded',action='store_true')
guarded=parser.parse_args().guarded
name='router-compaction-offline-'+uuid.uuid4().hex[:10]
with tempfile.TemporaryDirectory(prefix='router-compaction-') as temp:
    models=json.loads((root/'config/models.json').read_text())
    cf=models['models'][0]
    cf.update(cacheSupport='supported',cacheReadUsdPerMillionTokensForOurAccess=0.003025,cacheWriteUsdPerMillionTokensForOurAccess=0.075625,cacheLifetimeSeconds=300,effortChangesPreserveCache=True)
    models['status']='synthetic-compaction-fixture; not actual provider cache metadata'
    fixture=Path(temp)/'models.json';fixture.write_text(json.dumps(models));fixture.chmod(0o644);Path(temp).chmod(0o755)
    setup=r'''set -eu
mkdir -p /tmp/pi-test /tmp/work /tmp/budget
printf '%s\n' '{"compaction":{"enabled":false,"reserveTokens":512,"keepRecentTokens":128}}' > /tmp/pi-test/settings.json
cd /tmp/work
exec /workspace/node_modules/.bin/pi --offline --mode rpc --no-mcp --no-extensions \
 --no-skills --no-prompt-templates --no-context-files --no-themes --tools read \
 --model routed-harness/auto --thinking off --system-prompt 'Synthetic compaction check.' \
 -e /learning/src/index.ts -e /learning/verification/compaction-fixture.ts
'''
    command=['docker','run','--rm','--pull','never','-i','--network','none','--name',name,
      '-e','PI_CODING_AGENT_DIR=/tmp/pi-test','-e','ROUTER_TASK_ID=offline-compaction','-e','ROUTER_BUDGET_DIR=/tmp/budget',
      '-e','ROUTER_EVIDENCE_KIND=scripted-offline','-e','CLOUDFLARE_ACCOUNT_ID='+'0'*32,'-e','CLOUDFLARE_API_TOKEN=offline-placeholder']
    if guarded:
        command+=['-e','ROUTER_EVAL_CONDITION=Best','-e','ROUTER_PI_ENTRY=/workspace/node_modules/.bin/pi']
        setup=setup.replace('exec /workspace/node_modules/.bin/pi','exec node /learning/verification/evaluation-quota-fixture.mjs')
    for folder in ['src','config','eval','verification']:command+=['-v',f'{root/folder}:/learning/{folder}:ro']
    command+=['-v',f'{fixture}:/learning/config/models.json:ro','--entrypoint','sh','trp2-routed-harness-dev:0.1.0','-c',setup]
    process=subprocess.Popen(command,stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.PIPE)
    pending=b'';records=[];settled=0
    def receive(deadline):
        global pending,settled
        while b'\n' not in pending:
            left=deadline-time.monotonic()
            if left<=0 or not select.select([process.stdout],[],[],left)[0]:raise TimeoutError('Offline compaction timed out')
            chunk=os.read(process.stdout.fileno(),65536)
            if not chunk:raise RuntimeError(process.stderr.read().decode()[-2000:])
            pending+=chunk
        line,pending=pending.split(b'\n',1);e=json.loads(line.rstrip(b'\r'))
        if e.get('type')=='extension_ui_request':
            msg=e.get('message','')
            if msg.startswith('COMPACT_CHECK '):records.append(json.loads(msg[len('COMPACT_CHECK '):]))
            elif msg.startswith('Routing evidence exported: '):records.append({'kind':'export','message':msg})
        if e.get('type')=='agent_settled':settled+=1
        return e
    def ask(kind,**fields):
        rid=uuid.uuid4().hex;process.stdin.write((json.dumps({'id':rid,'type':kind,**fields})+'\n').encode());process.stdin.flush()
        deadline=time.monotonic()+45
        while True:
            e=receive(deadline)
            if e.get('type')=='response' and e.get('id')==rid:
                assert e.get('success'),e
                return e.get('data',{})
    def prompt(text):
        wanted=settled+1;ask('prompt',message=text);deadline=time.monotonic()+45
        while settled<wanted:receive(deadline)
    try:
        ask('set_auto_retry',enabled=False);ask('set_auto_compaction',enabled=False)
        prompt('First public turn. '+('x'*1200))
        prompt('Second public turn. '+('y'*1200))
        before=[r['decision'] for r in records if r['kind']=='route']
        assert before[-1]['cacheComparison']['selected']['cache']['state']=='eligible',before
        records.append({'kind':'state_before_compaction','state':ask('get_state')['model']})
        compact=ask('compact',customInstructions='Keep the public goal and current status.')
        assert 'COMPACTION_SUMMARY_FIXTURE_92' in compact['summary'],compact
        assert any(r['kind']=='actual_compaction_event' and not r['fromExtension'] for r in records),records
        prompt('Continue after real compaction.')
        ask('prompt',message='/route export /tmp/compaction-export')
        target=root/('verification/guarded-compaction-fixture' if guarded else 'verification/compaction-fixture');target.mkdir(exist_ok=True)
        directory=next(r['message'] for r in reversed(records) if r['kind']=='export').split('Routing evidence exported: ',1)[1].split(' (decisions.jsonl',1)[0]
        subprocess.run(['docker','cp',f'{name}:{directory}/.',str(target)],check=True,capture_output=True)
        events=[json.loads(line) for line in (target/'events.jsonl').read_text().splitlines()]
        resets=[e['data'] for e in events if e['type']=='routed-harness-cache-reset']
        assert any(r['reason']=='compaction_manual' for r in resets),resets
        after=[r['decision'] for r in records if r['kind']=='route'][-1]
        assert after['cacheComparison']['selected']['cache']['state']=='cold',after
        assert after['cacheComparison']['selected']['cache']['lastReset']=='compaction_manual',after
        assert after['cacheComparison']['selected']['cache']['reusableTokensEstimate']==0,after
        http=[r for r in records if r['kind']=='mock_http']
        assert http[-1]['containsSummary'],http
        if guarded:
            for filename in ['http-events.jsonl','transport-receipt.json']:
                subprocess.run(['docker','cp',f'{name}:/tmp/budget/{filename}',str(target/filename)],check=True,capture_output=True)
            audit=[json.loads(line) for line in (target/'http-events.jsonl').read_text().splitlines()]
            assert sum(row['kind']=='http_admitted' for row in audit)==len(http),audit
            assert sum(row['kind']=='http_settled' for row in audit)==len(http)-1,audit
            assert sum(row.get('reason')=='cache_prices_unknown' for row in audit)==1,audit
            assert any(row['compacting'] for row in http),http
        receipt=json.loads((target/'receipt.json').read_text())
        assert receipt['accounting']['retainedCalls']==0,receipt
        trace=[json.loads(line) for line in (target/'decisions.jsonl').read_text().splitlines()]
        direct=[r for r in trace if r['decision']['reason']=='direct']
        assert len(direct)==1 and direct[0]['decision']['plannedProviderCallsPerAttempt']==2,direct
        assert direct[0]['responses'][0]['aggregate'] is True and direct[0]['accounting']['codingSettledEstimatedUsd'] is not None,direct
        assert receipt['latencyTarget']['observedCalls']==3 and receipt['latencyTarget']['targetMs']==30000,receipt
        (target/'observations.jsonl').write_text(''.join(json.dumps(r)+'\n' for r in records))
        result={'piVersion':'1.8.0','policyVersion':json.loads((root/'config/policy.json').read_text())['version'],'network':'none','evidence':'real Pi default compaction and context rebuild; synthetic HTTP/cache metadata',
          'providerRequests':len(http),'liveRequests':0,'realCompactionEvents':sum(r['kind']=='actual_compaction_event' for r in records),
          'warmBefore':True,'coldAfter':True,'summaryUsedInNextRequest':True,'compactionAllowanceForTwoCalls':True,'aggregateCompactionUsageSettled':True,'latencyTargetObservedCalls':3,'passed':True}
        (root/('verification/guarded-compaction-check.json' if guarded else 'verification/compaction-offline-check.json')).write_text(json.dumps(result,indent=2)+'\n');print(json.dumps(result))
    finally:
        pass  # Successful evidence is copied from the actual session export above.
        process.stdin.close()
        try:process.wait(timeout=3)
        except subprocess.TimeoutExpired:subprocess.run(['docker','stop','--time','1',name],capture_output=True);process.wait(timeout=5)
