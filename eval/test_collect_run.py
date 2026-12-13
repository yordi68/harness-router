"""Synthetic regression data for collection only; never benchmark evidence."""
import hashlib
import json
from pathlib import Path
import tempfile
import unittest
from eval.check_suite import run_checks
from eval.collect_run import collect, verifier_outcome


class CollectionChecks(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.trial = self.root / 'trial'
        self.trial.mkdir()
        self.destination = self.root / 'collected'
        self.result = {'task_name': 'swe-rebench/synthetic-task', 'trial_name': 'synthetic-task__fixture',
                       'started_at': '2026-12-11T10:00:00Z', 'finished_at': '2026-12-11T10:00:02Z',
                       'reward_valid': True, 'verifier_result': {'rewards': {'reward': 1}},
                       'agent_info': {'name': 'pi'}, 'config': {'agent': {'name': None}},
                       'agent_result': {'n_input_tokens': 20, 'n_cache_tokens': 5, 'n_output_tokens': 2, 'cost_usd': 0.001}}
        self.save()

    def save(self):
        (self.trial / 'result.json').write_text(json.dumps(self.result))

    def bundle(self, name, at, ids):
        directory = self.trial / 'agent/router-budget/evidence/task-ledger' / name
        directory.mkdir(parents=True)
        receipt = {'taskId': 'session-fixture', 'generatedAtMs': at, 'outcome': {'status': 'failed', 'source': 'user-reported'}}
        (directory / 'receipt.json').write_text(json.dumps(receipt))
        (directory / 'decisions.jsonl').write_text(''.join(json.dumps({'taskId': 'session-fixture', 'decisionId': id,
            'outcome': receipt['outcome'], 'decision': {'model': {'provider': 'synthetic', 'id': 'fixture'}}})+'\n' for id in ids))

    def collect(self, **kwargs):
        return collect(self.trial, self.destination, condition='Best', task_id='synthetic-task', purpose='development', **kwargs)

    def check_latest_snapshot_is_joined_without_relabelling_user_outcomes(self):
        self.bundle('route-first', 1, ['one'])
        self.bundle('route-last', 2, ['one', 'two'])
        original = (self.trial / 'result.json').read_bytes()
        manifest = self.collect()
        self.assertEqual(manifest['traceCoverage']['decisions'], 2)
        self.assertEqual(manifest['verifierOutcome']['status'], 'passed')
        self.assertEqual(manifest['taskWallClockMs'], 2000)
        self.assertIsNone(manifest['billedUsd'])
        rows = [json.loads(line) for line in (self.destination / 'decisions.jsonl').read_text().splitlines()]
        self.assertEqual([row['outcome']['source'] for row in rows], ['user-reported']*2)
        self.assertEqual([row['verifierOutcome']['status'] for row in rows], ['passed']*2)
        self.assertEqual(manifest['sourceFiles']['result.json'], hashlib.sha256(original).hexdigest())
        self.assertEqual((self.destination / 'raw/result.json').read_bytes(), original)
        with self.assertRaises(FileExistsError):
            self.collect()

    def check_unverified_reward_and_missing_agent_are_preserved_as_unknown(self):
        self.result.update(reward_valid=False, agent_result=None, exception_info={'exception_type': 'RuntimeError'})
        self.save()
        manifest = self.collect()
        self.assertEqual(manifest['verifierOutcome']['status'], 'unknown')
        self.assertTrue(manifest['traceCoverage']['bestReceiptMissing'])
        self.assertIsNone(manifest['usage']['n_input_tokens'])
        self.assertEqual(manifest['verifierOutcome']['exceptionType'], 'RuntimeError')

    def check_boolean_or_nonbinary_reward_is_not_a_pass(self):
        for reward in [True, False, 0.5, '1', None]:
            result = {**self.result, 'verifier_result': {'rewards': {'reward': reward}}}
            self.assertEqual(verifier_outcome(result)['status'], 'unknown')

    def check_duplicate_decisions_fail_without_publishing_partial_evidence(self):
        self.bundle('route-final', 1, ['one', 'one'])
        with self.assertRaisesRegex(ValueError, 'Duplicate'):
            self.collect()
        self.assertFalse(self.destination.exists())

    def check_missing_oracle_is_not_counted_as_a_baseline(self):
        self.result['config']['agent']['name'] = 'oracle'
        self.save()
        with self.assertRaisesRegex(ValueError, 'Oracle'):
            self.collect()

    def check_incomplete_or_mismatched_trials_are_rejected(self):
        self.result['finished_at'] = None
        self.save()
        with self.assertRaisesRegex(ValueError, 'incomplete'):
            self.collect()
        self.result.update(finished_at='2026-12-11T10:00:02Z', task_name='swe-rebench/other-task')
        self.save()
        with self.assertRaisesRegex(ValueError, 'identity'):
            self.collect()

    def check_heldout_collection_rejects_development_ids(self):
        heldout = self.root / 'HELDOUT.md'
        heldout.write_text('official-task: https://example.invalid/task\n')
        with self.assertRaisesRegex(ValueError, 'official'):
            collect(self.trial, self.destination, condition='A', task_id='synthetic-task', purpose='heldout', heldout=heldout)

    def check_google_openai_development_pool_requires_its_own_baselines_and_heldout_freeze(self):
        agent = {'import_path':'eval.harbor_heldout:HeldoutPi', 'model_name':'openai/gpt-5.4-mini',
                 'kwargs':{'evaluation_purpose':'development','model_pool':'google-openai'}}
        self.result['config']['agent']=agent
        self.save()
        with self.assertRaisesRegex(ValueError,'configuration'):
            collect(self.trial,self.destination,condition='B',task_id='synthetic-task',purpose='development')
        agent['model_name']='google/gemini-3.1-flash-lite'
        agent['kwargs']['reasoning_effort']='off'
        self.save()
        with self.assertRaisesRegex(ValueError,'configuration'):
            collect(self.trial,self.destination,condition='B',task_id='synthetic-task',purpose='development')
        del agent['kwargs']['reasoning_effort']
        agent['kwargs']['evaluation_purpose']='heldout'
        self.save()
        heldout=self.root/'HELDOUT.md'
        heldout.write_text('synthetic-task: https://example.invalid/task\n')
        with self.assertRaisesRegex(ValueError,'freeze'):
            collect(self.trial,self.destination,condition='A',task_id='synthetic-task',purpose='heldout',heldout=heldout)

    def check_heldout_baseline_labels_require_the_matching_adapter_configuration(self):
        heldout = self.root / 'HELDOUT.md'
        heldout.write_text('synthetic-task: https://example.invalid/task\n')
        with self.assertRaisesRegex(ValueError, 'configuration'):
            collect(self.trial, self.destination, condition='B', task_id='synthetic-task', purpose='heldout', heldout=heldout)
        self.result['config']['agent'] = {
            'import_path': 'eval.harbor_heldout:HeldoutPi',
            'model_name': 'cloudflare-workers-ai/@cf/zai-org/glm-4.7-flash',
            'kwargs': {'reasoning_effort': 'off', 'evaluation_purpose': 'heldout'},
        }
        self.save()
        manifest = collect(self.trial, self.destination, condition='B', task_id='synthetic-task', purpose='heldout', heldout=heldout)
        self.assertEqual(manifest['purpose'], 'heldout')
        self.assertEqual(manifest['condition'], 'B')

    def check_transport_accounting_is_separate_and_identity_checked(self):
        directory = self.trial / 'agent/router-budget'
        directory.mkdir(parents=True)
        path = directory / 'transport-receipt.json'
        transport = {'condition': 'B', 'taskId': 'synthetic-task__fixture:transport', 'usedUsd': 0.36}
        path.write_text(json.dumps(transport))
        with self.assertRaisesRegex(ValueError, 'Transport accounting'):
            self.collect()
        transport['condition'] = 'Best'
        path.write_text(json.dumps(transport))
        manifest = self.collect()
        self.assertEqual(manifest['transportAccounting']['usedUsd'], 0.36)
        self.assertFalse(manifest['transportReceiptMissing'])
        self.assertIsNone(manifest['billedUsd'])

    def check_a_stale_receipt_cannot_hide_a_crash_retained_allowance(self):
        directory = self.trial / 'agent/router-budget'
        directory.mkdir(parents=True)
        identity = 'synthetic-task__fixture:transport'
        ledger = {'version': 1, 'taskId': identity, 'limitUsd': 0.5, 'maxRequests': 200,
                  'calls': [{'id': 'retained', 'sessionId': 'fixture-session', 'request': True, 'reservedUsd': 0.36}]}
        ledger_path = directory / (hashlib.sha256(identity.encode()).hexdigest()+'.json')
        ledger_path.write_text(json.dumps(ledger))
        (directory/'transport-receipt.json').write_text(json.dumps({'condition':'Best','taskId':identity,'usedUsd':0,'retainedUsd':0,'requests':0,'limitUsd':0.5,'maxRequests':200}))
        manifest = self.collect()
        self.assertFalse(manifest['transportReceiptReconciled'])
        self.assertEqual(manifest['transportLedger']['retainedUsd'],0.36)
        self.assertEqual((self.destination/'raw'/ledger_path.relative_to(self.trial)).read_bytes(),ledger_path.read_bytes())

    def check_child_specs_results_and_sessions_are_preserved_without_copying_other_child_files(self):
        child=self.trial/'agent/router-budget/subtasks/child-fixture'
        (child/'sessions').mkdir(parents=True)
        (child/'spec.json').write_text('{"objective":"synthetic bounded task"}')
        (child/'result.json').write_text('{"status":"completed"}')
        (child/'sessions/session.jsonl').write_text('{"type":"session","id":"child-fixture"}\n')
        (child/'auth.json').write_text('must-not-be-exported')
        self.collect()
        copied=self.destination/'raw/agent/router-budget/subtasks/child-fixture'
        self.assertEqual((copied/'spec.json').read_bytes(),(child/'spec.json').read_bytes())
        self.assertTrue((copied/'sessions/session.jsonl').exists())
        self.assertFalse((copied/'auth.json').exists())

    def check_collection_cannot_relabel_a_bound_development_run_as_heldout(self):
        self.result['config']['agent']['kwargs']={'evaluation_purpose':'heldout'}
        self.save()
        with self.assertRaisesRegex(ValueError,'recorded run purpose'):self.collect()

    def check_symlink_evidence_is_rejected(self):
        directory = self.trial / 'agent/pi'
        directory.mkdir(parents=True)
        (directory / 'linked').symlink_to(self.trial / 'result.json')
        with self.assertRaisesRegex(ValueError, 'symlink'):
            self.collect()
        self.assertFalse(self.destination.exists())


    def test_all_checks(self):
        run_checks(type(self))

if __name__ == '__main__':
    unittest.main()
