"""Synthetic unit fixtures only; never use as benchmark or selection evidence."""
import hashlib
import json
from pathlib import Path
import uuid
from .collect_run import collect
from .provenance import canonical_digest

PROFILE=json.loads((Path(__file__).parent/'transport-policy.json').read_text())


def synthetic_run(root,condition='Best',task='development-fixture',engine='rules',passed=True,latencies=(10,),cache_reported=True,cached=0,purpose='development',native=True,settled=True,provenance=None,selection_id=None, model_pool=None):
    root=Path(root)/uuid.uuid4().hex
    trial=root/'trial';trial.mkdir(parents=True)
    identity=task+'__synthetic-'+uuid.uuid4().hex[:6]
    model='cloudflare-workers-ai/@cf/zai-org/glm-4.7-flash' if condition=='B' else 'google/gemini-3.1-flash-lite'
    kwargs={'evaluation_purpose':purpose,**({'routing':True} if condition=='Best' else {})}
    if selection_id is not None:kwargs['selection_id']=selection_id
    kwargs['version']='1.8.0'
    profile=PROFILE
    source_policy='eval/transport-policy.json'
    if model_pool=='google-openai':
        kwargs['model_pool']=model_pool
        model='openai/gpt-5.4-mini' if condition=='A' else 'google/gemini-3.1-flash-lite'
        source_policy='eval/transport-policy-google-openai.json'
        profile=json.loads((Path(__file__).parents[1]/source_policy).read_text())
    elif condition=='B':
        kwargs['reasoning_effort']='off'
    result={'task_name':'swe-rebench/'+task,'trial_name':identity,'task_checksum':hashlib.sha256(task.encode()).hexdigest(),
            'started_at':'2026-12-11T10:00:00Z','finished_at':'2026-12-11T10:00:02Z',
            'agent_execution':{'started_at':'2026-12-11T10:00:01Z','finished_at':'2026-12-11T10:00:02Z'},
            'config':{'agent':{'import_path':'eval.harbor_heldout:HeldoutPi','model_name':model,'kwargs':kwargs}},
            'reward_valid':True,'verifier_result':{'rewards':{'reward':1 if passed else 0}},'exception_info':None}
    (trial/'result.json').write_text(json.dumps(result))
    budget=trial/'agent/router-budget';budget.mkdir(parents=True)
    inputs=trial/'agent/router-inputs';inputs.mkdir()
    profile_bytes=(json.dumps(profile)+'\n').encode()
    (inputs/'transport-policy.json').write_bytes(profile_bytes)
    source={key:'a'*64 for key in ['src/index.ts','config/policy.json','config/request-routing.json','config/models.json','config/decision-engine.json','eval/harbor_heldout.py','eval/guarded-pi.mjs']}
    if model_pool:
        source['config/google-openai.json']='a'*64
    source[source_policy]=hashlib.sha256(profile_bytes).hexdigest()
    runtime={'schemaVersion':1,'condition':condition,'purpose':purpose,'engine':engine,'sourceSha256':source,'comparableSha256':source,'runtimeFingerprint':canonical_digest(source)}
    if provenance is not None:runtime={**provenance,'condition':condition,'purpose':purpose,'engine':engine}
    runtime['selectionId']=selection_id
    (inputs/'runtime-manifest.json').write_text(json.dumps(runtime))
    events=[{'kind':'guard_ready','condition':condition,'purpose':purpose,'evidenceKind':'provider' if native else 'scripted-offline','selectionId':selection_id}]
    if model_pool:
        events[0]['policyVersion']=profile['version']
    calls=[];messages=[];decisions=[];cursor=10000
    for index,latency in enumerate(latencies):
        key='google' if condition=='A' else 'glm'
        if model_pool:
            key='openai' if condition=='A' or (condition=='Best' and index>0) else 'google'
        price=profile['models'][key]
        usd=((100-cached)*price['inputUsdPerMillion']+cached*price.get('cachedInputUsdPerMillion',0)+20*price['outputUsdPerMillion'])/1e6
        id=identity+'-request-'+str(index)
        allowance=(price['contextWindow']*price['inputUsdPerMillion']+price['maxOutputTokens']*price['outputUsdPerMillion'])/1e6
        call={'id':id,'sessionId':'synthetic-session','reservedUsd':allowance,'request':True}
        admission={'kind':'http_admitted','requestId':id,'model':key,'reservedUsd':allowance,'atMs':cursor}
        usage={'input':100,'output':20,'cache':cached,'cacheReported':cache_reported}
        if key=='openai':
            admission.update(maxOutputTokens=16384,outputClamped=True)
        events += [admission,
                   {'kind':'http_usage','requestId':id,'model':key,'usage':usage},
                   {'kind':'http_end','requestId':id,'model':key,'elapsedMs':latency}]
        if settled and (not cached or 'cachedInputUsdPerMillion' in price):
            call['settledUsd']=usd
            events.append({'kind':'http_settled','requestId':id,'estimatedUsd':usd})
        calls.append(call)
        message={'role':'assistant','provider':'google' if key=='google' else 'cloudflare-workers-ai',
                 'model':'gemini-3.1-flash-lite' if key=='google' else '@cf/zai-org/glm-4.7-flash',
                 'timestamp':cursor-1,'durationMs':latency+2,'content':[{'type':'text','text':'synthetic fixture'}]}
        if key=='openai':
            message.update(provider='openai',model='gpt-5.4-mini')
        messages.append({'type':'message','id':identity+'-assistant-'+str(index),'message':message})
        if condition=='Best':
            decision={'id':identity+'-decision-'+str(index),'blocked':False,'switched':False,'previousEffort':'off','chosenEffort':'off'}
            if model_pool:
                decision.update(switched=index==1, previousEffort='minimal' if index<2 else 'medium',
                                chosenEffort='minimal' if not index else 'medium')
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
