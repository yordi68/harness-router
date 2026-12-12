"""Synthetic unit fixtures only; never use as benchmark or selection evidence."""
import hashlib
import json
from pathlib import Path
import uuid
from .collect_run import collect
from .provenance import canonical_digest

PROFILE=json.loads((Path(__file__).parent/'transport-policy.json').read_text())


def synthetic_run(root,condition='Best',task='development-fixture',engine='rules',passed=True,latencies=(10,),cache_reported=True,cached=0,purpose='development',native=True,settled=True,provenance=None,selection_id=None):
    root=Path(root)/uuid.uuid4().hex
    trial=root/'trial';trial.mkdir(parents=True)
    identity=task+'__synthetic-'+uuid.uuid4().hex[:6]
    model='cloudflare-workers-ai/@cf/zai-org/glm-4.7-flash' if condition=='B' else 'google/gemini-3.1-flash-lite'
    kwargs={'evaluation_purpose':purpose,**({'routing':True} if condition=='Best' else {})}
    if selection_id is not None:kwargs['selection_id']=selection_id
    kwargs['version']='1.8.0'
    if condition=='B':kwargs['reasoning_effort']='off'
    result={'task_name':'swe-rebench/'+task,'trial_name':identity,'task_checksum':hashlib.sha256(task.encode()).hexdigest(),
            'started_at':'2026-12-11T10:00:00Z','finished_at':'2026-12-11T10:00:02Z',
            'agent_execution':{'started_at':'2026-12-11T10:00:01Z','finished_at':'2026-12-11T10:00:02Z'},
            'config':{'agent':{'import_path':'eval.harbor_heldout:HeldoutPi','model_name':model,'kwargs':kwargs}},
            'reward_valid':True,'verifier_result':{'rewards':{'reward':1 if passed else 0}},'exception_info':None}
    (trial/'result.json').write_text(json.dumps(result))
    budget=trial/'agent/router-budget';budget.mkdir(parents=True)
    inputs=trial/'agent/router-inputs';inputs.mkdir()
    profile_bytes=(json.dumps(PROFILE)+'\n').encode()
    (inputs/'transport-policy.json').write_bytes(profile_bytes)
    source={key:'a'*64 for key in ['src/index.ts','config/policy.json','config/request-routing.json','config/models.json','config/decision-engine.json','eval/harbor_heldout.py','eval/guarded-pi.mjs']}
    source['eval/transport-policy.json']=hashlib.sha256(profile_bytes).hexdigest()
    runtime={'schemaVersion':1,'condition':condition,'purpose':purpose,'engine':engine,'sourceSha256':source,'comparableSha256':source,'runtimeFingerprint':canonical_digest(source)}
    if provenance is not None:runtime={**provenance,'condition':condition,'purpose':purpose,'engine':engine}
    runtime['selectionId']=selection_id
    (inputs/'runtime-manifest.json').write_text(json.dumps(runtime))
    events=[{'kind':'guard_ready','condition':condition,'purpose':purpose,'evidenceKind':'provider' if native else 'scripted-offline','selectionId':selection_id}]
    calls=[];messages=[];decisions=[];cursor=10000
    for index,latency in enumerate(latencies):
        key='google' if condition=='A' else 'glm'
        price=PROFILE['models'][key]
        usd=(100*price['inputUsdPerMillion']+20*price['outputUsdPerMillion'])/1e6
        id=identity+'-request-'+str(index)
        call={'id':id,'sessionId':'synthetic-session','reservedUsd':0.36 if key=='google' else 0.06,'request':True}
        events += [{'kind':'http_admitted','requestId':id,'model':key,'reservedUsd':call['reservedUsd'],'atMs':cursor},
                   {'kind':'http_usage','requestId':id,'model':key,'usage':{'input':100,'output':20,'cache':cached,'cacheReported':cache_reported}},
                   {'kind':'http_end','requestId':id,'model':key,'elapsedMs':latency}]
        if settled and not cached:
            call['settledUsd']=usd
            events.append({'kind':'http_settled','requestId':id,'estimatedUsd':usd})
        calls.append(call)
        message={'role':'assistant','provider':'google' if key=='google' else 'cloudflare-workers-ai',
                 'model':'gemini-3.1-flash-lite' if key=='google' else '@cf/zai-org/glm-4.7-flash',
                 'timestamp':cursor-1,'durationMs':latency+2,'content':[{'type':'text','text':'synthetic fixture'}]}
        messages.append({'type':'message','id':identity+'-assistant-'+str(index),'message':message})
        if condition=='Best':
            decision={'id':identity+'-decision-'+str(index),'blocked':False,'switched':False,'previousEffort':'off','chosenEffort':'off'}
            messages.append({'type':'custom','customType':'routed-harness-decision','data':decision})
            decisions.append({'taskId':'synthetic-session','decisionId':decision['id'],'decision':decision,'engineCalls':[{'selectedEngine':engine}]})
        cursor+=latency+10
    (budget/'http-events.jsonl').write_text(''.join(json.dumps(event)+'\n' for event in events))
    ledger={'version':1,'taskId':identity+':transport','limitUsd':0.5,'maxRequests':200,'calls':calls}
    (budget/(hashlib.sha256(ledger['taskId'].encode()).hexdigest()+'.json')).write_text(json.dumps(ledger))
    pi=trial/'agent/pi/sessions';pi.mkdir(parents=True)
    (pi/'fixture.jsonl').write_text(''.join(json.dumps(row)+'\n' for row in messages))
    if condition=='Best':
        export=budget/'evidence/task/route-final';export.mkdir(parents=True)
        (export/'receipt.json').write_text(json.dumps({'taskId':'synthetic-session','generatedAtMs':1}))
        (export/'decisions.jsonl').write_text(''.join(json.dumps(row)+'\n' for row in decisions))
    official=root/'official.md';official.write_text(task+': https://example.invalid/task\n')
    destination=root/'collected'
    collect(trial,destination,condition=condition,task_id=task,purpose=purpose,heldout=official)
    return destination
