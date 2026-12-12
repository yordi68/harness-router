"""Choose/freeze an engine from development A/B and two routed engine runs."""
import argparse
import json
from pathlib import Path

try:
    from .metrics import derive
    from .provenance import canonical_digest
except ImportError:
    from metrics import derive
    from provenance import canonical_digest

ROOT=Path(__file__).resolve().parents[1]
GOOGLE_OPENAI_RULE='quality, complete catalog-estimated cost, wall time, default Rules on ties with missing cost or time; v1'
RULE='quality, complete catalog-estimated task cost rounded to 9 USD decimals, task wall time, default rules on exact tie or when both costs are unavailable at equal quality; v2'


def selection_data(baselines, candidates, *, root=ROOT):
    root=Path(root).resolve()
    if set(candidates) not in ({'rules','clef-flash'},{'rules','failure-evidence'}):
        raise ValueError('Compare both implemented engines before freezing Best')
    metrics=[]
    for role,paths in [('baseline',baselines),*sorted(candidates.items())]:
        for path in paths:
            path=Path(path).resolve()
            if not path.is_relative_to(root) or any(part in {'.cache','.venv','node_modules','.git'} for part in path.relative_to(root).parts):
                raise ValueError('Selection evidence must be archived inside the repository outside runtime caches')
            metric=derive(path)
            if metric['purpose']!='development' or not metric['selectionEligible']:
                raise ValueError('Engine selection requires native, purpose-bound development evidence with matching trace/runtime provenance')
            if role=='baseline' and metric['condition'] not in ('A','B') or role!='baseline' and (metric['condition']!='Best' or metric['engine']!=role):
                raise ValueError('Engine candidate/baseline label does not match the executed run')
            metrics.append((role,path,metric))
    pools={metric.get('modelPool') for _,_,metric in metrics}
    if len(pools)!=1:
        raise ValueError('Selection cannot mix model pools')
    pool=next(iter(pools))
    if set(candidates)!=({'rules','failure-evidence'} if pool=='google-openai' else {'rules','clef-flash'}):
        raise ValueError('Engine candidates do not match the model pool')
    tasks=sorted({metric['taskId'] for _,_,metric in metrics})
    official={line.split(':',1)[0].strip() for line in (root/'HELDOUT.md').read_text().splitlines() if line.strip()}
    if not tasks or set(tasks)&official:
        raise ValueError('Selection must use development tasks outside the official held-out list')
    seen=set();result_hashes=set()
    for role,_,metric in metrics:
        key=(role,metric['condition'],metric['taskId'])
        if key in seen or metric['provenance']['rawResultSha256'] in result_hashes:
            raise ValueError('Duplicate or reused engine-selection trial')
        seen.add(key);result_hashes.add(metric['provenance']['rawResultSha256'])
    expected={('baseline',condition,task) for condition in ('A','B') for task in tasks}|{(engine,'Best',task) for engine in candidates for task in tasks}
    if seen!=expected:raise ValueError('Every development task requires A, B and both engine candidates')
    fingerprints={metric['runtimeFingerprint'] for _,_,metric in metrics}
    if len(fingerprints)!=1 or None in fingerprints:
        raise ValueError('Candidate runs must share one frozen runtime/configuration except engine selection')
    for task in tasks:
        checksums={metric['provenance']['taskChecksum'] for _,_,metric in metrics if metric['taskId']==task}
        if len(checksums)!=1 or None in checksums or '' in checksums:
            raise ValueError('Candidate task bytes/checksums differ or are missing')
    scores={}
    for engine in candidates:
        rows=[metric for role,_,metric in metrics if role==engine]
        costs=[metric['catalogEstimates']['totalUsd'] for metric in rows]
        times=[metric['timing']['taskWallClockMs'] for metric in rows]
        scores[engine]={'tasksPassed':sum(row['verifierOutcome']['status']=='passed' for row in rows),
                        'taskCount':len(tasks),'catalogEstimatedTotalUsd':round(sum(costs),9) if all(value is not None for value in costs) else None,
                        'taskWallClockMs':sum(times) if all(value is not None for value in times) else None}
    quality=max(score['tasksPassed'] for score in scores.values())
    if quality==0:raise ValueError('No routed engine has solved a development task; pipeline not yet proven')
    winners=[engine for engine,score in scores.items() if score['tasksPassed']==quality]
    basis='highest independent verifier pass count'
    # Development exposed a symmetric gap: both successful runs retained a
    # Google allowance. Keep the existing local default without inferring price
    # or ranking speed when the preceding cost comparison cannot be made.
    if pool=='google-openai' and len(winners)>1 and any(scores[engine]['catalogEstimatedTotalUsd'] is None for engine in winners):
        winners=['rules']
        basis+='; comparison incomplete, retain local default rules'
    if len(winners)>1 and all(scores[engine]['catalogEstimatedTotalUsd'] is None for engine in winners):
        winners=['rules']
        basis+='; both costs unavailable, retain local default rules without a cost or speed claim'
    if len(winners)>1:
        if any(scores[engine]['catalogEstimatedTotalUsd'] is None for engine in winners):
            raise ValueError('Quality tie cannot be broken with missing cost evidence')
        cheapest=min(scores[engine]['catalogEstimatedTotalUsd'] for engine in winners)
        winners=[engine for engine in winners if scores[engine]['catalogEstimatedTotalUsd']==cheapest]
        basis+='; lowest complete catalog estimate'
    if pool=='google-openai' and len(winners)>1 and any(scores[engine]['taskWallClockMs'] is None for engine in winners):
        winners=['rules']
        basis+='; comparison incomplete, retain local default rules'
    if len(winners)>1:
        if any(scores[engine]['taskWallClockMs'] is None for engine in winners):
            raise ValueError('Cost/quality tie cannot be broken with missing wall times')
        fastest=min(scores[engine]['taskWallClockMs'] for engine in winners)
        winners=[engine for engine in winners if scores[engine]['taskWallClockMs']==fastest]
        basis+='; lowest total task wall time'
    chosen='rules' if len(winners)>1 else winners[0]
    if len(winners)>1:basis+='; exact tie uses default rules'
    evidence=[]
    for role,path,metric in sorted(metrics,key=lambda item:(item[0],item[2]['condition'],item[2]['taskId'])):
        reference=str(path.relative_to(root)) if path.is_relative_to(root) else str(path)
        evidence.append({'role':role,'run':reference,'metricsSha256':canonical_digest(metric),
                         'collectedRunSha256':metric['provenance']['collectedRunSha256'],
                         'rawSourceSha256':metric['provenance']['rawSourceSha256']})
    payload={**({'modelPool':pool} if pool else {}),'schemaVersion':1,'selectionRule':GOOGLE_OPENAI_RULE if pool else RULE,'purpose':'development','taskIds':tasks,
             'selectedEngine':chosen,'basis':basis,'scores':scores,'runtimeFingerprint':next(iter(fingerprints)),
             'evidence':evidence,'limitations':['Development choice only; no held-out effectiveness claim.',
             'Cost tie-break uses complete published/catalog estimates, not billed prices or retained allowances.']}
    return {**payload,'selectionId':canonical_digest(payload)}


