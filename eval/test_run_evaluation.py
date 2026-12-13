"""Offline plan generation; no Harbor, Docker or provider work is started."""
import json
from pathlib import Path
import tempfile
import unittest
from eval.check_suite import run_checks
from unittest.mock import patch
from eval.run_evaluation import prepare, run, verify_plan, task_ids


class EvaluationPlanChecks(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root=Path(self.temp.name)
        (self.root/'src').mkdir()
        (self.root/'src/index.ts').write_text('fixture runtime')
        (self.root/'config').mkdir()
        (self.root/'config/decision-engine.json').write_text('{"selected":"rules"}')
        (self.root/'eval').mkdir()
        (self.root/'eval/guarded-pi.mjs').write_text('fixture launcher')
        (self.root/'HELDOUT.md').write_text('official-task: https://example.invalid/task\n')
        self.list=self.root/'DEV.md'
        self.list.write_text('development-task\n')
        self.tasks=self.root/'tasks'
        (self.tasks/'development-task').mkdir(parents=True)
        (self.tasks/'development-task/task.toml').write_text('fixture metadata')
        self.destination=self.root/'plan'

    def prepare(self,engine=None):
        return prepare(self.list,self.tasks,self.destination,purpose='development',engine=engine,root=self.root)

    def check_google_openai_plan_uses_its_own_models_and_requires_spend_opt_in(self):
        policy = self.root/'eval/transport-policy-google-openai.json'
        policy.write_text('{"estimatedTaskLimitUsd": 0.5}')
        prepare(self.list, self.tasks, self.destination, purpose='development',
                model_pool='google-openai', estimated_task_limit=0.49967, root=self.root)
        snapshot = self.destination/'snapshot/eval/transport-policy-google-openai.json'
        self.assertEqual(json.loads(snapshot.read_text())['estimatedTaskLimitUsd'], 0.49967)
        self.assertEqual(json.loads(policy.read_text())['estimatedTaskLimitUsd'], 0.5)
        plan = verify_plan(self.destination, root=self.root)
        self.assertEqual(plan['modelPool'], 'google-openai')
        for condition, model in [('A', 'openai/gpt-5.4-mini'),
                                 ('B', 'google/gemini-3.1-flash-lite'),
                                 ('Best', 'google/gemini-3.1-flash-lite')]:
            job = json.loads((self.destination/f'{condition}.job.json').read_text())
            agent = job['agents'][0]
            self.assertEqual(agent['model_name'], model)
            self.assertEqual(agent['kwargs']['model_pool'], 'google-openai')
            self.assertNotIn('reasoning_effort', agent['kwargs'])
            self.assertTrue(job['environment']['extra_docker_compose'][1].endswith(
                f'harbor-google-openai-{condition}.compose.yaml'))
        with patch.dict('os.environ', {'ROUTER_ALLOW_OPENAI_API': ''}):
            with patch('eval.run_evaluation.subprocess.run') as launch:
                with self.assertRaisesRegex(RuntimeError, 'explicit ROUTER_ALLOW_OPENAI_API'):
                    run(self.destination, 'A', root=self.root)
                launch.assert_not_called()

    def check_snapshots_inputs_and_builds_three_distinct_conditions_without_mutating_sources(self):
        self.prepare(engine='clef-flash')
        plan=verify_plan(self.destination)
        self.assertEqual(plan['engine'],'clef-flash')
        self.assertEqual(json.loads((self.root/'config/decision-engine.json').read_text())['selected'],'rules')
        jobs={condition:json.loads((self.destination/f'{condition}.job.json').read_text()) for condition in ['A','B','Best']}
        a,b,best=(jobs[key]['agents'][0] for key in ['A','B','Best'])
        self.assertNotIn('reasoning_effort',a['kwargs'])
        self.assertEqual(b['kwargs']['reasoning_effort'],'off')
        self.assertTrue(best['kwargs']['routing'])
        for job in jobs.values():
            self.assertEqual(job['agents'][0]['kwargs']['evaluation_purpose'],'development')
            self.assertEqual(job['retry']['max_retries'],0)
            self.assertEqual(job['n_concurrent_trials'],1)
            self.assertEqual(job['tasks'][0]['path'],str((self.tasks/'development-task').resolve()))
            self.assertNotIn('override_memory_mb',job['environment'])
        self.assertEqual(len(jobs['A']['environment']['extra_docker_compose']),2)
        self.assertEqual(len(jobs['B']['environment']['extra_docker_compose']),2)
        self.assertEqual(len(jobs['Best']['environment']['extra_docker_compose']),3)
        with self.assertRaises(FileExistsError):self.prepare()

    def check_frozen_plan_rejects_runtime_job_and_task_changes(self):
        self.prepare()
        cases = [
            (self.destination/'snapshot/src/index.ts', 'changed', 'snapshot changed'),
            (self.destination/'B.job.json', '{}', 'configuration changed'),
            (self.destination/'snapshot/eval/__init__.py', 'unexpected source', 'gained or lost'),
            (self.tasks/'development-task/task.toml', 'changed metadata', 'task files changed'),
        ]
        for path, changed, message in cases:
            with self.subTest(path=path):
                original = path.read_bytes() if path.exists() else None
                try:
                    path.write_text(changed)
                    with self.assertRaisesRegex(ValueError, message):
                        verify_plan(self.destination)
                finally:
                    if original is None:
                        path.unlink()
                    else:
                        path.write_bytes(original)
        verify_plan(self.destination)

    def check_heldout_list_cannot_be_substituted_and_tasks_must_exist(self):
        with self.assertRaisesRegex(ValueError,'official list'):
            prepare(self.list,self.tasks,self.destination,purpose='heldout',root=self.root)
        self.list.write_text('missing-task\n')
        with self.assertRaisesRegex(ValueError,'already be downloaded'):self.prepare()
        self.assertFalse(self.destination.exists())

    def check_task_paths_and_duplicate_ids_are_rejected(self):
        for text in ['../outside\n','same\nsame\n','']:
            self.list.write_text(text)
            with self.assertRaises(ValueError):task_ids(self.list)

    def check_official_ids_cannot_be_used_for_development_tuning(self):
        self.list.write_text('official-task\n')
        with self.assertRaisesRegex(ValueError,'cannot be used for development'):self.prepare()

    def check_heldout_execution_requires_a_selection_even_when_execution_is_unpaused(self):
        (self.tasks/'official-task').mkdir()
        (self.tasks/'official-task/task.toml').write_text('synthetic metadata')
        prepare(self.root/'HELDOUT.md',self.tasks,self.destination,purpose='heldout',root=self.root)
        with patch('eval.run_evaluation.EXECUTION_PAUSED',False),patch('eval.run_evaluation.subprocess.run') as process:
            with self.assertRaisesRegex(RuntimeError,'engine selection record'):
                run(self.destination,'Best',root=self.root)
        process.assert_not_called()

    def check_followup_prepares_best_only_and_cannot_publish_as_a_formal_comparison(self):
        from eval.outputs import publish
        task = self.tasks/'official-task'
        task.mkdir()
        (task/'task.toml').write_text('fixture metadata')
        prepare(self.root/'HELDOUT.md', self.tasks, self.destination, purpose='heldout-followup',
                model_pool='google-openai', root=self.root)
        plan = verify_plan(self.destination, root=self.root)
        self.assertEqual(set(plan['jobConfigSha256']), {'Best'})
        self.assertNotIn('selectionId', plan)
        job = json.loads((self.destination/'Best.job.json').read_text())
        self.assertEqual(job['agents'][0]['kwargs']['evaluation_purpose'], 'heldout-followup')
        self.assertEqual(job['n_samples'], 1)
        self.assertEqual(job['retry']['max_retries'], 0)
        with patch('eval.run_evaluation.EXECUTION_PAUSED', False), patch('eval.run_evaluation.subprocess.run') as launch:
            with self.assertRaises(ValueError):
                run(self.destination, 'A', root=self.root)
            launch.assert_not_called()
        with self.assertRaisesRegex(ValueError, 'Publication requires held-out inputs'):
            publish(self.destination, [], self.root/'would-be-bundle', root=self.root)

    def check_openai_mini_plan_is_best_only_with_openai_credentials_and_spend_opt_in(self):
        task = self.tasks/'official-task'
        task.mkdir()
        (task/'task.toml').write_text('fixture metadata')
        prepare(self.root/'HELDOUT.md', self.tasks, self.destination, purpose='heldout-followup',
                model_pool='openai-mini', root=self.root)
        plan = verify_plan(self.destination, root=self.root)
        self.assertEqual(set(plan['jobConfigSha256']), {'Best'})
        job = json.loads((self.destination/'Best.job.json').read_text())
        self.assertEqual(job['agents'][0]['model_name'], 'openai/gpt-4o-mini')
        self.assertEqual(job['agents'][0]['kwargs']['model_pool'], 'openai-mini')
        self.assertTrue(job['environment']['extra_docker_compose'][1].endswith(
            'harbor-openai-mini-Best.compose.yaml'))
        with patch.dict('os.environ', {'ROUTER_ALLOW_OPENAI_API': ''}):
            with patch('eval.run_evaluation.subprocess.run') as launch:
                with self.assertRaisesRegex(RuntimeError, 'explicit ROUTER_ALLOW_OPENAI_API'):
                    run(self.destination, 'Best', root=self.root)
                launch.assert_not_called()

    def check_execution_pause_is_checked_before_any_subprocess(self):
        with patch('eval.run_evaluation.EXECUTION_PAUSED',True), patch('eval.run_evaluation.subprocess.run') as subprocess_run:
            with self.assertRaisesRegex(RuntimeError,'remain paused'):
                run(self.root/'nonexistent-plan','Best')
        subprocess_run.assert_not_called()


    def test_all_checks(self):
        run_checks(type(self))

if __name__=='__main__':unittest.main()
