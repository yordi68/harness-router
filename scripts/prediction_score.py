"""Verify the recovered interim Git blobs and score explicitly adjudicated events.

No network, Git mutation, provider request, scenario play or Harbor run occurs.
An open/incomplete evaluation window never produces a final Brier score.
"""
import argparse
import base64
from datetime import datetime,timezone
from decimal import Decimal
import hashlib
import json
from pathlib import Path
import re

ROOT=Path(__file__).resolve().parents[1]


def oid(kind,data):
    return hashlib.sha1(kind.encode()+b' '+str(len(data)).encode()+b'\0'+data).hexdigest()


def tree_entries(data):
    entries={};position=0
    while position<len(data):
        space=data.index(b' ',position);zero=data.index(b'\0',space)
        mode=data[position:space].decode();name=data[space+1:zero].decode()
        object_id=data[zero+1:zero+21].hex()
        if len(object_id)!=40 or name in entries or '/' in name or name in ('.','..'):
            raise ValueError('Invalid interim Git tree proof')
        entries[name]=(mode,object_id);position=zero+21
    return entries


def verify_recovery(metadata,*,root=ROOT):
    metadata=json.loads(Path(metadata).read_text()) if isinstance(metadata,(str,Path)) else metadata
    root=Path(root).resolve()
    commit=base64.b64decode(metadata['commitPayloadBase64'],validate=True)
    if oid('commit',commit)!=metadata['sourceCommit']:raise ValueError('Interim commit proof changed')
    if commit.splitlines()[0]!=('tree '+metadata['rootTreeOid']).encode():raise ValueError('Interim root tree differs from commit')
    committer=next(line for line in commit.splitlines() if line.startswith(b'committer '))
    timestamp=int(committer.rsplit(b' ',2)[1])
    instant=datetime.fromtimestamp(timestamp,timezone.utc)
    if instant!=datetime.fromisoformat(metadata['sourceCommitTime']).astimezone(timezone.utc) or instant>=datetime.fromisoformat(metadata['interimDeadlineUtc'].replace('Z','+00:00')):
        raise ValueError('Recovered source is not the recorded pre-deadline commit')
    trees={}
    for expected,encoded in metadata['treePayloadsBase64'].items():
        data=base64.b64decode(encoded,validate=True)
        if oid('tree',data)!=expected:raise ValueError('Interim tree proof changed')
        trees[expected]=tree_entries(data)
    for relative,entry in metadata['files'].items():
        path=Path(relative)
        if path.is_absolute() or '..' in path.parts or (str(path)!='PREDICTIONS.md' and path.parts[0]!='interim'):
            raise ValueError('Recovered artifact escapes the interim source scope')
        current=metadata['rootTreeOid']
        for index,part in enumerate(path.parts):
            mode,current=trees[current][part]
            if index<len(path.parts)-1 and mode.lstrip('0')!='40000':raise ValueError('Interim proof path is not a tree')
        if mode not in ('100644','100755') or current!=entry['gitBlobOid']:raise ValueError('Interim blob is not in the source commit')
        file=root/path
        if file.is_symlink() or not file.resolve().is_relative_to(root):raise ValueError('Recovered artifact must be a regular local file')
        data=file.read_bytes()
        if len(data)!=entry['bytes'] or oid('blob',data)!=current or hashlib.sha256(data).hexdigest()!=entry['sha256']:
            raise ValueError('Recovered interim artifact changed: '+relative)
    return metadata


def probabilities(path):
    rows=re.findall(r'^\|\s*`(s[123]-[a-z0-9-]+)`\s*\|[^\n]+\|\s*\*\*([0-9.]+)\*\*\s*\|\s*$',Path(path).read_text(),re.MULTILINE)
    values={identity:Decimal(value) for identity,value in rows}
    if len(rows)!=3 or len(values)!=3 or any(value<0 or value>1 for value in values.values()):
        raise ValueError('Expected the three original scenario probabilities')
    return values


def score(metadata,adjudication,*,root=ROOT):
    root=Path(root).resolve();recovered=verify_recovery(metadata,root=root)
    labels=json.loads(Path(adjudication).read_text()) if isinstance(adjudication,(str,Path)) else adjudication
    source_sha=recovered['files']['PREDICTIONS.md']['sha256']
    if labels.get('predictionSha256')!=source_sha:raise ValueError('Adjudication targets different predictions')
    predictions=probabilities(root/'PREDICTIONS.md')
    outcomes=labels.get('outcomes') or []
    by_id={item['scenarioId']:item for item in outcomes}
    if len(outcomes)!=len(by_id) or set(by_id)!=set(predictions):raise ValueError('Adjudicate every original scenario exactly once')
    pending=[];terms=[]
    for identity,probability in predictions.items():
        label=by_id[identity];occurred=label.get('occurred')
        if occurred is None:pending.append(identity);continue
        if type(occurred) is not bool or not label.get('rationale') or not label.get('evidence'):
            raise ValueError('A scored outcome needs a binary label, rationale and saved evidence')
        for evidence in label['evidence']:
            path=(root/evidence['path']).resolve()
            if not path.is_relative_to(root) or hashlib.sha256(path.read_bytes()).hexdigest()!=evidence['sha256']:
                raise ValueError('Prediction outcome evidence changed or escaped the repository')
        terms.append({'scenarioId':identity,'probability':float(probability),'occurred':occurred,
                      'squaredError':float((probability-Decimal(int(occurred)))**2)})
    closed=labels.get('windowClosed')
    if type(closed) is not bool:raise ValueError('Explicit evaluation window status required')
    complete=closed and not pending
    # The original probabilities remain unchanged. No label is inferred merely
    # because its scenario has not been observed yet or a related bug exists.
    value=sum((predictions[item['scenarioId']]-Decimal(int(item['occurred'])))**2 for item in terms)/Decimal(len(predictions)) if complete else None
    return {'schemaVersion':1,'sourceCommit':recovered['sourceCommit'],'predictionSha256':source_sha,
            'windowClosed':closed,'pendingScenarios':pending,'terms':terms,
            'brierScore':float(value) if value is not None else None,
            'status':'complete' if complete else 'pending','basis':'mean squared error over the three unchanged interim forecasts; explicit manual event adjudication'}


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--recovery',type=Path,default=ROOT/'verification/interim-recovery.json')
    parser.add_argument('--adjudication',type=Path,default=ROOT/'verification/prediction-outcomes.json')
    parser.add_argument('--verify-only',action='store_true')
    parser.add_argument('--output',type=Path)
    args=parser.parse_args()
    if args.verify_only:
        metadata=verify_recovery(args.recovery)
        result={'sourceCommit':metadata['sourceCommit'],'verifiedArtifacts':len(metadata['files']),'preDeadlineGitProofVerified':True,'officialSubmissionIndependentlyConfirmed':False}
    else:result=score(args.recovery,args.adjudication)
    text=json.dumps(result,indent=2)+'\n'
    if args.output:
        with args.output.open('x') as output:output.write(text)
    else:print(text,end='')


if __name__=='__main__':main()
