"""Collect terminal planned jobs and publish a verifiable held-out evidence bundle.

All operations in this module are filesystem-only: no agent, verifier, Docker,
image build, provider request or Harbor process is started.
"""
import argparse
import json
from pathlib import Path
import tomllib
import shutil
import tempfile

try:
    from .collect_run import collect, latest_bundles, matches_task_name, sha256, verifier_outcome
    from .metrics import aggregate, derive, render
    from .provenance import canonical_digest, runtime_manifest
    from .select_engine import verify_selection
except ImportError:
    from collect_run import collect, latest_bundles, matches_task_name, sha256, verifier_outcome
    from metrics import aggregate, derive, render
    from provenance import canonical_digest, runtime_manifest
    from select_engine import verify_selection

ROOT=Path(__file__).resolve().parents[1]
CONDITIONS=('A','B','Best')
DERIVATION=('outputs.py','collect_run.py','metrics.py','provenance.py','select_engine.py','run_evaluation.py')


def load(path):
    return json.loads(Path(path).read_text())


def write(path,value):
    Path(path).write_text(json.dumps(value,indent=2,allow_nan=False)+'\n')


def files(directory):
    directory=Path(directory)
    result={}
    for path in sorted(directory.rglob('*')):
        if '__pycache__' in path.relative_to(directory).parts:continue
        if path.is_symlink():raise ValueError('Evidence cannot contain symlinks')
        if path.is_file():result[str(path.relative_to(directory))]=sha256(path)
    return result


def indexed(directory,index_name):
    directory=Path(directory)
    index=load(directory/index_name)
    if canonical_digest({key:value for key,value in index.items() if key!='contentId'})!=index.get('contentId'):
        raise ValueError('Evidence index changed')
    actual=files(directory);actual.pop(index_name,None)
    if actual!=index.get('files'):
        raise ValueError('Indexed evidence was modified, removed or supplemented')
    return index


def seal(directory,index_name,metadata):
    metadata={**metadata,'files':files(directory)}
    metadata['contentId']=canonical_digest(metadata)
    write(Path(directory)/index_name,metadata)
    return metadata


def copy_file(source,target):
    source,target=Path(source),Path(target)
    if source.is_symlink():raise ValueError('Evidence cannot contain symlinks')
    target.parent.mkdir(parents=True,exist_ok=True)
    shutil.copyfile(source,target)


def agent_matches(result,job,task,task_path):
    expected=job['agents'][0]
    actual=(result.get('config') or {}).get('agent') or {}
    name = result.get('task_name')
    purpose = (expected.get('kwargs') or {}).get('evaluation_purpose')
    if not matches_task_name(name, task, purpose) or not result.get('finished_at'):
        raise ValueError('Trial is incomplete or does not match the planned task')
    if name.startswith('router-dev/') and tomllib.loads((Path(task_path)/'task.toml').read_text()).get('task',{}).get('name') != name:
        raise ValueError('Development task name differs from its frozen declaration')
    if actual.get('name') not in (None,expected.get('name')) or any(actual.get(key)!=expected.get(key) for key in ('import_path','model_name','kwargs')):
        raise ValueError('Executed agent configuration differs from the frozen plan')
    if any(actual.get(key) for key in ('base_url','model_api_key_name','model_api_format','skip_model_parsing','mcp_servers','skills')):
        raise ValueError('Executed agent introduced an unplanned endpoint, skill or MCP setting')
    recorded=(result.get('task_id') or {}).get('path')
    if recorded is not None and str(Path(recorded))!=str(Path(task_path)):
        raise ValueError('Executed task path differs from the frozen plan')


def runtime_matches(trial,snapshot,condition,purpose,selection_id):
    path=Path(trial)/'agent/router-inputs/runtime-manifest.json'
    if not path.exists():return False
    expected=runtime_manifest(snapshot,condition=condition,purpose=purpose)
    expected['selectionId']=selection_id
    if load(path)!=expected:raise ValueError('Executed runtime inputs differ from the frozen snapshot')
    return True


def collection_destination(directory,destination,purpose,root):
    directory,destination,root=(Path(path).resolve() for path in (directory,destination,root))
    if destination.exists():raise FileExistsError('Preserve the existing collection')
    if destination.is_relative_to(directory/'snapshot'):raise ValueError('Collection cannot change the runtime snapshot')
    if purpose in ('development','heldout-followup') and any(destination.is_relative_to(root/name) for name in ('runs','traces')):
        raise ValueError('Development or follow-up collection must stay outside held-out runs/traces')
    return destination


