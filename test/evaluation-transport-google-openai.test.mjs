import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtempSync, readFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {loadTransportPolicy} from '../eval/guarded-pi.mjs';
import {createTransportGuard, validateTransportPolicy} from '../eval/transport-guard.mjs';

const profile = loadTransportPolicy('google-openai');
const openai = 'https://api.openai.com/v1/responses';
const google = 'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.1-flash-lite:streamGenerateContent?alt=sse';
const cloudflare = 'https://api.cloudflare.com/client/v4/accounts/'+'0'.repeat(32)+'/ai/v1/chat/completions';
const openaiNext = [{provider:'openai', id:'gpt-5.4-mini'}];
const request = {model:'gpt-5.4-mini',input:[{role:'user',content:'offline'}],stream:true,
  tools:[{type:'function',name:'read',parameters:{type:'object'}}]};
const post = body => ({method:'POST',body:JSON.stringify(body),headers:body.model===request.model?{authorization:'Bearer sk-synthetic'}:{}});
const usage = {input_tokens:300,output_tokens:20,total_tokens:320,input_tokens_details:{cached_tokens:100},output_tokens_details:{reasoning_tokens:12}};
const result = {object:'response',status:'completed',usage};
const completed = {type:'response.completed',response:result};
const sse = (...rows) => new Response(rows.map(row=>'data: '+JSON.stringify(row)+'\n\n').join(''),{headers:{'content-type':'text/event-stream'}});
const allowance = (400000*0.75+16384*4.5)/1e6;
const expected = (200*0.75+100*0.075+20*4.5)/1e6;
function fixture(t, condition='A', fetchImpl=async()=>sse(completed), policy=profile) {
  const directory=mkdtempSync(join(tmpdir(),'router-google-openai-'));
  t.after(()=>rmSync(directory,{recursive:true,force:true}));
  const options={directory,taskId:'fixture',condition,policy,fetchImpl,auditPath:join(directory,'audit.jsonl')};
  return {guard:createTransportGuard(options),options,
    events:()=>readFileSync(options.auditPath,'utf8').trim().split('\n').map(JSON.parse)};
}

test('provider profile requires exact opt-in, pinned price, capacity and model membership', () => {
  assert.equal(loadTransportPolicy('').version,'1.0.0');
  assert.deepEqual(loadTransportPolicy('cloudflare-google'),loadTransportPolicy(''));
  assert.throws(()=>loadTransportPolicy('openai'));
  for (const changes of [{maxOutputTokens:128000},{cachedInputUsdPerMillion:0},{contextWindow:1}]) {
    assert.throws(()=>validateTransportPolicy({...profile,models:{...profile.models,openai:{...profile.models.openai,...changes}}}));
  }
  assert.throws(()=>validateTransportPolicy({...profile,profile:undefined}));
  assert.throws(()=>validateTransportPolicy({...profile,models:{...profile.models,glm:{}}}));
});

test('A pins OpenAI, B pins Gemini and Best can continue on OpenAI without Cloudflare', async t => {
  const googleResult = {candidates:[{finishReason:'STOP'}],usageMetadata:{promptTokenCount:100,candidatesTokenCount:20}};
  for(const condition of ['A','B','Best']) {
    const {guard}=fixture(t,condition,async req=>req.url===google?sse(googleResult):sse(completed));
    const blocked = {code:'provider_or_model_not_allowed'};
    await assert.rejects(guard.fetch(cloudflare,post({model:'@cf/zai-org/glm-4.7-flash'})),blocked);
    if(condition==='A') await assert.rejects(guard.fetch(google,post({contents:[]})),blocked);
    else await (await guard.fetch(google,post({contents:[]}))).text();
    if(condition==='B') await assert.rejects(guard.fetch(openai,post(request)),blocked);
    else await (await guard.fetch(openai,post(request))).text();
    assert.equal(guard.snapshot().requests,condition==='Best'?2:1);
    assert.equal(guard.snapshot().retainedUsd,0);
  }
  const original=fixture(t,'Best',undefined,loadTransportPolicy(''));
  await assert.rejects(original.guard.fetch(openai,post(request)),{code:'provider_or_model_not_allowed'});
});

test('OpenAI cap covers pinned A and direct Best calls, preserves smaller limits, input and tools', async t => {
  for (const [condition,supplied] of [['A',undefined],['A',128000],['Best',128000],['Best',256]]) {
    const payload = {...request,max_output_tokens:supplied};
    const target = Math.min(supplied ?? 16384,16384);
    const {guard,events}=fixture(t,condition,async req=>{
      assert.deepEqual(await req.json(),{...request,max_output_tokens:target});
      assert.equal(req.headers.get('authorization'),'Bearer sk-synthetic');
      return sse(completed);
    });
    await (await guard.fetch(openai,{...post(payload),headers:{authorization:'Bearer sk-synthetic'}})).text();
    const admission=events().find(e=>e.kind==='http_admitted');
    assert.equal(admission.reservedUsd,(400000*0.75+target*4.5)/1e6);
    assert.equal(admission.maxOutputTokens,target);
    assert.equal(admission.outputClamped,supplied!==target);
    assert.ok(!JSON.stringify(events()).includes('synthetic'));
  }
});