def select(baselines,candidates,destination,*,root=ROOT):
    destination=Path(destination)
    if destination.exists():raise FileExistsError('Preserve the existing engine-selection record')
    record=selection_data(baselines,candidates,root=root)
    with destination.open('x') as output:json.dump(record,output,indent=2,allow_nan=False);output.write('\n')
    return record


def verify_selection(path,*,root=ROOT):
    root=Path(root).resolve()
    record=json.loads(Path(path).read_text())
    if canonical_digest({key:value for key,value in record.items() if key!='selectionId'})!=record.get('selectionId'):
        raise ValueError('Engine-selection record changed')
    baselines=[];candidates={engine:[] for engine in record['scores']}
    for evidence in record.get('evidence',[]):
        source=Path(evidence['run'])
        if not source.is_absolute():source=root/source
        if evidence['role']=='baseline':baselines.append(source)
        elif evidence['role'] in candidates:candidates[evidence['role']].append(source)
        else:raise ValueError('Invalid engine-selection role')
    recalculated=selection_data(baselines,candidates,root=root)
    if record!=recalculated:raise ValueError('Engine selection no longer matches the saved source evidence')
    return record


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--baseline',type=Path,action='append',default=[])
    parser.add_argument('--candidate',action='append',default=[],help='ENGINE=RUN')
    parser.add_argument('--output',type=Path)
    parser.add_argument('--verify',type=Path)
    args=parser.parse_args()
    if args.verify:record=verify_selection(args.verify)
    else:
        if not args.output:parser.error('--output is required for selection')
        candidates={}
        for item in args.candidate:
            engine,sep,path=item.partition('=')
            if not sep or engine not in candidates:parser.error('Candidate must be rules=RUN or clef-flash=RUN')
            candidates[engine].append(Path(path))
        record=select(args.baseline,candidates,args.output)
    print(json.dumps({'selectedEngine':record['selectedEngine'],'selectionId':record['selectionId'],'basis':record['basis']}))


if __name__=='__main__':main()