def collect_plan(directory,destination,*,conditions=CONDITIONS,root=ROOT):
    try:
        from .run_evaluation import verify_plan
    except ImportError:
        from run_evaluation import verify_plan
    directory,destination,root=(Path(path).resolve() for path in (directory,destination,root))
    plan=verify_plan(directory,root=root)
    conditions=tuple(conditions)
    if not conditions or len(set(conditions))!=len(conditions) or any(condition not in CONDITIONS for condition in conditions):
        raise ValueError('Choose unique A/B/Best conditions')
    destination=collection_destination(directory,destination,plan['purpose'],root)
    completed=[]
    for condition in conditions:
        job=load(directory/f'{condition}.job.json')
        job_dir=Path(job['jobs_dir'])/job['job_name']
        result=load(job_dir/'result.json')
        stats=result.get('stats') or {}
        if not result.get('finished_at') or stats.get('n_running_trials')!=0 or stats.get('n_pending_trials')!=0:
            raise ValueError('Job is not terminal; inspect/poll the original job instead of restarting it')
        trials={}
        for child in sorted(job_dir.iterdir()):
            if not child.is_dir() or not (child/'result.json').is_file():continue
            trial=load(child/'result.json')
            name=trial.get('task_name','')
            task=name.rsplit('/', 1)[-1]
            if task not in plan['taskIds'] or task in trials:raise ValueError('Job has extra or duplicate task trials')
            position=plan['taskIds'].index(task)
            agent_matches(trial,job,task,plan['taskPaths'][position])
            verified=runtime_matches(child,directory/'snapshot',condition,plan['purpose'],plan.get('selectionId'))
            trials[task]=(child,verified)
        if set(trials)!=set(plan['taskIds']) or result.get('n_total_trials')!=len(trials):
            raise ValueError('Terminal job is missing a required trial')
        completed.append((condition,job_dir,trials))
    destination.parent.mkdir(parents=True,exist_ok=True)
    with tempfile.TemporaryDirectory(prefix='.collect-plan-',dir=destination.parent) as temporary:
        pending=Path(temporary)/'collection';pending.mkdir()
        members=[]
        for condition,job_dir,trials in completed:
            for task in plan['taskIds']:
                source,verified=trials[task]
                target=pending/'runs'/condition/task
                collect(source,target,condition=condition,task_id=task,purpose=plan['purpose'],heldout=root/'HELDOUT.md')
                metric=derive(target)
                if metric['selectionId']!=plan.get('selectionId'):raise ValueError('Trial selection identity does not match the frozen plan')
                members.append({'condition':condition,'taskId':task,'run':str(target.relative_to(pending)),
                                'runtimeInputsVerified':verified,'verifierOutcome':metric['verifierOutcome']})
            for name in ('result.json','config.json','job.log'):
                if (job_dir/name).is_file():copy_file(job_dir/name,pending/'jobs'/condition/name)
            copy_file(directory/f'{condition}.job.json',pending/'inputs'/f'{condition}.job.json')
        for name in ('plan.json','TASKS.md','selection.json'):
            if (directory/name).is_file():copy_file(directory/name,pending/'inputs'/name)
        index=seal(pending,'collection.json',{'schemaVersion':1,'purpose':plan['purpose'],'taskIds':plan['taskIds'],
                   'conditions':list(conditions),'selectionId':plan.get('selectionId'),'engine':plan['engine'],
                   'planSha256':sha256(directory/'plan.json'),'members':members})
        pending.rename(destination)
    return index


def joined(run):
    run=Path(run)
    manifest=load(run/'run.json')
    raw=run/'raw';result=load(raw/'result.json')
    rows=[];receipts=[]
    if manifest['condition']=='Best':
        for path in latest_bundles(raw):
            receipt=load(path);receipts.append({'source':str(path.relative_to(raw)),'receipt':receipt})
            for line in (path.parent/'decisions.jsonl').read_text().splitlines():
                if line.strip():
                    rows.append({**json.loads(line),'evaluation':{key:manifest[key] for key in ('taskId','condition','purpose')},
                                 'verifierOutcome':verifier_outcome(result),'verifierResultSha256':sha256(raw/'result.json')})
    return receipts,rows


def copy_run(source,target):
    source,target=Path(source),Path(target)
    derive(source) # Verify all raw hashes and derivation semantics before copying.
    manifest=load(source/'run.json')
    copy_file(source/'run.json',target/'run.json')
    for relative in manifest['sourceFiles']:copy_file(source/'raw'/relative,target/'raw'/relative)
    receipts,rows=joined(source)
    write(target/'receipts.json',receipts)
    (target/'decisions.jsonl').write_text(''.join(json.dumps(row)+'\n' for row in rows))


