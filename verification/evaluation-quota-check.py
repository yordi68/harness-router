"""Run the actual Pi resume command against both persistent quota gates."""
import json
from pathlib import Path
import tempfile
from lifecycle_driver import Pi

with tempfile.TemporaryDirectory(prefix='guarded-quota-') as temp:
    store = Path(temp)
    store.chmod(0o777)
    for name, value in [('mode','quota'),('test-result','fail')]:
        (store/name).write_text(value)
        (store/name).chmod(0o666)
    budget = store/'budgets'
    def snapshot():
        return json.loads((budget/'transport-receipt.json').read_text())
    p = Pi(store,'guarded-quota',guarded=True)
    try:
        p.prompt('Public quota fixture.')
        assert len(p.http()) == 1 and p.http()[0]['status'] == 429
        assert 'Task quota state: paused' in p.status()
        before = snapshot()
        assert before['requests'] == 1 and before['retainedUsd'] > 0 and before['pause']
        assert list((budget/'checkpoints').rglob('resume.json'))
    finally:
        p.close()
    p = Pi(store,'guarded-quota',guarded=True)
    try:
        p.prompt('Restart alone must not resume.')
        assert not p.http() and snapshot() == before
        p.command('/lifecycle_fixture recover')
        p.command('/route resume quota-available')
        assert not p.http() and snapshot() == {**before,'pause':None}
        assert 'Task quota state: not paused' in p.status()
        p.prompt('Continue after availability confirmation.')
        assert len(p.http()) == 1 and p.http()[0]['status'] == 200
        final = snapshot()
        assert final['requests'] == 2 and final['retainedUsd'] == before['retainedUsd']
        audit = [json.loads(line) for line in (budget/'http-events.jsonl').read_text().splitlines()]
        assert sum(row['kind']=='http_quota_resumed' for row in audit) == 1
        assert sum(row['kind']=='http_admitted' for row in audit) == 2
        assert sum(row['kind']=='http_settled' for row in audit) == 1
        events = p.export(store/'export')
        resumed = [e['data'] for e in events if e['type']=='routed-harness-quota-resume']
        assert len(resumed)==1 and resumed[0]['transportPauseId']==before['pause']['id']
        receipt = json.loads((store/'export/receipt.json').read_text())
        assert receipt['sharedBudget']['pause'] is None and receipt['sharedBudget']['retainedUsd']>0
        result = dict(piVersion='1.8.0',network='none',evidence='scripted-offline',
                      liveProviderRequests=0, transportBefore=before, transportAfter=final,
                      routerAfter=receipt['sharedBudget'],audit=audit,resume=resumed[0],passed=True)
        Path(__file__).with_suffix('.json').write_text(json.dumps(result,indent=2)+'\n')
        print('Guarded Pi restart and quota recovery passed.')
    finally:
        p.close()
