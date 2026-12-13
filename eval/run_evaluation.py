"""Prepare reproducible Harbor A/B/Best jobs and collect their terminal evidence."""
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
EXECUTION_PAUSED = os.environ.get("ROUTER_PAUSE_EVALUATION") == "1"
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


def prepare(task_list, task_root, destination, *, purpose, engine=None, selection=None, root=ROOT, model_pool=None, estimated_task_limit=None):
    root, task_list, task_root, destination = (Path(path).resolve() for path in (root, task_list, task_root, destination))
    alternate = model_pool in ('google-openai', 'openai-mini')
    followup = purpose == 'heldout-followup'
    if followup and (not alternate or selection is not None):
        raise ValueError('A Best-only follow-up requires an API model pool and no formal selection')
    if model_pool == 'openai-mini' and purpose == 'heldout':
        raise ValueError('OpenAI mini uses separate development or Best-only follow-up plans')
    if model_pool is not None and (not alternate or engine not in (None, 'rules', 'failure-evidence')):
        raise ValueError('API model pools require Rules or failure-evidence')
    if estimated_task_limit is not None and (
        not alternate or not 0 < estimated_task_limit <= 1
    ):
        raise ValueError('A custom estimate ceiling must be in (0, 1.00] with an API model pool')
    if purpose not in ('development', 'heldout', 'heldout-followup') or engine not in (None, 'rules', 'clef-flash', 'failure-evidence'):
        raise ValueError('Invalid evaluation purpose or engine')
    if destination.exists():
        raise FileExistsError('Plan destination exists; preserve the prior snapshot')
    if purpose in ('heldout', 'heldout-followup') and task_list.read_bytes() != (root / 'HELDOUT.md').read_bytes():
        raise ValueError('Held-out plans must preserve the official list byte for byte')
    selection_record = None
    if selection is not None:
        if purpose!='heldout':raise ValueError('An engine freeze is only attached to held-out plans')
        try:
            from .select_engine import verify_selection
            from .provenance import runtime_manifest
        except ImportError:
            from select_engine import verify_selection
            from provenance import runtime_manifest
        selection_record=verify_selection(selection,root=root)
        if runtime_manifest(root,condition='Best',purpose='heldout')['runtimeFingerprint']!=selection_record['runtimeFingerprint']:
            raise ValueError('Runtime changed after the development engine selection')
        if engine is not None and engine!=selection_record['selectedEngine']:
            raise ValueError('Prepared engine contradicts the development selection')
        engine=selection_record['selectedEngine']
    if selection_record is not None and selection_record.get('modelPool') != model_pool:
        raise ValueError('Selection belongs to a different model pool')
    if alternate and engine is None:
        engine = 'rules'
    if not alternate and engine == 'failure-evidence':
        raise ValueError('Use the Google/OpenAI pool for failure-evidence evaluation')
    ids = task_ids(task_list)
    if purpose == 'development' and set(ids) & set(task_ids(root / 'HELDOUT.md')):
        raise ValueError('Official held-out IDs cannot be used for development tuning')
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
        if selected not in (('rules', 'failure-evidence') if alternate else ('rules', 'clef-flash')):
            raise ValueError('Snapshot has no supported engine')
        shutil.copyfile(task_list, pending / 'TASKS.md')
        if estimated_task_limit is not None:
            transport_policy = snapshot / f'eval/transport-policy-{model_pool}.json'
            settings = json.loads(transport_policy.read_text())
            settings['estimatedTaskLimitUsd'] = estimated_task_limit
            transport_policy.write_text(json.dumps(settings, indent=2)+'\n')
        runtime_hashes = {str(path.relative_to(snapshot)): digest(path) for path in sorted(snapshot.rglob('*')) if path.is_file()}
        jobs = {}
        models = {'A':'openai/gpt-5.4-mini','B':MODELS['A'],'Best':MODELS['Best']} if alternate else MODELS
        if model_pool == 'openai-mini':
            models = {'A': 'openai/gpt-5.4-mini', 'B': 'openai/gpt-4o-mini', 'Best': 'openai/gpt-4o-mini'}
        if followup:
            models = {'Best': models['Best']}
        for condition, model in models.items():
            kwargs = {'version': '1.8.0', 'evaluation_purpose': purpose}
            if selection_record is not None:kwargs['selection_id']=selection_record['selectionId']
            if alternate:
                kwargs['model_pool'] = model_pool
                if model_pool == 'openai-mini' and condition != 'Best':
                    kwargs['reasoning_effort'] = 'low' if condition == 'A' else 'off'
            elif condition == 'B':
                kwargs['reasoning_effort'] = 'off'
            if condition == 'Best':
                kwargs['routing'] = True
            overlays = [str(destination / 'snapshot/eval/harbor-runtime.compose.yaml')]
            if model_pool == 'openai-mini':
                overlays.append(str(destination / 'snapshot/eval/harbor-openai-mini-Best.compose.yaml'))
            elif alternate:
                overlays.append(str(destination / f'snapshot/eval/harbor-{model_pool}-{condition}.compose.yaml'))
            elif condition != 'B':
                overlays.append(str(destination / 'snapshot/eval/harbor-google-credentials.compose.yaml'))
            if not alternate and condition != 'A':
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
                    'jobConfigSha256': {condition: digest(pending/f'{condition}.job.json') for condition in models},
                    'taskPaths': [str(path) for path in paths],
                    'taskTreeSha256': {str(path): tree_digest(path) for path in paths},
                    'selectionStatus': 'development comparison still required before held-out execution',
                    'executionPaused': EXECUTION_PAUSED}
        if followup:
            manifest['selectionStatus'] = 'Best-only follow-up on previously evaluated IDs'
        if alternate:
            manifest['modelPool'] = model_pool
        if selection_record is not None:
            shutil.copyfile(selection,pending/'selection.json')
            manifest['selectionSha256']=digest(pending/'selection.json')
            manifest['selectionId']=selection_record['selectionId']
            manifest['selectionStatus']='frozen from verified development comparison'
        (pending / 'plan.json').write_text(json.dumps(manifest, indent=2)+'\n')
        # The output is a snapshot, not a claim that engine tuning is complete.
        pending.rename(destination)
    return manifest