def measurement_gaps(report):
    gaps=[]
    for row in report['rows']:
        fields=[]
        if any(value is None for value in row['paidCostSplitUsd'].values()):fields.append('paid-price/cost evidence')
        if row['unknownOutcomes']:fields.append('independent verifier outcomes')
        if row['codingCacheHitRate'] is None:fields.append('coding cache hit rate')
        if row['medianCodingCallLatencyMs'] is None:fields.append('coding-call latency')
        if row['medianHttpAttemptLatencyMs'] is None or row['unknownHttpAttempts'] is None or row['unknownHttpAttempts']>0:fields.append('HTTP-attempt latency coverage')
        if any(value is None for value in row['taskWallClockMs'].values()):fields.append('task wall time')
        if row['committedPhysicalModelSwitches'] is None or row['committedRoutingEffortChanges'] is None:fields.append('routing switch counts')
        if fields:gaps.append({'condition':row['condition'],'unknownOrUndefined':fields})
    return gaps


def publish(directory,collections,destination,*,root=ROOT):
    try:
        from .run_evaluation import verify_plan
    except ImportError:
        from run_evaluation import verify_plan
    directory,destination,root=(Path(path).resolve() for path in (directory,destination,root))
    if destination.exists():raise FileExistsError('Preserve the existing published bundle')
    plan=verify_plan(directory,root=root)
    if plan['purpose']!='heldout' or not plan.get('selectionId'):raise ValueError('Publication requires held-out inputs frozen from development evidence')
    selection=verify_selection(directory/'selection.json',root=root)
    members={}
    for collection in collections:
        collection=Path(collection).resolve();index=indexed(collection,'collection.json')
        if index.get('planSha256')!=sha256(directory/'plan.json') or index.get('purpose')!='heldout' or index.get('selectionId')!=plan['selectionId']:
            raise ValueError('Collection belongs to a different plan, purpose or engine freeze')
        for member in index['members']:
            key=(member['condition'],member['taskId'])
            if key in members:raise ValueError('Duplicate collection member')
            members[key]=(collection/member['run'],member)
    expected={(condition,task) for condition in CONDITIONS for task in plan['taskIds']}
    if set(members)!=expected:raise ValueError('Publication requires exactly one A/B/Best run for every official ID')
    for (condition,task),(source,member) in members.items():
        result=load(source/'raw/result.json');job=load(directory/f'{condition}.job.json')
        agent_matches(result,job,task,plan['taskPaths'][plan['taskIds'].index(task)])
        if runtime_matches(source/'raw',directory/'snapshot',condition,'heldout',plan['selectionId'])!=member['runtimeInputsVerified']:
            raise ValueError('Collected runtime provenance changed')
    destination.parent.mkdir(parents=True,exist_ok=True)
    with tempfile.TemporaryDirectory(prefix='.publish-',dir=destination.parent) as temporary:
        pending=Path(temporary)/'bundle';pending.mkdir()
        for (condition,task),(source,_) in members.items():copy_run(source,pending/'runs'/condition/task)
        for evidence in selection['evidence']:
            relative=Path(evidence['run'])
            if relative.is_absolute() or '..' in relative.parts:raise ValueError('Development evidence must have portable repository-relative paths')
            copy_run(root/relative,pending/relative)
        for relative in plan['snapshotSha256']:copy_file(directory/'snapshot'/relative,pending/'frozen-runtime'/relative)
        for name in ('plan.json','TASKS.md','selection.json','A.job.json','B.job.json','Best.job.json'):
            copy_file(directory/name,pending/'inputs'/name)
        copy_file(directory/'selection.json',pending/'selection.json')
        copy_file(directory/'TASKS.md',pending/'HELDOUT.md')
        for name in DERIVATION:copy_file(Path(__file__).parent/name,pending/'derivation'/name)
        report=aggregate([pending/'runs'/condition/task for condition in CONDITIONS for task in plan['taskIds']],
                         purpose='heldout',task_ids=plan['taskIds'],heldout=pending/'HELDOUT.md',selection=pending/'selection.json',root=pending)
        write(pending/'metrics.json',report)
        (pending/'RESULTS.md').write_text(render(report))
        for task in plan['taskIds']:
            _,rows=joined(pending/'runs/Best'/task)
            path=pending/'traces'/(task+'.jsonl');path.parent.mkdir(exist_ok=True)
            for row in rows:row['evaluation'].update(selectionId=plan['selectionId'],runtimeFingerprint=selection['runtimeFingerprint'],planSha256=sha256(directory/'plan.json'))
            path.write_text(''.join(json.dumps(row)+'\n' for row in rows))
        (pending/'BUNDLE_README.md').write_text('Generated held-out evidence bundle. No job is started by publication.\n\nVerify offline: `python3 derivation/outputs.py verify .`\n\nPlugin installation/design documents remain in the submission repository.\nPaid prices are unknown unless separately evidenced; estimates are not bills.\n')
        metadata={'schemaVersion':1,'purpose':'heldout','taskIds':plan['taskIds'],'engine':plan['engine'],
                  'selectionId':plan['selectionId'],'runtimeFingerprint':selection['runtimeFingerprint'],'planSha256':sha256(directory/'plan.json'),'measurementGaps':measurement_gaps(report),
                  'verificationScope':'raw integrity, frozen provenance and arithmetic; not full submission completion'}
        index=seal(pending,'bundle.json',metadata)
        verify_bundle(pending)
        pending.rename(destination)
    return index


