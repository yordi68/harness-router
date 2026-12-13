"""Hash the executed adapter/router inputs without reading credential stores."""
import hashlib
import json
from pathlib import Path


def canonical_digest(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True, separators=(',', ':'), allow_nan=False).encode()).hexdigest()


def runtime_manifest(root, *, condition, purpose):
    root = Path(root)
    files = set((root/'src').rglob('*.ts')) | set((root/'config').glob('*.json'))
    for name in ['harbor_heldout.py','provenance.py','harbor-heldout.ts','harbor-cloudflare.ts',
                 'harbor-credentials.ts','guarded-pi.mjs','transport-guard.mjs','transport-policy.json']:
        files.add(root/'eval'/name)
    for profile in ('google-openai', 'openai-mini'):
        alternate = root / f'eval/transport-policy-{profile}.json'
        if alternate.exists():
            files.add(alternate)
    hashes = {}
    comparable = {}
    for path in sorted(files):
        if path.is_symlink():
            raise ValueError('Runtime provenance cannot follow symlinks')
        relative = str(path.relative_to(root))
        hashes[relative] = hashlib.sha256(path.read_bytes()).hexdigest()
        comparable[relative] = hashes[relative]
    engine = json.loads((root/'config/decision-engine.json').read_text())
    # Both candidate engines must run the same code/configuration; the selected
    # name is the one permitted comparison difference, not its tuning settings.
    comparable['config/decision-engine.json'] = canonical_digest({key:value for key,value in engine.items() if key!='selected'})
    return {'schemaVersion':1,'condition':condition,'purpose':purpose,'engine':engine['selected'],
            'sourceSha256':hashes,'comparableSha256':comparable,'runtimeFingerprint':canonical_digest(comparable)}