def verify_plan(directory, *, root=ROOT):
    directory = Path(directory).resolve()
    plan = json.loads((directory / 'plan.json').read_text())
    if digest(directory/'TASKS.md') != plan['taskListSha256'] or task_ids(directory/'TASKS.md') != plan['taskIds']:
        raise ValueError('Prepared task list changed')
    observed={str(path.relative_to(directory/'snapshot')) for path in (directory/'snapshot').rglob('*') if path.is_file() and '__pycache__' not in path.relative_to(directory/'snapshot').parts}
    if observed!=set(plan['snapshotSha256']):raise ValueError('Runtime snapshot gained or lost files')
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
    if plan['purpose'] in ('heldout','heldout-followup') and (directory/'TASKS.md').read_bytes()!=(Path(root)/'HELDOUT.md').read_bytes():
        raise ValueError('Prepared held-out list differs from the official list')
    if plan['purpose'] == 'heldout-followup':
        if plan.get('modelPool') not in ('google-openai', 'openai-mini') or set(plan['jobConfigSha256']) != {'Best'} or plan.get('selectionId') or plan.get('selectionSha256'):
            raise ValueError('Invalid Best-only follow-up plan')
        job = json.loads((directory/'Best.job.json').read_text())
        settings = job['agents'][0]['kwargs']
        if (settings.get('evaluation_purpose') != 'heldout-followup' or settings.get('routing') is not True
                or settings.get('model_pool') != plan['modelPool']
                or job['n_samples'] != 1 or job['n_concurrent_trials'] != 1 or job['retry']['max_retries'] != 0
                or [task['path'] for task in job['tasks']] != plan['taskPaths']):
            raise ValueError('Follow-up job must run each original task once with the router')
    if plan.get('selectionSha256'):
        if digest(directory/'selection.json')!=plan['selectionSha256']:
            raise ValueError('Prepared engine selection changed')
        try:
            from .select_engine import verify_selection
            from .provenance import runtime_manifest
        except ImportError:
            from select_engine import verify_selection
            from provenance import runtime_manifest
        selected=verify_selection(directory/'selection.json',root=root)
        if selected.get('modelPool')!=plan.get('modelPool') or selected['selectedEngine']!=plan['engine'] or selected['selectionId']!=plan['selectionId'] or runtime_manifest(directory/'snapshot',condition='Best',purpose='heldout')['runtimeFingerprint']!=selected['runtimeFingerprint']:
            raise ValueError('Frozen runtime/engine does not match its development evidence')
    return plan


