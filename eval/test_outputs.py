"""Offline collection/publication tests. All trial data is synthetic and temporary."""
import json
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest
from eval.check_suite import run_checks
from unittest.mock import patch
from .collect_run import sha256
from .outputs import collect_plan,indexed,publish,verify_bundle
from .outputs_fixtures import project,finish_job
from .provenance import canonical_digest


class OutputChecks(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory();self.addCleanup(self.temp.cleanup)
        self.root=Path(self.temp.name).resolve()
        self.directory,self.plan=project(self.root)

    def finish(self):
        return {condition:finish_job(self.root,self.directory,condition) for condition in ('A','B','Best')}

    def collection(self,conditions=('A','B','Best'),name='collection'):
        destination=self.root/'verification'/name
        collect_plan(self.directory,destination,conditions=conditions,root=self.root)
        return destination

    def check_condition_collections_publish_a_complete_portable_bundle(self):
        self.finish()
        collections = [self.collection((condition,), condition) for condition in ('A', 'B', 'Best')]
        collection = collections[0]
        self.assertEqual(len(indexed(collection, 'collection.json')['members']), 2)
        with self.assertRaisesRegex(ValueError, 'exactly one'):
            publish(self.directory, collections[:2], self.root/'partial-bundle', root=self.root)
        with self.assertRaisesRegex(ValueError, 'Duplicate'):
            publish(self.directory, collections+[collection], self.root/'duplicate-bundle', root=self.root)
        with self.assertRaises(FileExistsError):
            self.collection(('A',), 'A')

        # A stray file can be indexed by collection without being in a run's
        # source manifest. Publishing must still exclude it.
        extra = collection/'runs/A/official-one/auth.json'
        extra.write_text('not-a-real-secret')
        manifest = collection/'collection.json'
        index = json.loads(manifest.read_text())
        index['files'][str(extra.relative_to(collection))] = sha256(extra)
        index['contentId'] = canonical_digest({key:value for key,value in index.items() if key != 'contentId'})
        manifest.write_text(json.dumps(index))

        bundle = self.root/'bundle'
        published = publish(self.directory, collections, bundle, root=self.root)
        self.assertFalse((bundle/'runs/A/official-one/auth.json').exists())
        self.assertEqual(published['selectionId'], self.plan['selectionId'])
        self.assertEqual(len(list((bundle/'runs').glob('*/*/run.json'))), 6)
        self.assertEqual(len(list((bundle/'traces').glob('*.jsonl'))), 2)
        self.assertEqual((bundle/'HELDOUT.md').read_bytes(), (self.root/'HELDOUT.md').read_bytes())
        for path in (bundle/'traces').glob('*.jsonl'):
            row = json.loads(path.read_text().splitlines()[0])
            self.assertEqual(row['evaluation']['selectionId'], self.plan['selectionId'])
            self.assertEqual(row['verifierOutcome']['status'], 'passed')

        relocated = self.root/'relocated'
        shutil.move(str(bundle), relocated)
        shutil.rmtree(self.root/'task-cache')
        shutil.rmtree(self.directory)
        shutil.rmtree(self.root/'verification')
        result = subprocess.run(
            [sys.executable, str(relocated/'derivation/outputs.py'), 'verify', str(relocated)],
            capture_output=True, text=True, timeout=30,
        )
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertTrue(json.loads(result.stdout)['verified'])

        metrics = relocated/'metrics.json'
        value = json.loads(metrics.read_text())
        value['rows'][0]['tasksPassed'] = 999
        metrics.write_text(json.dumps(value))
        with self.assertRaisesRegex(ValueError, 'Indexed evidence'):
            verify_bundle(relocated)
        manifest = relocated/'bundle.json'
        index = json.loads(manifest.read_text())
        index['files']['metrics.json'] = sha256(metrics)
        index['contentId'] = canonical_digest({key:value for key,value in index.items() if key != 'contentId'})
        manifest.write_text(json.dumps(index))
        with self.assertRaisesRegex(ValueError, 'figures differ'):
            verify_bundle(relocated)

    def check_running_missing_and_extra_trials_cannot_publish_a_partial_collection(self):
        jobs=self.finish()
        result_path=jobs['A']/'result.json';result=json.loads(result_path.read_text())
        result['finished_at']=None;result_path.write_text(json.dumps(result))
        with self.assertRaisesRegex(ValueError,'not terminal'):self.collection()
        self.assertFalse((self.root/'verification/collection').exists())
        result['finished_at']='2026-12-11T10:01:00Z';result_path.write_text(json.dumps(result))
        trial=next(path for path in jobs['A'].iterdir() if path.is_dir())
        shutil.copytree(trial,jobs['A']/'duplicate')
        with self.assertRaisesRegex(ValueError,'duplicate task'):self.collection()

    def check_collection_rejects_wrong_agent_freeze_or_runtime(self):
        jobs = self.finish()
        trial_a = next(path for path in jobs['A'].iterdir() if path.is_dir())
        trial_best = next(path for path in jobs['Best'].iterdir() if path.is_dir())
        cases = [
            (trial_a/'result.json', 'agent configuration'),
            (trial_best/'result.json', 'agent configuration'),
            (trial_a/'agent/router-inputs/runtime-manifest.json', 'runtime inputs'),
        ]
        for path, reason in cases:
            with self.subTest(path=path):
                original = path.read_bytes()
                data = json.loads(original)
                if path.parent == trial_a:
                    data['config']['agent']['kwargs']['reasoning_effort'] = 'high'
                elif path.parent == trial_best:
                    data['config']['agent']['kwargs']['selection_id'] = '0'*64
                else:
                    data['sourceSha256']['src/index.ts'] = '0'*64
                try:
                    path.write_text(json.dumps(data))
                    with self.assertRaisesRegex(ValueError, reason):
                        self.collection()
                finally:
                    path.write_bytes(original)

    def check_failed_setup_keeps_unknown_outcome_and_missing_usage_in_the_full_matrix(self):
        jobs=self.finish();trial=next(path for path in jobs['A'].iterdir() if path.is_dir())
        path=trial/'result.json';result=json.loads(path.read_text())
        result.update(agent_execution=None,agent_result=None,verifier_result=None,reward_valid=False,exception_info={'exception_type':'RuntimeError'})
        path.write_text(json.dumps(result));shutil.rmtree(trial/'agent')
        collection=self.collection();bundle=self.root/'failed-setup-bundle'
        publish(self.directory,[collection],bundle,root=self.root)
        report=json.loads((bundle/'metrics.json').read_text())
        self.assertEqual(report['rows'][0]['unknownOutcomes'],1)
        self.assertEqual(report['rows'][0]['tasksPassed'],1)
        self.assertIsNone(report['rows'][0]['catalogEstimatedCostPerPassedTaskUsd'])
        self.assertIsNone(report['rows'][0]['paidCostPerPassedTask'])

    def check_runner_checks_version_collects_after_exit_and_does_not_restart_an_existing_job(self):
        from .run_evaluation import run
        def process(command,**kwargs):
            if command[-1]=='--version':return subprocess.CompletedProcess(command,0,stdout='Harbor 0.28.0')
            job=finish_job(self.root,self.directory,'A')
            for trial in job.iterdir():
                if trial.is_dir():
                    path=trial/'result.json';result=json.loads(path.read_text())
                    result['verifier_result']['rewards']['reward']=0;path.write_text(json.dumps(result))
            return subprocess.CompletedProcess(command,0)
        destination=self.root/'verification/automatic'
        with patch('eval.run_evaluation.EXECUTION_PAUSED',False),patch('eval.run_evaluation.subprocess.run',side_effect=process) as mocked:
            result=run(self.directory,'A',root=self.root,harbor=self.root/'not-really-run',destination=destination)
            self.assertEqual(mocked.call_count,2)
            self.assertFalse(result['taskSuccessInferredFromExitCode'])
            self.assertIsNotNone(result['collectionId'])
            index=indexed(destination,'collection.json')
            self.assertTrue(all(member['verifierOutcome']['status']=='failed' for member in index['members']))
            with self.assertRaisesRegex(FileExistsError,'already exists'):
                run(self.directory,'A',root=self.root,harbor=self.root/'not-really-run')
            self.assertEqual(mocked.call_count,2)

    def check_wrong_harbor_version_stops_before_a_job_or_collection(self):
        from .run_evaluation import run
        with patch('eval.run_evaluation.EXECUTION_PAUSED',False),patch('eval.run_evaluation.subprocess.run',return_value=subprocess.CompletedProcess([],0,stdout='Harbor 0.29.0')) as mocked:
            with self.assertRaisesRegex(RuntimeError,'Harbor 0.28.0'):
                run(self.directory,'A',root=self.root,harbor=self.root/'not-really-run')
        self.assertEqual(mocked.call_count,1)

    def check_a_different_task_revision_is_not_a_comparable_heldout_run(self):
        jobs=self.finish();trial=next(path for path in jobs['B'].iterdir() if path.is_dir())
        path=trial/'result.json';value=json.loads(path.read_text());value['task_checksum']='different-task-revision'
        path.write_text(json.dumps(value))
        collection=self.collection()
        with self.assertRaisesRegex(ValueError,'task checksums'):
            publish(self.directory,[collection],self.root/'invalid-bundle',root=self.root)

    def check_an_existing_output_is_rejected_before_any_harbor_process(self):
        from .run_evaluation import run
        destination=self.root/'existing';destination.mkdir()
        with patch('eval.run_evaluation.EXECUTION_PAUSED',False),patch('eval.run_evaluation.subprocess.run') as mocked:
            with self.assertRaises(FileExistsError):
                run(self.directory,'A',root=self.root,harbor=self.root/'not-really-run',destination=destination)
        mocked.assert_not_called()

    def check_scripted_heldout_attempts_cannot_be_published(self):
        jobs=self.finish();trial=next(path for path in jobs['Best'].iterdir() if path.is_dir())
        path=trial/'agent/router-budget/http-events.jsonl'
        events=[json.loads(line) for line in path.read_text().splitlines()]
        events[0]['evidenceKind']='scripted-offline'
        path.write_text(''.join(json.dumps(event)+'\n' for event in events))
        collection=self.collection()
        with self.assertRaisesRegex(ValueError,'Scripted'):
            publish(self.directory,[collection],self.root/'invalid-bundle',root=self.root)
        self.assertFalse((self.root/'invalid-bundle').exists())

    def test_all_checks(self):
        run_checks(type(self))

if __name__=='__main__':unittest.main()