def verify_bundle(directory):
    directory=Path(directory).resolve();index=indexed(directory,'bundle.json')
    if index.get('purpose')!='heldout':raise ValueError('Not a held-out publication')
    selection=verify_selection(directory/'selection.json',root=directory)
    plan=load(directory/'inputs/plan.json')
    if selection['selectionId']!=index.get('selectionId') or selection['selectedEngine']!=index.get('engine') or runtime_manifest(directory/'frozen-runtime',condition='Best',purpose='heldout')['runtimeFingerprint']!=selection['runtimeFingerprint']:
        raise ValueError('Published engine/runtime no longer matches development evidence')
    if sha256(directory/'inputs/plan.json')!=index.get('planSha256') or plan.get('selectionId')!=index.get('selectionId') or sha256(directory/'selection.json')!=plan.get('selectionSha256') or sha256(directory/'inputs/selection.json')!=plan.get('selectionSha256'):
        raise ValueError('Published plan/selection binding changed')
    if sha256(directory/'HELDOUT.md')!=plan['taskListSha256'] or plan['taskIds']!=index['taskIds']:
        raise ValueError('Published official list differs from the frozen plan')
    for relative,expected in plan['snapshotSha256'].items():
        if sha256(directory/'frozen-runtime'/relative)!=expected:raise ValueError('Published runtime snapshot changed')
    for condition in CONDITIONS:
        if sha256(directory/'inputs'/f'{condition}.job.json')!=plan['jobConfigSha256'][condition]:raise ValueError('Published job configuration changed')
    for condition in CONDITIONS:
        job=load(directory/'inputs'/f'{condition}.job.json')
        for task in index['taskIds']:
            source=directory/'runs'/condition/task
            agent_matches(load(source/'raw/result.json'),job,task,plan['taskPaths'][plan['taskIds'].index(task)])
            runtime_matches(source/'raw',directory/'frozen-runtime',condition,'heldout',index['selectionId'])
    paths=[directory/'runs'/condition/task for condition in CONDITIONS for task in index['taskIds']]
    report=aggregate(paths,purpose='heldout',task_ids=index['taskIds'],heldout=directory/'HELDOUT.md',selection=directory/'selection.json',root=directory)
    if index.get('measurementGaps')!=measurement_gaps(report):raise ValueError('Published metric completeness changed')
    if load(directory/'metrics.json')!=report or (directory/'RESULTS.md').read_text()!=render(report):raise ValueError('Published figures differ from raw evidence')
    for task in index['taskIds']:
        _,rows=joined(directory/'runs/Best'/task)
        for row in rows:row['evaluation'].update(selectionId=index['selectionId'],runtimeFingerprint=index['runtimeFingerprint'],planSha256=sha256(directory/'inputs/plan.json'))
        actual=[json.loads(line) for line in (directory/'traces'/(task+'.jsonl')).read_text().splitlines() if line.strip()]
        if actual!=rows:raise ValueError('Published decision trace differs from its raw source/freeze')
    return index


def main():
    parser=argparse.ArgumentParser(description=__doc__);commands=parser.add_subparsers(dest='action',required=True)
    collect_cmd=commands.add_parser('collect');collect_cmd.add_argument('plan',type=Path);collect_cmd.add_argument('destination',type=Path)
    collect_cmd.add_argument('--configuration',choices=CONDITIONS,action='append')
    publish_cmd=commands.add_parser('publish');publish_cmd.add_argument('plan',type=Path);publish_cmd.add_argument('destination',type=Path)
    publish_cmd.add_argument('--collection',type=Path,action='append',required=True)
    verify_cmd=commands.add_parser('verify');verify_cmd.add_argument('bundle',type=Path)
    args=parser.parse_args()
    if args.action=='collect':result=collect_plan(args.plan,args.destination,conditions=args.configuration or CONDITIONS)
    elif args.action=='publish':result=publish(args.plan,args.collection,args.destination)
    else:result=verify_bundle(args.bundle)
    print(json.dumps({'verified':True,'purpose':result['purpose'],'contentId':result['contentId']}))


if __name__=='__main__':main()
