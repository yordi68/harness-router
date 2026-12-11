"""Prepare reproducible Harbor A/B/Best jobs; execution remains user-paused."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parents[1]
# Explicit user instruction: keep Harbor and live provider calls paused.
# Automatic goal continuations are not authorization to lift this pause.
EXECUTION_PAUSED = True
MODELS = {'A': 'google/gemini-3.1-flash-lite', 'B': 'cloudflare-workers-ai/@cf/zai-org/glm-4.7-flash', 'Best': 'google/gemini-3.1-flash-lite'}


def digest(path):
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()


def task_ids(path):
    ids = [line.split(':', 1)[0].strip() for line in Path(path).read_text().splitlines() if line.strip()]
    if not ids or len(set(ids)) != len(ids) or any(not re.fullmatch(r'[A-Za-z0-9_.-]+', identity) or identity in ('.', '..') for identity in ids):
        raise ValueError('Task list is empty, duplicated or contains an invalid ID')
    return ids


def tree_digest(directory):
    # Hash public task bytes for provenance without presenting task solutions
    # or verifier code to the routing engine or development conversation.
    tree = hashlib.sha256()
    for path in sorted(Path(directory).rglob('*')):
        if path.is_symlink():
            raise ValueError('Task snapshot must not contain symlinks')
        if path.is_file():
            tree.update(str(path.relative_to(directory)).encode()+b'\0'+bytes.fromhex(digest(path)))
    return tree.hexdigest()


def source_files(root):
    files = set((root / 'src').rglob('*.ts')) | set((root / 'config').rglob('*.json'))
    for pattern in ('*.py', '*.ts', '*.mjs', '*.json', '*.yaml', 'uv.lock', 'pyproject.toml'):
        files.update((root / 'eval').glob(pattern))
    files.add(root / 'HELDOUT.md')
    if any(path.is_symlink() for path in files):
        raise ValueError('Runtime snapshot sources must not be symlinks')
    return sorted(path for path in files if path.is_file())


def prepare(task_list, task_root, destination, *, purpose, engine=None, root=ROOT):
    root, task_list, task_root, destination = (Path(path).resolve() for path in (root, task_list, task_root, destination))
    if purpose not in ('development', 'heldout') or engine not in (None, 'rules', 'clef-flash'):
        raise ValueError('Invalid evaluation purpose or engine')
    if destination.exists():
        raise FileExistsError('Plan destination exists; preserve the prior snapshot')
    if purpose == 'heldout' and task_list.read_bytes() != (root / 'HELDOUT.md').read_bytes():
        raise ValueError('Held-out plans must preserve the official list byte for byte')
    ids = task_ids(task_list)
    paths = [(task_root / identity).resolve() for identity in ids]
    if any(path.parent != task_root or not (path / 'task.toml').is_file() for path in paths):
        raise ValueError('Every task must already be downloaded below the supplied task root')
    destination.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix='.evaluation-', dir=destination.parent) as temporary:
        pending = Path(temporary) / 'plan'
        snapshot = pending / 'snapshot'
        snapshot.mkdir(parents=True)
        for source in source_files(root):
            target = snapshot / source.relative_to(root)
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(source, target)
        engine_path = snapshot / 'config/decision-engine.json'
        settings = json.loads(engine_path.read_text())
        if engine:
            settings['selected'] = engine
            engine_path.write_text(json.dumps(settings, indent=2)+'\n')
        selected = settings['selected']
        if selected not in ('rules', 'clef-flash'):
            raise ValueError('Snapshot has no supported engine')
        shutil.copyfile(task_list, pending / 'TASKS.md')
        runtime_hashes = {str(path.relative_to(snapshot)): digest(path) for path in sorted(snapshot.rglob('*')) if path.is_file()}
        jobs = {}
        for condition, model in MODELS.items():
            kwargs = {'version': '1.8.0'}
            if condition == 'B':
                kwargs['reasoning_effort'] = 'off'
            if condition == 'Best':
                kwargs['routing'] = True
            overlays = []
            if condition != 'B':
                overlays.append(str(destination / 'snapshot/eval/harbor-google-credentials.compose.yaml'))
            if condition != 'A':
                overlays.append(str(destination / 'snapshot/eval/harbor-cloudflare-credentials.compose.yaml'))
            job = {'schema_version': 2, 'job_name': 'evaluation-'+condition.lower()+'-'+hashlib.sha256(str(destination).encode()).hexdigest()[:10],
                   'jobs_dir': str(destination / 'jobs'), 'n_samples': 1, 'n_concurrent_trials': 1,
                   'skip_credential_checks': True, 'retry': {'max_retries': 0},
                   'agents': [{'import_path': 'eval.harbor_heldout:HeldoutPi', 'model_name': model, 'kwargs': kwargs}],
                   'environment': {'type': 'docker', 'delete': True, 'extra_docker_compose': overlays},
                   'tasks': [{'path': str(path)} for path in paths]}
            jobs[condition] = job['job_name']
            (pending / f'{condition}.job.json').write_text(json.dumps(job, indent=2)+'\n')
        manifest = {'schemaVersion': 1, 'purpose': purpose, 'taskIds': ids, 'taskListSha256': digest(task_list),
                    'engine': selected, 'piVersion': '1.8.0', 'harborVersion': '0.28.0',
                    'snapshotSha256': runtime_hashes, 'jobNames': jobs,
                    'jobConfigSha256': {condition: digest(pending/f'{condition}.job.json') for condition in MODELS},
                    'taskPaths': [str(path) for path in paths],
                    'taskTreeSha256': {str(path): tree_digest(path) for path in paths},
                    'selectionStatus': 'development comparison still required before held-out execution',
                    'executionPaused': EXECUTION_PAUSED}
        (pending / 'plan.json').write_text(json.dumps(manifest, indent=2)+'\n')
        # The output is a snapshot, not a claim that engine tuning is complete.
        pending.rename(destination)
    return manifest


def verify_plan(directory):
    directory = Path(directory).resolve()
    plan = json.loads((directory / 'plan.json').read_text())
    if digest(directory/'TASKS.md') != plan['taskListSha256'] or task_ids(directory/'TASKS.md') != plan['taskIds']:
        raise ValueError('Prepared task list changed')
    for relative, expected in plan['snapshotSha256'].items():
        path = (directory / 'snapshot' / relative).resolve()
        if not path.is_relative_to(directory/'snapshot') or digest(path) != expected:
            raise ValueError('Runtime snapshot changed')
    for path, expected in plan['taskTreeSha256'].items():
        if tree_digest(Path(path)) != expected:
            raise ValueError('Prepared task files changed')
    for condition, expected in plan['jobConfigSha256'].items():
        if digest(directory/f'{condition}.job.json') != expected:
            raise ValueError('Prepared Harbor configuration changed')
    return plan


def run(directory, condition, *, harbor=ROOT/'eval/.venv/bin/harbor'):
    # This gate is intentionally first. No subprocess, image build, Docker
    # process or provider request is started while the explicit pause holds.
    if EXECUTION_PAUSED:
        raise RuntimeError('Harbor and live inference remain paused by the user; preparation and verification are available offline.')
    directory = Path(directory).resolve()
    plan = verify_plan(directory)
    if condition not in MODELS:
        raise ValueError('Choose A, B or Best')
    if plan['purpose'] == 'heldout':
        raise RuntimeError('Held-out execution additionally requires a completed development comparison and engine selection record.')
    environment = {**os.environ, 'HARBOR_TELEMETRY': '0', 'LITELLM_LOCAL_MODEL_COST_MAP': 'true',
                   'DOCKER_DEFAULT_PLATFORM': 'linux/amd64', 'PYTHONPATH': str(directory/'snapshot')}
    return subprocess.run([str(Path(harbor).resolve()), 'run', '--config', str(directory/f'{condition}.job.json')],
                          cwd=directory/'snapshot', env=environment, check=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest='action', required=True)
    prep = commands.add_parser('prepare')
    prep.add_argument('--task-list', type=Path, required=True)
    prep.add_argument('--task-root', type=Path, required=True)
    prep.add_argument('--output', type=Path, required=True)
    prep.add_argument('--purpose', choices=['development','heldout'], required=True)
    prep.add_argument('--engine', choices=['rules','clef-flash'])
    check = commands.add_parser('verify')
    check.add_argument('plan', type=Path)
    execute = commands.add_parser('run')
    execute.add_argument('plan', type=Path)
    execute.add_argument('--configuration', choices=['A','B','Best'], required=True)
    args = parser.parse_args()
    if args.action == 'prepare':
        plan = prepare(args.task_list,args.task_root,args.output,purpose=args.purpose,engine=args.engine)
        print(json.dumps({'plan': str(args.output.resolve()), 'purpose': plan['purpose'], 'taskIds': plan['taskIds'], 'engine': plan['engine'], 'snapshotFiles': len(plan['snapshotSha256']), 'executionPaused': EXECUTION_PAUSED}))
    elif args.action == 'verify':
        plan = verify_plan(args.plan)
        print(json.dumps({'planVerified': True, 'purpose': plan['purpose'], 'taskIds': plan['taskIds'], 'engine': plan['engine'], 'executionPaused': EXECUTION_PAUSED}))
    else:
        run(args.plan,args.configuration)


if __name__ == '__main__':
    main()
