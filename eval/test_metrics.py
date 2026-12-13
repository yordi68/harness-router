"""Metric arithmetic/provenance checks using explicitly synthetic fixtures."""
import json
import hashlib
from pathlib import Path
import tempfile
import unittest
from eval.check_suite import run_checks
from .metrics import aggregate, derive, render
from .metrics_fixtures import synthetic_run


class MetricChecks(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory();self.addCleanup(self.temp.cleanup)
        self.root=Path(self.temp.name)

    def check_cost_and_latency_are_derived_but_paid_cost_is_never_invented(self):
        run=synthetic_run(self.root,latencies=(10,20,90))
        metric=derive(run)
        self.assertTrue(metric['selectionEligible'],metric['eligibilityIssues'])
        self.assertEqual(metric['timing']['medianHttpAttemptLatencyMs'],20)
        self.assertEqual(metric['timing']['medianCodingCallLatencyMs'],22)
        self.assertAlmostEqual(metric['catalogEstimates']['totalUsd'],3*(100*0.0605+20*0.4)/1e6)
        self.assertIsNone(metric['paidCost'])
        self.assertEqual(metric['usage']['codingCacheHitRate'],0)
        self.assertEqual(metric['switches']['committedPhysicalModelSwitches'],0)

    def check_missing_cache_counter_is_unknown_not_zero(self):
        metric=derive(synthetic_run(self.root,cache_reported=False))
        self.assertIsNone(metric['usage']['codingCacheHitRate'])
        self.assertFalse(metric['usage']['cacheCountersComplete'])
        self.assertIsNotNone(metric['catalogEstimates']['totalUsd'])

    def check_google_openai_cached_subset_is_not_double_counted_or_labelled_paid(self):
        run=synthetic_run(self.root,condition='A',model_pool='google-openai',cached=30)
        metric=derive(run)
        self.assertTrue(metric['selectionEligible'],metric['eligibilityIssues'])
        self.assertEqual(metric['usage']['codingCacheHitRate'],0.3)
        self.assertEqual(metric['timing']['medianCodingCallLatencyMs'],12)
        costs=metric['catalogEstimates']
        self.assertAlmostEqual(costs['settledCachedInputUsd'],30*0.075/1e6)
        self.assertAlmostEqual(costs['settledBaseInputEquivalentUsd'],70*0.75/1e6)
        self.assertAlmostEqual(costs['totalUsd'],(70*0.75+30*0.075+20*4.5)/1e6)
        self.assertIsNone(metric['paidCost'])
        gemini=derive(synthetic_run(self.root,condition='B',model_pool='google-openai',cached=30))
        self.assertAlmostEqual(gemini['catalogEstimates']['totalUsd'],(70*0.25+30*0.025+20*1.5)/1e6)
        self.assertEqual(gemini['catalogEstimates']['retainedAllowanceUsd'],0)

    def check_google_openai_matrix_correlates_both_models_and_rejects_mixed_pools(self):
        runs=[synthetic_run(self.root,condition=condition,model_pool='google-openai',latencies=(10,20))
              for condition in ('A','B','Best')]
        report=aggregate(runs,purpose='development',task_ids=['development-fixture'])
        for metric in report['runs']:
            self.assertTrue(metric['selectionEligible'],metric['eligibilityIssues'])
        self.assertIn('A pins GPT-5.4 mini',render(report))
        self.assertIn('B pins Gemini',render(report))
        self.assertEqual(report['rows'][2]['committedPhysicalModelSwitches'],1)
        self.assertEqual(report['rows'][2]['medianCodingCallLatencyMs'],17)
        runs[1]=synthetic_run(self.root,condition='B')
        with self.assertRaisesRegex(ValueError,'different model pools'):
            aggregate(runs,purpose='development',task_ids=['development-fixture'])

    def check_google_openai_rejects_unbound_caps_versions_and_wrong_provider(self):
        for field,value,reason in [('maxOutputTokens',16385,'output capacity'),('model','google','pinned condition'),
                                   ('policyVersion','1.0.0','transport policy')]:
            with self.subTest(field=field):
                run=synthetic_run(self.root,condition='A',model_pool='google-openai')
                path=run/'raw/agent/router-budget/http-events.jsonl'
                events=list(map(json.loads,path.read_text().splitlines()))
                next(row for row in events if field in row)[field]=value
                path.write_text(''.join(json.dumps(row)+'\n' for row in events))
                manifest=json.loads((run/'run.json').read_text())
                manifest['sourceFiles'][str(path.relative_to(run/'raw'))]=hashlib.sha256(path.read_bytes()).hexdigest()
                (run/'run.json').write_text(json.dumps(manifest))
                with self.assertRaisesRegex(ValueError,reason):derive(run)

    def check_reported_cache_can_be_counted_without_assigning_an_unknown_price(self):
        metric=derive(synthetic_run(self.root,cached=10))
        self.assertEqual(metric['usage']['codingCacheHitRate'],0.1)
        self.assertIsNone(metric['catalogEstimates']['totalUsd'])
        self.assertGreater(metric['catalogEstimates']['retainedAllowanceUsd'],0)

    def check_raw_edits_and_unhashed_injections_are_rejected(self):
        run=synthetic_run(self.root)
        (run/'raw/result.json').write_text('{}')
        with self.assertRaisesRegex(ValueError,'source changed'):derive(run)
        run=synthetic_run(self.root)
        extra=run/'raw/agent/router-budget/evidence/task/route-extra'
        extra.mkdir();(extra/'receipt.json').write_text('{}')
        with self.assertRaisesRegex(ValueError,'Unhashed'):derive(run)

    def check_scripted_runs_cannot_be_eligible_engine_evidence(self):
        metric=derive(synthetic_run(self.root,native=False))
        self.assertFalse(metric['selectionEligible'])
        self.assertIn('native provider evidence is missing or scripted',metric['eligibilityIssues'])

    def check_aggregate_pools_call_latencies_and_includes_failed_task_cost(self):
        runs=[]
        for condition in ('A','B','Best'):
            runs.append(synthetic_run(self.root,condition=condition,task='one',latencies=(1,2,100)))
            runs.append(synthetic_run(self.root,condition=condition,task='two',latencies=(1000,),passed=condition=='A'))
        report=aggregate(runs,purpose='development',task_ids=['one','two'])
        row=report['rows'][2]
        self.assertEqual(row['tasksPassed'],1)
        self.assertEqual(row['medianHttpAttemptLatencyMs'],51)
        self.assertEqual(row['medianCodingCallLatencyMs'],53)
        self.assertAlmostEqual(row['catalogEstimatedCostPerPassedTaskUsd'],4*(100*0.0605+20*0.4)/1e6)
        self.assertEqual(report['bestFailedWhereAPassed'],['two'])
        self.assertIn('Best failed where A passed: two',render(report))
        with self.assertRaisesRegex(ValueError,'exactly one'):aggregate(runs[:-1],purpose='development',task_ids=['one','two'])
        with self.assertRaisesRegex(ValueError,'Duplicate'):aggregate(runs+[runs[0]],purpose='development',task_ids=['one','two'])

    def check_zero_passes_has_no_defined_cost_per_passed_task(self):
        runs=[synthetic_run(self.root,condition=condition,passed=False) for condition in ('A','B','Best')]
        report=aggregate(runs,purpose='development',task_ids=['development-fixture'])
        self.assertIsNone(report['rows'][0]['catalogEstimatedCostPerPassedTaskUsd'])
        self.assertIsNone(report['rows'][0]['paidCostPerPassedTask'])

    def check_copied_session_entries_are_deduplicated_and_ambiguous_call_times_stay_unknown(self):
        run=synthetic_run(self.root)
        main=run/'raw/agent/pi/sessions/fixture.jsonl'
        child=run/'raw/agent/router-budget/subtasks/fixture-child/sessions/copied.jsonl'
        child.parent.mkdir(parents=True)
        child.write_bytes(main.read_bytes())
        manifest=json.loads((run/'run.json').read_text())
        manifest['sourceFiles'][str(child.relative_to(run/'raw'))]=hashlib.sha256(child.read_bytes()).hexdigest()
        (run/'run.json').write_text(json.dumps(manifest))
        self.assertEqual(len(derive(run)['timing']['codingCallLatenciesMs']),1)
        rows=[json.loads(line) for line in child.read_text().splitlines()]
        for row in rows:
            if row.get('type')=='message':row['id']='different-concurrent-call'
        child.write_text(''.join(json.dumps(row)+'\n' for row in rows))
        manifest['sourceFiles'][str(child.relative_to(run/'raw'))]=hashlib.sha256(child.read_bytes()).hexdigest()
        (run/'run.json').write_text(json.dumps(manifest))
        metric=derive(run)
        self.assertIsNone(metric['timing']['medianCodingCallLatencyMs'])
        self.assertEqual(metric['timing']['unmatchedCodingHttpAttempts'],1)

    def check_heldout_requires_exact_official_ids_and_bound_purpose(self):
        official=self.root/'HELDOUT.md';official.write_text('official: https://example.invalid/task\n')
        runs=[synthetic_run(self.root,condition=condition,task='official',purpose='heldout') for condition in ('A','B','Best')]
        with self.assertRaisesRegex(ValueError,'verified development selection'):
            aggregate(runs,purpose='heldout',task_ids=['official'],heldout=official)
        with self.assertRaisesRegex(ValueError,'official task list'):
            aggregate(runs,purpose='heldout',task_ids=['other'],heldout=official)
        with self.assertRaisesRegex(ValueError,'Development data'):
            aggregate(runs,purpose='development',task_ids=['official'],heldout=official)


    def test_all_checks(self):
        run_checks(type(self))

if __name__=='__main__':unittest.main()
