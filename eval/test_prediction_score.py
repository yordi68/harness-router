"""Recovered-source integrity and Brier arithmetic; labels here are synthetic."""
import copy
import hashlib
import json
from pathlib import Path
import shutil
import tempfile
import unittest
from eval.check_suite import run_checks
from scripts.prediction_score import probabilities,score,verify_recovery

ROOT=Path(__file__).resolve().parents[1]


class PredictionChecks(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory();self.addCleanup(self.temp.cleanup)
        self.root=Path(self.temp.name)
        self.metadata=json.loads((ROOT/'verification/interim-recovery.json').read_text())
        for name in self.metadata['files']:
            target=self.root/name;target.parent.mkdir(parents=True,exist_ok=True);shutil.copyfile(ROOT/name,target)
        self.labels=json.loads((ROOT/'verification/prediction-outcomes.json').read_text())
        self.labels['windowClosed']=False
        for item in self.labels['outcomes']:
            item.update(occurred=None,evidence=[])
        (self.root/'evidence.txt').write_text('synthetic adjudication evidence for arithmetic tests only')
        self.evidence={'path':'evidence.txt','sha256':hashlib.sha256((self.root/'evidence.txt').read_bytes()).hexdigest()}

    def check_original_bytes_and_predeadline_merkle_proof_verify_without_git_or_network(self):
        metadata=verify_recovery(self.metadata,root=self.root)
        self.assertEqual(metadata['sourceCommit'],'02244640a930bfbc8a31c93861984d617e36c517')
        self.assertEqual({key:float(value) for key,value in probabilities(self.root/'PREDICTIONS.md').items()},
                         {'s1-policy-field-renamed':0.6,'s2-usage-fields-renamed':0.25,'s3-traffic-spike':0.15})

    def check_open_or_incomplete_window_has_no_final_score(self):
        result=score(self.metadata,self.labels,root=self.root)
        self.assertIsNone(result['brierScore']);self.assertEqual(len(result['pendingScenarios']),3)
        self.labels['windowClosed']=True
        self.assertIsNone(score(self.metadata,self.labels,root=self.root)['brierScore'])

    def check_closed_binary_labels_use_the_original_probabilities(self):
        self.labels['windowClosed']=True
        for item in self.labels['outcomes']:item.update(occurred=False,rationale='synthetic negative',evidence=[self.evidence])
        result=score(self.metadata,self.labels,root=self.root)
        self.assertAlmostEqual(result['brierScore'],(0.6**2+0.25**2+0.15**2)/3)
        self.labels['outcomes'][0]['occurred']=True
        self.assertAlmostEqual(score(self.metadata,self.labels,root=self.root)['brierScore'],((1-0.6)**2+0.25**2+0.15**2)/3)

    def check_forecast_proof_or_evidence_edits_are_rejected(self):
        altered=copy.deepcopy(self.metadata);altered['commitPayloadBase64']=altered['commitPayloadBase64'][:-4]+'AAAA'
        with self.assertRaises(ValueError):verify_recovery(altered,root=self.root)
        (self.root/'PREDICTIONS.md').write_text('retrospective replacement')
        with self.assertRaisesRegex(ValueError,'artifact changed'):verify_recovery(self.metadata,root=self.root)

    def check_binary_labels_need_unchanged_saved_evidence(self):
        self.labels['outcomes'][0].update(occurred=True,rationale='synthetic event',evidence=[self.evidence])
        (self.root/'evidence.txt').write_text('changed')
        with self.assertRaisesRegex(ValueError,'evidence changed'):score(self.metadata,self.labels,root=self.root)


    def test_all_checks(self):
        run_checks(type(self))

if __name__=='__main__':unittest.main()
