"""Temporary synthetic publication fixtures; never benchmark evidence."""
import json
from pathlib import Path
import shutil
from .metrics_fixtures import PROFILE,synthetic_run
from .provenance import runtime_manifest
from .run_evaluation import prepare
from .select_engine import select


def project(root):
    root=Path(root).resolve()
    for name in ['src','config','eval']:(root/name).mkdir(parents=True)
    (root/'src/index.ts').write_text('synthetic runtime; not a working coding agent')
    for name in ['policy.json','request-routing.json','models.json']:(root/'config'/name).write_text('{}')
    (root/'config/decision-engine.json').write_text('{"selected":"rules","clef":{"threshold":0.8}}')
    for name in ['harbor_heldout.py','provenance.py','harbor-heldout.ts','harbor-cloudflare.ts','harbor-credentials.ts','guarded-pi.mjs','transport-guard.mjs']:
        (root/'eval'/name).write_text('synthetic source')
    (root/'eval/transport-policy.json').write_text(json.dumps(PROFILE)+'\n')
    (root/'HELDOUT.md').write_text('official-one: https://example.invalid/one\nofficial-two: https://example.invalid/two\n')
    metadata=runtime_manifest(root,condition='Best',purpose='development')
    baselines=[synthetic_run(root/'verification/development',condition=condition,provenance=metadata) for condition in ('A','B')]
    candidates={engine:[synthetic_run(root/'verification/development',engine=engine,provenance=metadata)] for engine in ('rules','clef-flash')}
    selection=root/'selection.json';select(baselines,candidates,selection,root=root)
    tasks=root/'task-cache'
    for task in ['official-one','official-two']:
        (tasks/task).mkdir(parents=True);(tasks/task/'task.toml').write_text('synthetic metadata')
    directory=root/'plan'
    plan=prepare(root/'HELDOUT.md',tasks,directory,purpose='heldout',selection=selection,root=root)
    return directory,plan


def finish_job(root,directory,condition):
    root,directory=Path(root),Path(directory)
    plan=json.loads((directory/'plan.json').read_text())
    job=json.loads((directory/f'{condition}.job.json').read_text())
    folder=Path(job['jobs_dir'])/job['job_name'];folder.mkdir(parents=True)
    metadata=runtime_manifest(directory/'snapshot',condition=condition,purpose='heldout')
    for task in plan['taskIds']:
        run=synthetic_run(root/'synthetic-work',condition=condition,task=task,purpose='heldout',provenance=metadata,selection_id=plan['selectionId'])
        original=run.parent/'trial'
        result=json.loads((original/'result.json').read_text())
        result['config']['agent']=job['agents'][0]
        result['task_id']={'path':job['tasks'][plan['taskIds'].index(task)]['path']}
        (original/'result.json').write_text(json.dumps(result))
        shutil.copytree(original,folder/result['trial_name'])
    (folder/'result.json').write_text(json.dumps({'schema_version':1,'finished_at':'2026-12-11T10:01:00Z','n_total_trials':len(plan['taskIds']),
        'stats':{'n_completed_trials':len(plan['taskIds']),'n_errored_trials':0,'n_running_trials':0,'n_pending_trials':0}}))
    (folder/'config.json').write_text(json.dumps(job))
    return folder
