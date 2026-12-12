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
summaries=[]
from lifecycle_driver import Pi
with tempfile.TemporaryDirectory(prefix='router-lifecycle-') as temp:
    store=Path(temp);store.chmod(0o777);(store/'mode').write_text('fail-two');(store/'mode').chmod(0o666);(store/'test-result').write_text('fail');(store/'test-result').chmod(0o666)
    p=Pi(store,'state')
    try:
        p.prompt('Two failing tests before reloading.')
        assert 'New test failures in effort window: 2.' in p.status(),p.notifications
        p.command('/lifecycle_fixture reload')
        assert 'New test failures in effort window: 2.' in p.status(),p.notifications
        p.command('/lifecycle_fixture fail-one');p.prompt('The third failure must escalate.')
        ds=[r['decision'] for r in p.records if r['kind']=='decision']
        assert ds[-1]['model']['provider']=='google' and ds[-1]['chosenEffort']=='low',ds
        p.command('/lifecycle_fixture pass');p.prompt('Run the same-source passing test.')
        assert 'Latest recognized test result: passed.' in p.status(),p.notifications
        assert 'Consecutive successful turns: 2.' in p.status(),p.notifications
        p.export(root/'verification/lifecycle-fixtures/state-before-restart')
    finally:p.close()
    p=Pi(store,'state')
    try:
        assert 'Latest recognized test result: passed.' in p.status(),p.notifications
        assert 'Consecutive successful turns: 2.' in p.status(),p.notifications
        p.command('/lifecycle_fixture tree')
        assert any(r['kind']=='actual_tree_event' for r in p.records),p.records
        p.command('/lifecycle_fixture plain');p.prompt('Continue on the old branch without a tier downgrade.')
        d=[r['decision'] for r in p.records if r['kind']=='decision'][-1];assert d['model']['provider']=='google' and d['chosenEffort']=='low',d
        p.prompt('Now the third clean turn permits exactly one effort decrease.')
        d=[r['decision'] for r in p.records if r['kind']=='decision'][-1];assert d['chosenEffort']=='minimal',d
        p.command('/lifecycle_fixture mutate');p.command('/lifecycle_fixture reload')
        assert 'Latest recognized test result: unknown or stale.' in p.status(),p.notifications
        assert 'Consecutive successful turns: 0.' in p.status(),p.notifications
        p.export(root/'verification/lifecycle-fixtures/state-after-restart')
        summaries.append({'scenario':'reload-restart-tree-freshness','passed':True})
    finally:p.close()
with tempfile.TemporaryDirectory(prefix='router-quota-') as temp:
    store=Path(temp);store.chmod(0o777);(store/'mode').write_text('quota');(store/'mode').chmod(0o666);(store/'test-result').write_text('fail');(store/'test-result').chmod(0o666)
    p=Pi(store,'quota')
    try:
        p.prompt('Public quota fixture.')
        assert len(p.http())==1,p.records
        assert 'Task quota state: paused' in p.status(),p.notifications
        p.prompt('Do not retry while paused.');assert len(p.http())==1,p.records
        events=p.export(root/'verification/lifecycle-fixtures/quota-before-restart')
        checkpoint=next(e['data'] for e in reversed(events) if e['type']=='routed-harness-checkpoint')
        target=root/'verification/lifecycle-fixtures/quota-checkpoint';target.mkdir(parents=True,exist_ok=True)
        subprocess.run(['docker','cp',f'{p.name}:{checkpoint["directory"]}/.',str(target)],check=True,capture_output=True)
        resume=json.loads((target/'resume.json').read_text());assert resume['sessionFile']=='/shared/main.jsonl',resume
    finally:p.close()
    p=Pi(store,'quota')
    try:
        assert 'Task quota state: paused' in p.status(),p.notifications
        p.prompt('A restart must not bypass the pause.');assert len(p.http())==0,p.records
        p.command('/route resume')
        assert 'Task quota state: paused' in p.status(),p.notifications
        assert len(p.http())==0,p.records
        p.command('/lifecycle_fixture recover');p.command('/route resume quota-available')
        assert len(p.http())==0,p.records
        p.prompt('Continue after explicit availability confirmation.');assert len(p.http())==1,p.records
        p.export(root/'verification/lifecycle-fixtures/quota-after-restart')
        receipt=json.loads((root/'verification/lifecycle-fixtures/quota-after-restart/receipt.json').read_text())
        assert receipt['sharedBudget']['pause'] is None and receipt['sharedBudget']['retainedUsd']>0,receipt
        summaries.append({'scenario':'quota-checkpoint-restart-resume','passed':True})
    finally:p.close()
with tempfile.TemporaryDirectory(prefix='router-shared-floor-') as temp:
    store=Path(temp);store.chmod(0o777);(store/'mode').write_text('sensitive-quota');(store/'mode').chmod(0o666);(store/'test-result').write_text('fail');(store/'test-result').chmod(0o666)
    p=Pi(store,'sensitive')
    try:
        p.prompt('Read the public auth fixture, then observe a synthetic quota limit.')
        assert len(p.http())==2,p.records
        assert 'Task quota state: paused' in p.status(),p.notifications
        assert 'minimum tier: higher' in p.status(),p.notifications
        p.export(root/'verification/lifecycle-fixtures/shared-floor-original-session')
    finally:p.close()
    p=Pi(store,'sensitive',session='new-context')
    try:
        assert 'minimum tier: higher' in p.status(),p.notifications
        p.command('/route resume quota-available')
        assert 'Task quota state: paused' in p.status(),p.notifications
        p.prompt('Do not bypass the shared floor or retained budget.')
        assert len(p.http())==0,p.records
        p.export(root/'verification/lifecycle-fixtures/shared-floor-new-session')
        receipt=json.loads((root/'verification/lifecycle-fixtures/shared-floor-new-session/receipt.json').read_text())
        assert receipt['sharedBudget']['sensitiveFloor'] and receipt['sharedBudget']['pause'] is not None,receipt
        assert receipt['sharedBudget']['retainedUsd']==0.360448,receipt
        summaries.append({'scenario':'shared-floor-pause-and-denied-unaffordable-resume','passed':True})
    finally:p.close()
result={'piVersion':'1.8.0','policyVersion':json.loads((root/'config/policy.json').read_text())['version'],'network':'none','evidence':'actual Pi reload, restart and tree actions; real tools; synthetic provider HTTP','liveProviderCalls':0,'scenarios':summaries,'passed':True}
(root/'verification/lifecycle-offline-check.json').write_text(json.dumps(result,indent=2)+'\n');print(json.dumps(result))
