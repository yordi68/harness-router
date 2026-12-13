"""Reassemble the indexed publication offline and verify every derived row."""
import json
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from scripts.prediction_score import score

LEGACY = ROOT / 'verification/heldout-bundle'
CURRENT = ROOT / 'verification/google-openai-bundle'


def source(name, meta, publication):
    if name == 'metrics.json':
        return (ROOT / 'verification/heldout-metrics.json') if meta == LEGACY else meta / 'metrics.json'
    if name == 'selection.json':
        return ROOT / 'development-selection.json' if meta == LEGACY else meta / 'inputs/selection.json'
    if name.startswith('derivation/'):
        archived = meta / name
        return archived if archived.exists() else ROOT / 'eval' / Path(name).name
    if name.startswith('frozen-runtime/'):
        snapshot = meta / name
        if snapshot.is_file():
            return snapshot
        # Keep archived tests out of discovery while restoring their original names in the bundle.
        dormant = snapshot.with_suffix(snapshot.suffix + '.snapshot')
        return dormant if dormant.is_file() else ROOT / name.removeprefix('frozen-runtime/')
    if name.startswith('inputs/') or name == 'BUNDLE_README.md':
        return meta / name
    if name == 'RESULTS.md':
        archived = meta / name
        return archived if archived.is_file() else publication / name
    if name.startswith(('runs/', 'traces/')):
        return publication / name
    return ROOT / name


def verify_publication(meta, publication):
    manifest = meta / 'bundle.json'
    files = json.loads(manifest.read_bytes())['files']
    for folder in ('runs', 'traces'):
        actual = {str(p.relative_to(publication)) for p in (publication / folder).rglob('*') if p.is_file()}
        expected = {name for name in files if name.startswith(folder + '/')}
        if actual != expected | {folder + '/README.md'}:
            raise ValueError(f'Unexpected or missing evidence in {folder}: {actual ^ expected}')
    with tempfile.TemporaryDirectory() as tmp:
        directory = Path(tmp).resolve()
        shutil.copyfile(manifest, directory / manifest.name)
        for name in files:
            target = directory / name
            original = source(name, meta, publication)
            if not target.resolve().is_relative_to(directory) or not original.resolve().is_relative_to(ROOT):
                raise ValueError('Path outside evidence root')
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(original, target)
        # Verify with the published derivation code and its matching imports.
        output = subprocess.check_output(
            [sys.executable, 'derivation/outputs.py', 'verify', '.'], cwd=directory, text=True,
        )
        return json.loads(output)


def main():
    archive = ROOT / 'verification/legacy-heldout'
    legacy = verify_publication(LEGACY, archive if archive.is_dir() else ROOT)
    print('Verified original held-out publication', legacy['contentId'])
    if CURRENT.is_dir():
        current = verify_publication(CURRENT, ROOT)
        print('Verified Google/OpenAI held-out publication', current['contentId'])
    evidence = ROOT / 'verification'
    result = score(evidence / 'interim-recovery.json', evidence / 'prediction-outcomes.json')
    if result['status'] != 'complete' or result != json.loads((evidence / 'prediction-score.json').read_bytes()):
        raise ValueError('Prediction score incomplete or inconsistent')
    print('Verified Brier score', result['brierScore'])


if __name__ == '__main__':
    main()
