"""Selection rule checks; synthetic evidence stays in temporary test folders."""
import json
import subprocess
from pathlib import Path
import tempfile
import unittest
from eval.check_suite import run_checks
from unittest.mock import patch
from .metrics_fixtures import synthetic_run
from .select_engine import select, verify_selection


class SelectionChecks(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory();self.addCleanup(self.temp.cleanup)
        self.root=Path(self.temp.name);(self.root/'HELDOUT.md').write_text('official-task: https://example.invalid/task\n')
        self.baselines=[synthetic_run(self.root,condition=condition) for condition in ('A','B')]
        self.candidates={engine:[synthetic_run(self.root,engine=engine)] for engine in ('rules','clef-flash')}
        self.output=self.root/'selection.json'

    def choose(self):return select(self.baselines,self.candidates,self.output,root=self.root)

    def check_alternate_pool_uses_two_local_engines_and_its_own_freeze(self):
        options = {'model_pool': 'google-openai'}
        self.baselines = [synthetic_run(self.root, condition=c, **options) for c in ('A', 'B')]
        self.candidates = {
            'rules': [synthetic_run(self.root, engine='rules', passed=False, **options)],
            'failure-evidence': [synthetic_run(self.root, engine='failure-evidence', **options)],
        }
        record = self.choose()
        self.assertEqual(record['selectedEngine'], 'failure-evidence')
        self.assertEqual(record['modelPool'], 'google-openai')
        self.assertEqual(verify_selection(self.output, root=self.root), record)

    def check_exact_tie_uses_rules_and_the_record_reverifies(self):
        record=self.choose();self.assertEqual(record['selectedEngine'],'rules')
        self.assertEqual(verify_selection(self.output,root=self.root),record)
        with self.assertRaises(FileExistsError):self.choose()

    def check_quality_precedes_catalog_cost(self):
        self.candidates['rules']=[synthetic_run(self.root,engine='rules',passed=False)]
        self.candidates['clef-flash']=[synthetic_run(self.root,engine='clef-flash',latencies=(10,20))]
        self.assertEqual(self.choose()['selectedEngine'],'clef-flash')

    def check_complete_catalog_cost_breaks_quality_tie(self):
        self.candidates['clef-flash']=[synthetic_run(self.root,engine='clef-flash',latencies=(10,20))]
        self.assertEqual(self.choose()['selectedEngine'],'rules')

    def check_a_quality_tie_with_retained_allowances_cannot_claim_a_cheaper_winner(self):
        self.candidates['rules']=[synthetic_run(self.root,engine='rules',settled=False)]
        with self.assertRaisesRegex(ValueError,'missing cost evidence'):self.choose()
        self.assertFalse(self.output.exists())

    def check_two_unpriced_successes_preserve_default_without_a_savings_claim(self):
        self.candidates={engine:[synthetic_run(self.root,engine=engine,settled=False)] for engine in ('rules','clef-flash')}
        record=self.choose()
        self.assertEqual(record['selectedEngine'],'rules')
        self.assertIn('both costs unavailable',record['basis'])
        self.assertTrue(all(score['catalogEstimatedTotalUsd'] is None for score in record['scores'].values()))
        self.assertEqual(verify_selection(self.output,root=self.root),record)

    def check_scripted_heldout_and_missing_baseline_evidence_are_rejected(self):
        self.candidates['rules']=[synthetic_run(self.root,engine='rules',native=False)]
        with self.assertRaisesRegex(ValueError,'native'):self.choose()
        self.candidates['rules']=[synthetic_run(self.root,engine='rules',purpose='heldout')]
        with self.assertRaisesRegex(ValueError,'development'):self.choose()
        self.candidates['rules']=[synthetic_run(self.root,engine='rules')]
        self.baselines=self.baselines[:1]
        with self.assertRaisesRegex(ValueError,'Every development task'):self.choose()

    def check_a_freeze_cannot_reference_ignored_runtime_cache_artifacts(self):
        self.candidates['rules']=[synthetic_run(self.root/'.cache',engine='rules')]
        with self.assertRaisesRegex(ValueError,'outside runtime caches'):self.choose()

    def check_zero_solves_is_not_a_proven_pipeline(self):
        self.candidates={engine:[synthetic_run(self.root,engine=engine,passed=False)] for engine in ('rules','clef-flash')}
        with self.assertRaisesRegex(ValueError,'No routed engine has solved'):self.choose()

    def check_selection_freezes_the_actual_runtime_and_cannot_be_applied_after_retuning(self):
        from .metrics_fixtures import PROFILE
        from .provenance import runtime_manifest
        from .run_evaluation import prepare,verify_plan,run
        project=self.root/'project'
        for directory in ['src','config','eval']:(project/directory).mkdir(parents=True,exist_ok=True)
        (project/'src/index.ts').write_text('synthetic runtime')
        for name in ['policy.json','request-routing.json','models.json']:(project/'config'/name).write_text('{}')
        (project/'config/decision-engine.json').write_text('{"selected":"rules","clef":{"threshold":0.8}}')
        for name in ['harbor_heldout.py','provenance.py','harbor-heldout.ts','harbor-cloudflare.ts','harbor-credentials.ts','guarded-pi.mjs','transport-guard.mjs']:
            (project/'eval'/name).write_text('synthetic source')
        (project/'eval/transport-policy.json').write_text(json.dumps(PROFILE)+'\n')
        (project/'HELDOUT.md').write_text('official-task: https://example.invalid/task\n')
        metadata=runtime_manifest(project,condition='Best',purpose='development')
        baselines=[synthetic_run(project,condition=condition,provenance=metadata) for condition in ('A','B')]
        candidates={engine:[synthetic_run(project,engine=engine,provenance=metadata)] for engine in ('rules','clef-flash')}
        selection=project/'selection.json';select(baselines,candidates,selection,root=project)
        tasks=project/'tasks';(tasks/'official-task').mkdir(parents=True)
        (tasks/'official-task/task.toml').write_text('synthetic task metadata')
        output=project/'frozen-plan'
        plan=prepare(project/'HELDOUT.md',tasks,output,purpose='heldout',selection=selection,root=project)
        self.assertEqual(plan['engine'],'rules')
        self.assertIn('selectionSha256',verify_plan(output,root=project))
        with patch('eval.run_evaluation.EXECUTION_PAUSED',False),patch('eval.run_evaluation.subprocess.run') as process:
            process.side_effect=[subprocess.CompletedProcess([],0,stdout='Harbor 0.28.0'),subprocess.CompletedProcess([],0)]
            run(output,'Best',root=project,harbor=project/'never-executed-harbor',collect_after=False)
            self.assertEqual(process.call_count,2)
            self.assertEqual(process.call_args.kwargs['cwd'],(output/'snapshot').resolve())
        (project/'src/index.ts').write_text('retuned source')
        self.assertIn('selectionSha256',verify_plan(output,root=project))
        with self.assertRaisesRegex(ValueError,'Runtime changed'):
            prepare(project/'HELDOUT.md',tasks,project/'invalid-plan',purpose='heldout',selection=selection,root=project)

    def check_freeze_reverification_detects_raw_evidence_changes(self):
        self.choose()
        (self.candidates['rules'][0]/'raw/result.json').write_text('{}')
        with self.assertRaises(ValueError):verify_selection(self.output,root=self.root)


    def test_all_checks(self):
        run_checks(type(self))

if __name__=='__main__':unittest.main()