test('Responses settles cached input at its own rate, counts reasoning once and handles SDK cancellation', async t => {
  for(const wire of [sse({type:'response.created'},completed),Response.json(result)]) {
    const {guard,events}=fixture(t,'A',async()=>wire);
    const response=await guard.fetch(openai,post(request));
    if (wire.headers.get('content-type')==='text/event-stream') {
      const reader=response.body.getReader(); await reader.read(); await reader.cancel();
    } else await response.text();
    assert.equal(guard.snapshot().usedUsd,expected);
    assert.equal(guard.snapshot().retainedUsd,0);
    assert.equal(events().filter(e=>e.kind==='http_settled').length,1);
    assert.deepEqual(events().find(e=>e.kind==='http_usage').usage,{input:300,output:20,cache:100,cacheReported:true});
  }
});

test('missing, malformed, incomplete or aborted OpenAI usage retains the reservation', async t => {
  const malformed = bad => sse({...completed,response:{...result,usage:{...usage,...bad}}});
  for(const wire of [sse({type:'response.incomplete',response:result}),sse({type:'response.created'}),
      sse({...completed,response:{status:'completed'}}),malformed({total_tokens:999}),
      malformed({input_tokens_details:{cached_tokens:301}}),malformed({output_tokens:-1}),
      malformed({output_tokens:129,total_tokens:429}),sse(completed,completed)]) {
    const {guard}=fixture(t,'A',async()=>wire,{...profile,estimatedTaskLimitUsd:0.5});
    await (await guard.fetch(openai,post({...request,max_output_tokens:128}))).text();
    assert.equal(guard.snapshot().retainedUsd,(400000*0.75+128*4.5)/1e6);
    await assert.rejects(guard.fetch(openai,post(request)),{code:'task_budget_limit'});
  }
  const {guard}=fixture(t);
  const aborter=new AbortController();
  const response=await guard.fetch(openai,{...post(request),signal:aborter.signal});
  aborter.abort(); await response.body.cancel();
  assert.equal(guard.snapshot().retainedUsd,allowance);
});

test('OpenAI guard denies alternate endpoints, premium pricing, invalid caps and multimedia before admission', async t => {
  const {guard}=fixture(t);
  for (const url of [openai+'/other',openai+'?model=other',openai.replace('api.openai.com','example.com')]) {
    await assert.rejects(guard.fetch(url,post(request)),{code:'provider_or_model_not_allowed'});
  }
  for (const edit of [{model:'gpt-other'},{max_output_tokens:0},{max_output_tokens:'16384'},
      {service_tier:'priority'},{tools:[{type:'web_search'}]},{input:[{type:'input_file',file_id:'synthetic'}]}]) {
    await assert.rejects(guard.fetch(openai,post({...request,...edit})),/denied request/);
  }
  assert.equal(guard.snapshot().requests,0);
});

test('OpenAI quota pause survives restart, rejects wrong provider and cannot forgive a retained request', async t => {
  const {guard,options}=fixture(t,'A',async()=>new Response('quota',{status:429}),{...profile,estimatedTaskLimitUsd:0.5});
  await (await guard.fetch(openai,post(request))).text();
  const restarted=createTransportGuard(options);
  const before=restarted.snapshot();
  assert.equal(before.pause.provider,'openai');
  await assert.rejects(restarted.fetch(openai,post(request)),{code:'task_paused'});
  const resume = nextCalls=>restarted.resumeQuota({pauseId:before.pause.id,availabilityAsserted:true,nextCalls});
  assert.throws(()=>resume([{provider:'google',id:'gemini-3.1-flash-lite'}]),{code:'invalid_resume_calls'});
  assert.throws(()=>resume(openaiNext),{code:'task_budget_limit'});
  assert.deepEqual(restarted.snapshot(),before);
});

test('OpenAI requires a direct API key, rejecting OAuth and missing credentials before admission', async t => {
  const {guard}=fixture(t);
  for (const headers of [{},{authorization:'Bearer synthetic-oauth-token'},{authorization:'Bearer sk-'}]) {
    await assert.rejects(guard.fetch(openai,{...post(request),headers}),{code:'openai_api_key_required'});
  }
  assert.equal(guard.snapshot().requests,0);
});

test('a reduced task ceiling denies a full-capacity call before dispatch', async t => {
  let dispatched = 0;
  const {guard} = fixture(t, 'A', async () => {
    dispatched += 1;
    return sse(completed);
  }, {...profile, estimatedTaskLimitUsd: 0.37});
  await assert.rejects(guard.fetch(openai, post(request)), {code:'task_budget_limit'});
  assert.equal(dispatched, 0);
  assert.throws(() => validateTransportPolicy({...profile, estimatedTaskLimitUsd: 1.00001}));
});

test('Gemini cached input settles at the published rate with the wire output limit reserved', async t => {
  const response = {candidates:[{finishReason:'STOP'}],usageMetadata:{
    promptTokenCount:100,candidatesTokenCount:20,cachedContentTokenCount:30,
  }};
  const {guard,events} = fixture(t,'B',async()=>sse(response));
  await (await guard.fetch(google,post({generationConfig:{maxOutputTokens:64}}))).text();
  const admitted = events().find(e=>e.kind==='http_admitted');
  assert.equal(admitted.reservedUsd,(1048576*0.25+64*1.5)/1e6);
  assert.equal(events().find(e=>e.kind==='http_settled').estimatedUsd,(70*0.25+30*0.025+20*1.5)/1e6);
});
