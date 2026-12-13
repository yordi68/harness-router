"""Runtime comparison fingerprints permit only the selected engine to differ."""
from pathlib import Path
import json
import tempfile
import unittest
from eval.check_suite import run_checks
from .provenance import runtime_manifest


class ProvenanceChecks(unittest.TestCase):
    def check_engine_choice_is_the_only_excluded_configuration_difference(self):
        with tempfile.TemporaryDirectory() as temporary:
            root=Path(temporary)
            for directory in ['src','config','eval']:(root/directory).mkdir()
            (root/'src/index.ts').write_text('fixture runtime')
            for name in ['harbor_heldout.py','provenance.py','harbor-heldout.ts','harbor-cloudflare.ts','harbor-credentials.ts','guarded-pi.mjs','transport-guard.mjs','transport-policy.json']:
                (root/'eval'/name).write_text('fixture source')
            engine=root/'config/decision-engine.json'
            engine.write_text(json.dumps({'selected':'rules','clef':{'threshold':0.8}}))
            rules=runtime_manifest(root,condition='Best',purpose='development')
            engine.write_text(json.dumps({'selected':'clef-flash','clef':{'threshold':0.8}}))
            clef=runtime_manifest(root,condition='Best',purpose='development')
            self.assertEqual(rules['runtimeFingerprint'],clef['runtimeFingerprint'])
            self.assertNotEqual(rules['sourceSha256'],clef['sourceSha256'])
            engine.write_text(json.dumps({'selected':'clef-flash','clef':{'threshold':0.7}}))
            self.assertNotEqual(runtime_manifest(root,condition='Best',purpose='development')['runtimeFingerprint'],rules['runtimeFingerprint'])


    def test_all_checks(self):
        run_checks(type(self))

if __name__=='__main__':unittest.main()
