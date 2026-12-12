"""Reassemble the indexed publication offline and verify every derived row."""
import json
from pathlib import Path
import shutil
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from scripts.prediction_score import score

META = ROOT / 'verification/heldout-bundle'


def source(name):
    if name == 'metrics.json':
        return ROOT / 'verification/heldout-metrics.json'
    if name == 'selection.json':
        return ROOT / 'development-selection.json'
    if name.startswith('derivation/'):
        archived = META / name
        return archived if archived.exists() else ROOT / 'eval' / Path(name).name
    if name.startswith('frozen-runtime/'):
        snapshot = META / name
        return snapshot if snapshot.exists() else ROOT / name.removeprefix('frozen-runtime/')
    if name.startswith('inputs/') or name == 'BUNDLE_README.md':
        return META / name
    return ROOT / name


def main():
    manifest = META / 'bundle.json'
    files = json.loads(manifest.read_bytes())['files']
    for folder in ('runs', 'traces'):
        actual = {str(p.relative_to(ROOT)) for p in (ROOT / folder).rglob('*') if p.is_file()}
        expected = {name for name in files if name.startswith(folder + '/')}
        if actual != expected | {folder + '/README.md'}:
            raise ValueError(f'Unexpected or missing evidence in {folder}: {actual ^ expected}')
    with tempfile.TemporaryDirectory() as tmp:
        directory = Path(tmp).resolve()
        shutil.copyfile(manifest, directory / manifest.name)
        for name in files:
            target = directory / name
            if not target.resolve().is_relative_to(directory) or not source(name).resolve().is_relative_to(ROOT):
                raise ValueError('Path outside evidence root')
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(source(name), target)
        # Verify with the published derivation code and its matching imports.
        import subprocess
        output = subprocess.check_output(
            [sys.executable, 'derivation/outputs.py', 'verify', '.'], cwd=directory, text=True,
        )
        index = json.loads(output)
    evidence = ROOT / 'verification'
    result = score(evidence / 'interim-recovery.json', evidence / 'prediction-outcomes.json')
    if result['status'] != 'complete' or result != json.loads((evidence / 'prediction-score.json').read_bytes()):
        raise ValueError('Prediction score incomplete or inconsistent')
    print('Verified Brier score', result['brierScore'])
    print('Verified held-out publication', index['contentId'])


if __name__ == '__main__':
    main()