def run(directory, condition, *, harbor=ROOT/'eval/.venv/bin/harbor', root=ROOT, collect_after=True, destination=None):
    # This gate is intentionally first. No subprocess, image build, Docker
    # process or provider request is started while the explicit pause holds.
    if EXECUTION_PAUSED:
        raise RuntimeError('Harbor and live inference remain paused by the user; preparation and verification are available offline.')
    directory = Path(directory).resolve()
    plan = verify_plan(directory,root=root)
    if condition not in plan['jobConfigSha256']:
        raise ValueError('Choose A, B or Best')
    if plan['purpose'] == 'heldout' and not plan.get('selectionSha256'):
        raise RuntimeError('Held-out execution additionally requires a completed development comparison and engine selection record.')
    job=json.loads((directory/f'{condition}.job.json').read_text())
    if job['agents'][0]['kwargs'].get('model_pool') in ('google-openai', 'openai-mini') and os.environ.get('ROUTER_ALLOW_OPENAI_API') != '1':
        raise RuntimeError('API development runs require explicit ROUTER_ALLOW_OPENAI_API=1')
    if (Path(job['jobs_dir'])/job['job_name']).exists():raise FileExistsError('Job already exists; inspect or collect it instead of restarting')
    output=None
    if collect_after:
        try:
            from .outputs import collection_destination
        except ImportError:
            from outputs import collection_destination
        output=Path(destination) if destination else Path(root)/'verification/evaluations'/(plan['purpose']+'-'+digest(directory/'plan.json')[:12])/condition
        output=collection_destination(directory,output,plan['purpose'],root)
    environment = {**os.environ, 'HARBOR_TELEMETRY': '0', 'LITELLM_LOCAL_MODEL_COST_MAP': 'true',
                   'DOCKER_DEFAULT_PLATFORM': 'linux/amd64', 'PYTHONPATH': str(directory/'snapshot')}
    version=subprocess.run([str(Path(harbor).resolve()),'--version'],env=environment,capture_output=True,text=True,check=False)
    if version.returncode or re.search(r'(?:^|\s)0\.28\.0\s*$',version.stdout) is None:
        raise RuntimeError('Evaluation requires Harbor 0.28.0 before any job is started')
    process=subprocess.run([str(Path(harbor).resolve()), 'run', '--config', str(directory/f'{condition}.job.json')],
                           cwd=directory/'snapshot',env=environment,check=False)
    collected=None
    if collect_after:
        try:
            from .outputs import collect_plan
        except ImportError:
            from outputs import collect_plan
        collected=collect_plan(directory,output,conditions=[condition],root=root)
    return {'harborExitCode':process.returncode,'collectionId':collected['contentId'] if collected else None,
            'taskSuccessInferredFromExitCode':False}



def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest='action', required=True)
    prep = commands.add_parser('prepare')
    prep.add_argument('--task-list', type=Path, required=True)
    prep.add_argument('--task-root', type=Path, required=True)
    prep.add_argument('--output', type=Path, required=True)
    prep.add_argument('--purpose', choices=['development','heldout','heldout-followup'], required=True)
    prep.add_argument('--estimated-task-limit',type=float)
    prep.add_argument('--model-pool',choices=['google-openai', 'openai-mini'])
    prep.add_argument('--engine', choices=['rules','clef-flash','failure-evidence'])
    prep.add_argument('--selection',type=Path,help='Verified development engine-selection record for held-out freezing')
    check = commands.add_parser('verify')
    check.add_argument('plan', type=Path)
    execute = commands.add_parser('run')
    execute.add_argument('plan', type=Path)
    execute.add_argument('--configuration', choices=['A','B','Best'], required=True)
    execute.add_argument('--collection-output',type=Path)
    args = parser.parse_args()
    if args.action == 'prepare':
        plan = prepare(args.task_list,args.task_root,args.output,purpose=args.purpose,engine=args.engine,selection=args.selection,model_pool=args.model_pool,estimated_task_limit=args.estimated_task_limit)
        print(json.dumps({'plan': str(args.output.resolve()), 'purpose': plan['purpose'], 'taskIds': plan['taskIds'], 'engine': plan['engine'], 'snapshotFiles': len(plan['snapshotSha256']), 'executionPaused': EXECUTION_PAUSED}))
    elif args.action == 'verify':
        plan = verify_plan(args.plan)
        print(json.dumps({'planVerified': True, 'purpose': plan['purpose'], 'taskIds': plan['taskIds'], 'engine': plan['engine'], 'executionPaused': EXECUTION_PAUSED}))
    else:
        print(json.dumps(run(args.plan,args.configuration,destination=args.collection_output)))


if __name__ == '__main__':
    main()
