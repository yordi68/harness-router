import assert from 'node:assert/strict';
import { test } from "./_collect.mjs";
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadTransportPolicy } from '../eval/guarded-pi.mjs';
import { createTransportGuard, validateTransportPolicy } from '../eval/transport-guard.mjs';
import { SharedBudget } from '../src/routing/shared-budget.ts';
import { resumeRoutingQuota } from '../src/routing/evaluation-transport.ts';
import { spawnSync } from 'node:child_process';

const profile = loadTransportPolicy('');
const googleOpenAI = loadTransportPolicy('google-openai');
const account = '0'.repeat(32);
const glmUrl = `https://api.cloudflare.com/client/v4/accounts/${account}/ai/v1/chat/completions`;
const googleUrl = 'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.1-flash-lite:streamGenerateContent?alt=sse';
const glmBody = JSON.stringify({model:'@cf/zai-org/glm-4.7-flash', messages:[{role:'user',content:'fixture'}],max_tokens:131072});
const googleBody = JSON.stringify({contents:[{role:'user',parts:[{text:'fixture'}]}],generationConfig:{maxOutputTokens:65536}});
const post = body => ({method:'POST',body});
const sse = rows => new Response(rows.map(row=>'data: '+JSON.stringify(row)+'\n\n').join('')+'data: [DONE]\n\n',{headers:{'content-type':'text/event-stream'}});
const glmSuccess = () => sse([{choices:[{finish_reason:'stop'}],usage:{prompt_tokens:100,completion_tokens:20}}]);
const googleSuccess = () => sse([{candidates:[{finishReason:'STOP',content:{parts:[{text:'fixture'}]}}],usageMetadata:{promptTokenCount:100,candidatesTokenCount:20,thoughtsTokenCount:10}}]);
function fixture(t, condition='B', fetchImpl=async()=>glmSuccess(), policy=profile, purpose='development') {
  const directory=mkdtempSync(join(tmpdir(),'router-eval-http-'));
  t.after(()=>rmSync(directory,{recursive:true,force:true}));
  const options={directory,taskId:'fixture',condition,policy,purpose,fetchImpl,auditPath:join(directory,'audit.jsonl'),accountId:()=>account};
  return {guard:createTransportGuard(options),options,
    events:()=>readFileSync(options.auditPath,'utf8').trim().split('\n').map(JSON.parse)};
}

const openai = 'https://api.openai.com/v1/responses';
const openaiNext = [{provider:'openai', id:'gpt-5.4-mini'}];
const openaiBody = {model:'gpt-5.4-mini',input:[{role:'user',content:'offline'}],stream:true,
  tools:[{type:'function',name:'read',parameters:{type:'object'}}]};
const postJSON = body => ({method:'POST',body:JSON.stringify(body),headers:body.model===openaiBody.model?{authorization:'Bearer sk-synthetic'}:{}});
const openaiUsage = {input_tokens:300,output_tokens:20,total_tokens:320,input_tokens_details:{cached_tokens:100},output_tokens_details:{reasoning_tokens:12}};
const openaiResult = {object:'response',status:'completed',usage:openaiUsage};
const responsesCompleted = {type:'response.completed',response:openaiResult};
const responsesSse = (...rows) => new Response(rows.map(row=>'data: '+JSON.stringify(row)+'\n\n').join(''),{headers:{'content-type':'text/event-stream'}});
const openaiAllowance = (400000*0.75+16384*4.5)/1e6;
const openaiEstimate = (200*0.75+100*0.075+20*4.5)/1e6;

const googleOpenAIFixture = (t, condition='A', fetchImpl=async()=>responsesSse(responsesCompleted), policy=googleOpenAI) =>
  fixture(t,condition,fetchImpl,policy);

test('OpenAI-only follow-up admits both models at distinct rates and excludes Gemini', async t => {
  const policy = loadTransportPolicy('openai-mini');
  const {guard, events} = fixture(t, 'Best', async request => {
    assert.equal((await request.json()).max_output_tokens, 16384);
    return responsesSse(responsesCompleted);
  }, policy, 'heldout-followup');
  const economy = postJSON({...openaiBody, model:'gpt-4o-mini'});
  economy.headers.authorization = 'Bearer sk-synthetic';
  await (await guard.fetch(openai, economy)).text();
  await (await guard.fetch(openai, postJSON(openaiBody))).text();
  await assert.rejects(guard.fetch(googleUrl, post(googleBody)), {code:'provider_or_model_not_allowed'});
  const admissions = events().filter(event => event.kind === 'http_admitted');
  assert.deepEqual(admissions.map(event => [event.model, event.reservedUsd]),
    [['openai-mini', (128000 * 0.15 + 16384 * 0.6) / 1e6], ['openai', openaiAllowance]]);
  assert.equal(guard.snapshot().usedUsd, (200 * 0.15 + 100 * 0.075 + 20 * 0.6) / 1e6 + openaiEstimate);
});

test('evaluation gate preserves request and response bytes, settles only explicit usage', async t => {
  const response=glmSuccess();const expected=await response.clone().text();
  const {guard}=fixture(t,'B',async(request, options)=>{
    assert.equal(await request.text(),glmBody);
    assert.equal(options.redirect,'error');
    return response;
  });
  assert.equal(await (await guard.fetch(glmUrl,post(glmBody))).text(),expected);
  const state=guard.snapshot();
  assert.equal(state.requests,1);assert.equal(state.retainedUsd,0);
  assert.equal(state.usedUsd,(100*0.0605+20*0.4)/1e6);
});

test('HTTP counts survive settlement and a new guard instance', async t => {
  let calls=0;
  const {guard,options}=fixture(t,'B',async()=>{calls++;return glmSuccess();},{...profile,maxHttpRequests:1});
  await (await guard.fetch(glmUrl,post(glmBody))).text();
  const restarted=createTransportGuard(options);
  await assert.rejects(restarted.fetch(glmUrl,post(glmBody)),{code:'http_request_limit'});
  assert.equal(calls,1);assert.equal(restarted.snapshot().requests,1);
});

test('budget denials block a restarted Gemini call and an oversized OpenAI call before dispatch', async t => {
  let calls=0;
  const {guard,options}=fixture(t,'A',async()=>{calls++;return new Response('synthetic failure',{status:503});});
  await (await guard.fetch(googleUrl,post(googleBody))).text();
  assert.equal(guard.snapshot().usedUsd,0.360448);
  const restarted=createTransportGuard(options);
  await assert.rejects(restarted.fetch(googleUrl,post(googleBody)),{code:'task_budget_limit'});
  assert.equal(calls,1);

  let dispatched = 0;
  const {guard: cappedGuard} = googleOpenAIFixture(t, 'A', async () => {
    dispatched += 1;
    return responsesSse(responsesCompleted);
  }, {...googleOpenAI, estimatedTaskLimitUsd: 0.37});
  await assert.rejects(cappedGuard.fetch(openai, postJSON(openaiBody)), {code:'task_budget_limit'});
  assert.equal(dispatched, 0);
});

test('concurrent Google calls cannot spend from the same remaining allowance', async t => {
  let calls=0;
  const {guard}=fixture(t,'A',async()=>{calls++;return googleSuccess();});
  const results=await Promise.allSettled([guard.fetch(googleUrl,post(googleBody)),guard.fetch(googleUrl,post(googleBody))]);
  assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
  assert.equal(calls,1);
  await results.find(r=>r.status==='fulfilled').value.text();
  assert.equal(guard.snapshot().retainedUsd,0);
  assert.equal(guard.snapshot().usedUsd,(100*0.25+30*1.5)/1e6);
});

test('each SDK-level retry is a distinct charged HTTP admission', async t => {
  let calls=0;
  const {guard}=fixture(t,'B',async()=>++calls===1?new Response('synthetic',{status:500}):glmSuccess());
  await (await guard.fetch(glmUrl,post(glmBody))).text();
  await (await guard.fetch(glmUrl,post(glmBody))).text();
  assert.equal(guard.snapshot().requests,2);
  assert.equal(guard.snapshot().retainedUsd,(131072*0.0605+131072*0.4)/1e6);
});

test('quota pauses persist across guard instances and do not retry automatically', async t => {
  let calls=0;
  const {guard,options}=fixture(t,'B',async()=>{calls++;return new Response('synthetic',{status:429});});
  await guard.fetch(glmUrl,post(glmBody));
  const restarted=createTransportGuard(options);
  await assert.rejects(restarted.fetch(glmUrl,post(glmBody)),{code:'task_paused'});
  assert.equal(calls,1);assert.equal(restarted.snapshot().pause.reason,'quota_or_rate_limit');
});

test('partial, malformed and aborted responses retain their reserved capacity', async t => {
  for(const response of [
    sse([{usage:{prompt_tokens:100,completion_tokens:20}}]),
    sse([{choices:[{finish_reason:'stop'}],usage:{prompt_tokens:100,completion_tokens:-1}}]),
  ]) {
    const {guard}=fixture(t,'B',async()=>response);
    await (await guard.fetch(glmUrl,post(glmBody))).text();
    assert.ok(guard.snapshot().retainedUsd>0);
  }
  const malformed = bad => responsesSse({...responsesCompleted,response:{...openaiResult,usage:{...openaiUsage,...bad}}});
  for(const wire of [responsesSse({type:'response.incomplete',response:openaiResult}),responsesSse({type:'response.created'}),
      responsesSse({...responsesCompleted,response:{status:'completed'}}),malformed({total_tokens:999}),
      malformed({input_tokens_details:{cached_tokens:301}}),malformed({output_tokens:-1}),
      malformed({output_tokens:129,total_tokens:429}),responsesSse(responsesCompleted,responsesCompleted)]) {
    const {guard}=googleOpenAIFixture(t,'A',async()=>wire,{...googleOpenAI,estimatedTaskLimitUsd:0.5});
    await (await guard.fetch(openai,postJSON({...openaiBody,max_output_tokens:128}))).text();
    assert.equal(guard.snapshot().retainedUsd,(400000*0.75+128*4.5)/1e6);
    await assert.rejects(guard.fetch(openai,postJSON(openaiBody)),{code:'task_budget_limit'});
  }
  const {guard}=googleOpenAIFixture(t);
  const aborter=new AbortController();
  const response=await guard.fetch(openai,{...postJSON(openaiBody),signal:aborter.signal});
  aborter.abort(); await response.body.cancel();
  assert.equal(guard.snapshot().retainedUsd,openaiAllowance);
});

test('both profiles deny invalid endpoints, features, models and caps before dispatch', async t => {
  let calls=0;
  const {guard}=fixture(t,'B',async()=>{calls++;return glmSuccess();});
  await assert.rejects(guard.fetch(googleUrl,post(googleBody)),{code:'provider_or_model_not_allowed'});
  await assert.rejects(guard.fetch(glmUrl,post(JSON.stringify({...JSON.parse(glmBody),max_tokens:131073}))),{code:'output_capacity_not_allowed'});
  await assert.rejects(guard.fetch(glmUrl,post(JSON.stringify({...JSON.parse(glmBody),image_url:'fixture'}))),{code:'nontext_prices_unknown'});
  await assert.rejects(guard.fetch(glmUrl,{...post(glmBody),signal:AbortSignal.abort()}),{code:'request_aborted'});
  assert.equal(calls,0);assert.equal(guard.snapshot().requests,0);

  const {guard: responsesGuard}=googleOpenAIFixture(t, 'A', () => {
    throw new Error('unexpected OpenAI dispatch');
  });
  for (const url of [openai+'/other',openai+'?model=other',openai.replace('api.openai.com','example.com')]) {
    await assert.rejects(responsesGuard.fetch(url,postJSON(openaiBody)),{code:'provider_or_model_not_allowed'});
  }
  for (const edit of [{model:'gpt-other'},{max_output_tokens:0},{max_output_tokens:'16384'},
      {service_tier:'priority'},{tools:[{type:'web_search'}]},{input:[{type:'input_file',file_id:'synthetic'}]}]) {
    await assert.rejects(responsesGuard.fetch(openai,postJSON({...openaiBody,...edit})),/denied request/);
  }
  assert.equal(responsesGuard.snapshot().requests,0);
});

test('guard profile rejects changed prices, models and permissive limits', () => {
  assert.throws(()=>validateTransportPolicy({...profile,maxHttpRequests:201}));
  assert.throws(()=>validateTransportPolicy({...profile,estimatedTaskLimitUsd:1}));
  assert.throws(()=>validateTransportPolicy({...profile,models:{...profile.models,google:{...profile.models.google,inputUsdPerMillion:0}}}));
  assert.equal(loadTransportPolicy('').version,'1.0.0');
  assert.deepEqual(loadTransportPolicy('cloudflare-google'),loadTransportPolicy(''));
  assert.throws(()=>loadTransportPolicy('openai'));
  for (const changes of [{maxOutputTokens:128000},{cachedInputUsdPerMillion:0},{contextWindow:1}]) {
    assert.throws(()=>validateTransportPolicy({...googleOpenAI,models:{...googleOpenAI.models,openai:{...googleOpenAI.models.openai,...changes}}}));
  }
  assert.throws(()=>validateTransportPolicy({...googleOpenAI,profile:undefined}));
  assert.throws(()=>validateTransportPolicy({...googleOpenAI,models:{...googleOpenAI.models,glm:{}}}));
  assert.throws(() => validateTransportPolicy({...googleOpenAI, estimatedTaskLimitUsd: 1.00001}));
});

test('SDK terminal cancellation settles once; user cancellation cannot settle from an in-flight pull', async t => {
  const {guard}=fixture(t,'B',async()=>glmSuccess());
  const response=await guard.fetch(glmUrl,post(glmBody));
  const reader=response.body.getReader();
  await reader.read();
  await reader.cancel();
  assert.equal(guard.snapshot().retainedUsd,0);
  const aborter = new AbortController();
  const pending = fixture(t,'B',async()=>sse([{choices:[{finish_reason:'stop'}],usage:{prompt_tokens:100,completion_tokens:20}}])).guard;
  const aborted = await pending.fetch(glmUrl,{...post(glmBody),signal:aborter.signal});
  aborter.abort();
  await aborted.body.cancel();
  assert.ok(pending.snapshot().retainedUsd>0);
});

test('wire timing includes error bodies and cache-counter omissions remain explicit', async t => {
  const {guard,events}=fixture(t,'B',async()=>glmSuccess());
  await (await guard.fetch(glmUrl,post(glmBody))).text();
  const rows=events();
  assert.equal(rows.filter(row=>row.kind==='http_end').length,1);
  assert.equal(rows.find(row=>row.kind==='http_usage').usage.cacheReported,false);
  const error=fixture(t,'B',async()=>new Response('synthetic error',{status:503}));
  await (await error.guard.fetch(glmUrl,post(glmBody))).text();
  const errors=error.events();
  assert.equal(errors.find(row=>row.kind==='http_end').reason,'error_response');
  assert.equal(errors.filter(row=>row.kind==='http_usage').length,0);
  assert.ok(error.guard.snapshot().retainedUsd>0);
});

test('reported cached usage is exported even when unknown cache prices retain the allowance', async t => {
  const response=sse([{choices:[{finish_reason:'stop'}],usage:{prompt_tokens:100,completion_tokens:20,prompt_tokens_details:{cached_tokens:10}}}]);
  const {guard,events}=fixture(t,'B',async()=>response);
  await (await guard.fetch(glmUrl,post(glmBody))).text();
  const rows=events();
  assert.deepEqual(rows.find(row=>row.kind==='http_usage').usage,{input:100,output:20,cache:10,cacheReported:true});
  assert.equal(rows.filter(row=>row.kind==='http_settled').length,0);
  assert.ok(guard.snapshot().retainedUsd>0);
});

const glmNext = [{provider:'cloudflare-workers-ai',id:'@cf/zai-org/glm-4.7-flash'}];
const googleNext = [{provider:'google',id:'gemini-3.1-flash-lite'}];
const clefNext = {provider:'cloudflare-workers-ai',id:'@cf/cloudflare/clef-flash'};

test('explicit quota resume preserves all allowances and counts and sends no probe', async t => {
  let calls=0;
  const {guard,options}=fixture(t,'B',async()=>++calls===1?new Response('quota',{status:429}):glmSuccess());
  await (await guard.fetch(glmUrl,post(glmBody))).text();
  const before=guard.snapshot();
  const restarted=createTransportGuard(options);
  restarted.resumeQuota({pauseId:before.pause.id,availabilityAsserted:true,nextCalls:glmNext});
  const resumed=restarted.snapshot();
  assert.equal(resumed.pause,null);assert.equal(calls,1);
  assert.equal(resumed.usedUsd,before.usedUsd);assert.equal(resumed.retainedUsd,before.retainedUsd);
  assert.equal(resumed.requests,before.requests);assert.deepEqual(resumed.entries,before.entries);
  await (await restarted.fetch(glmUrl,post(glmBody))).text();
  assert.equal(calls,2);assert.equal(restarted.snapshot().requests,2);
  assert.equal(restarted.snapshot().retainedUsd,before.retainedUsd);
  const rows=readFileSync(options.auditPath,'utf8').trim().split('\n').map(JSON.parse);
  assert.equal(rows.filter(row=>row.kind==='http_quota_resumed').length,1);
});

test('quota recovery requires exact pause, assertion and condition-allowed coding call', async t => {
  const {guard}=fixture(t,'B',async()=>new Response('quota',{status:429}));
  await (await guard.fetch(glmUrl,post(glmBody))).text();
  const before=guard.snapshot();const valid={pauseId:before.pause.id,availabilityAsserted:true,nextCalls:glmNext};
  for(const [change,code] of [
    [{availabilityAsserted:false},'availability_assertion_required'],
    [{pauseId:'stale-pause'},'pause_changed'],
    [{nextCalls:googleNext},'invalid_resume_calls'],
    [{nextCalls:[]},'invalid_resume_calls'],
    [{nextCalls:[clefNext]},'invalid_resume_calls'],
    [{nextCalls:[...glmNext,...glmNext]},'invalid_resume_calls'],
  ]) assert.throws(()=>guard.resumeQuota({...valid,...change}),{code});
  assert.deepEqual(guard.snapshot(),before);
});

test('quota recovery cannot reset an exhausted request cap', async t => {
  const {guard}=fixture(t,'B',async()=>new Response('quota',{status:429}),{...profile,maxHttpRequests:1});
  await (await guard.fetch(glmUrl,post(glmBody))).text();
  const before=guard.snapshot();
  assert.throws(()=>guard.resumeQuota({pauseId:before.pause.id,availabilityAsserted:true,nextCalls:glmNext}),{code:'http_request_limit'});
  assert.deepEqual(guard.snapshot(),before);
});

test('quota recovery keeps failed Gemini and OpenAI allowances across restart', async t => {
  const cases = [
    {start:()=>fixture(t,'A',async()=>new Response('quota',{status:429})),
      url:googleUrl, init:post(googleBody), provider:'google', nextCalls:googleNext, wrongCalls:openaiNext},
    {start:()=>googleOpenAIFixture(t,'A',async()=>new Response('quota',{status:429}),{...googleOpenAI,estimatedTaskLimitUsd:0.5}),
      url:openai, init:postJSON(openaiBody), provider:'openai', nextCalls:openaiNext, wrongCalls:googleNext},
  ];
  for (const {start,url,init,provider,nextCalls,wrongCalls} of cases) {
    const {guard,options}=start();
    await (await guard.fetch(url,init)).text();
    const restarted=createTransportGuard(options);
    const before=restarted.snapshot();
    assert.equal(before.pause.provider,provider);
    await assert.rejects(restarted.fetch(url,init),{code:'task_paused'});
    const resume = calls=>restarted.resumeQuota({pauseId:before.pause.id,availabilityAsserted:true,nextCalls:calls});
    assert.throws(()=>resume(wrongCalls),{code:'invalid_resume_calls'});
    assert.throws(()=>resume(nextCalls),{code:'task_budget_limit'});
    assert.deepEqual(restarted.snapshot(),before);
  }
});

test('transport Retry-After survives restart and availability assertion cannot shorten it', async t => {
  let now=Date.now();t.mock.method(Date,'now',()=>now);
  const {guard,options}=fixture(t,'B',async()=>new Response('quota',{status:429,headers:{'retry-after':'3600'}}));
  await (await guard.fetch(glmUrl,post(glmBody))).text();
  const before=guard.snapshot();assert.equal(before.pause.nextCheckAtMs,now+3600000);
  const restarted=createTransportGuard(options);
  const resume={pauseId:before.pause.id,availabilityAsserted:true,nextCalls:glmNext};
  assert.throws(()=>restarted.resumeQuota(resume),{code:'retry_after_not_elapsed'});
  assert.deepEqual(restarted.snapshot(),before);
  now+=3600000;restarted.resumeQuota(resume);
  assert.equal(restarted.snapshot().pause,null);assert.equal(restarted.snapshot().requests,1);
});

test('Best quota recovery checks room for hosted decision plus coding request', async t => {
  const {guard}=fixture(t,'Best',async()=>new Response('quota',{status:429}),{...profile,maxHttpRequests:2});
  await (await guard.fetch(glmUrl,post(glmBody))).text();
  const before=guard.snapshot();
  assert.throws(()=>guard.resumeQuota({pauseId:before.pause.id,availabilityAsserted:true,nextCalls:[...glmNext,clefNext]}),{code:'http_request_limit'});
  assert.deepEqual(guard.snapshot(),before);
});

test('coordinated recovery leaves both pauses intact on HTTP denial', async t => {
  const {guard,options}=fixture(t,'Best',async()=>new Response('quota',{status:429}),{...profile,maxHttpRequests:1});
  await (await guard.fetch(glmUrl,post(glmBody))).text();
  const router=new SharedBudget(options.directory,options.taskId,0.5);
  const pause=router.pauseForQuota('cloudflare-workers-ai','glm',null);
  const before=guard.snapshot();
  assert.throws(()=>resumeRoutingQuota(router,pause.id,0.061,{kind:'coding',tier:'economy',effort:'off'},
    guard,before.pause.id,glmNext),{code:'http_request_limit'});
  assert.deepEqual(router.snapshot().pause,pause);
  assert.deepEqual(guard.snapshot(),before);
});

test('transport-only pause cannot resume below shared floor or bypass a new router pause', async t => {
  const {guard,options}=fixture(t,'Best',async()=>new Response('quota',{status:429}));
  await (await guard.fetch(glmUrl,post(glmBody))).text();
  const router=new SharedBudget(options.directory,options.taskId,0.5);
  router.raiseSensitiveFloor();
  const before=guard.snapshot();
  assert.throws(()=>resumeRoutingQuota(router,undefined,0.061,{kind:'coding',tier:'economy',effort:'off'},
    guard,before.pause.id,glmNext),{code:'shared_sensitive_floor'});
  const pause=router.pauseForQuota('cloudflare-workers-ai','glm',null);
  const floor={kind:'coding',tier:'higher',effort:'medium'};
  assert.throws(()=>resumeRoutingQuota(router,undefined,0.361,floor,guard,before.pause.id,googleNext),{code:'pause_changed'});
  assert.deepEqual(guard.snapshot(),before);
  resumeRoutingQuota(router,pause.id,0.361,floor,guard,before.pause.id,googleNext);
  assert.equal(router.snapshot().pause,null);
  assert.equal(router.snapshot().sensitive,true);
  assert.deepEqual(guard.snapshot(),{...before,pause:null});
});

test('fresh Node process recovers both persisted pauses without making a request', async t => {
  const {guard,options}=fixture(t,'Best',async()=>new Response('quota',{status:429}));
  const router=new SharedBudget(options.directory,options.taskId,0.5);
  router.reserve('prior',0.061,'first');
  await (await guard.fetch(glmUrl,post(glmBody))).text();
  router.pauseForQuota('cloudflare-workers-ai','glm',null);
  const before=[router.snapshot(),guard.snapshot()];
  const source=`
    import { createTransportGuard } from ${JSON.stringify(new URL('../eval/transport-guard.mjs',import.meta.url).href)};
    import { SharedBudget } from ${JSON.stringify(new URL('../src/routing/shared-budget.ts',import.meta.url).href)};
    import { resumeRoutingQuota } from ${JSON.stringify(new URL('../src/routing/evaluation-transport.ts',import.meta.url).href)};
    const options=JSON.parse(process.argv[1]);
    const guard=createTransportGuard({...options,fetchImpl:()=>{throw new Error('unexpected probe')}});
    const router=new SharedBudget(options.directory,options.taskId,0.5);
    resumeRoutingQuota(router,router.snapshot().pause.id,0.061,{kind:'coding',tier:'economy',effort:'off'},
      guard,guard.snapshot().pause.id,[{provider:'cloudflare-workers-ai',id:'@cf/zai-org/glm-4.7-flash'}]);
  `;
  const child=spawnSync(process.execPath,['--experimental-strip-types','--input-type=module','-e',source,JSON.stringify(options)],
    {encoding:'utf8',timeout:10000});
  assert.equal(child.status,0,child.stderr);
  assert.deepEqual([router.snapshot(),guard.snapshot()],before.map(state=>({...state,pause:null})));
  const audit=readFileSync(options.auditPath,'utf8').trim().split('\n').map(JSON.parse);
  assert.equal(audit.filter(row=>row.kind==='http_admitted').length,1);
  assert.equal(audit.filter(row=>row.kind==='http_quota_resumed').length,1);
});

test('A pins OpenAI, B pins Gemini and Best accepts both models and excludes Cloudflare', async t => {
  const googleResult = {candidates:[{finishReason:'STOP'}],usageMetadata:{promptTokenCount:100,candidatesTokenCount:20}};
  for(const condition of ['A','B','Best']) {
    const {guard}=googleOpenAIFixture(t,condition,async req=>req.url===googleUrl?responsesSse(googleResult):responsesSse(responsesCompleted));
    const blocked = {code:'provider_or_model_not_allowed'};
    await assert.rejects(guard.fetch(glmUrl,postJSON({model:'@cf/zai-org/glm-4.7-flash'})),blocked);
    if(condition==='A') await assert.rejects(guard.fetch(googleUrl,postJSON({contents:[]})),blocked);
    else await (await guard.fetch(googleUrl,postJSON({contents:[]}))).text();
    if(condition==='B') await assert.rejects(guard.fetch(openai,postJSON(openaiBody)),blocked);
    else await (await guard.fetch(openai,postJSON(openaiBody))).text();
    assert.equal(guard.snapshot().requests,condition==='Best'?2:1);
    assert.equal(guard.snapshot().retainedUsd,0);
  }
  const original=fixture(t,'Best');
  await assert.rejects(original.guard.fetch(openai,postJSON(openaiBody)),{code:'provider_or_model_not_allowed'});
});

test('OpenAI cap covers pinned A and direct Best calls, preserves smaller limits, input and tools', async t => {
  for (const [condition,supplied] of [['A',undefined],['A',128000],['Best',128000],['Best',256]]) {
    const payload = {...openaiBody,max_output_tokens:supplied};
    const target = Math.min(supplied ?? 16384,16384);
    const {guard,events}=googleOpenAIFixture(t,condition,async req=>{
      assert.deepEqual(await req.json(),{...openaiBody,max_output_tokens:target});
      assert.equal(req.headers.get('authorization'),'Bearer sk-synthetic');
      return responsesSse(responsesCompleted);
    });
    await (await guard.fetch(openai,{...postJSON(payload),headers:{authorization:'Bearer sk-synthetic'}})).text();
    const admission=events().find(e=>e.kind==='http_admitted');
    assert.equal(admission.reservedUsd,(400000*0.75+target*4.5)/1e6);
    assert.equal(admission.maxOutputTokens,target);
    assert.equal(admission.outputClamped,supplied!==target);
    assert.ok(!JSON.stringify(events()).includes('synthetic'));
  }
});

test('Responses settles cached input at its own rate, counts reasoning once and handles SDK cancellation', async t => {
  for(const wire of [responsesSse({type:'response.created'},responsesCompleted),Response.json(openaiResult)]) {
    const {guard,events}=googleOpenAIFixture(t,'A',async()=>wire);
    const response=await guard.fetch(openai,postJSON(openaiBody));
    if (wire.headers.get('content-type')==='text/event-stream') {
      const reader=response.body.getReader(); await reader.read(); await reader.cancel();
    } else await response.text();
    assert.equal(guard.snapshot().usedUsd,openaiEstimate);
    assert.equal(guard.snapshot().retainedUsd,0);
    assert.equal(events().filter(e=>e.kind==='http_settled').length,1);
    assert.deepEqual(events().find(e=>e.kind==='http_usage').usage,{input:300,output:20,cache:100,cacheReported:true});
  }
});

test('OpenAI requires a direct API key, rejecting OAuth and missing credentials before admission', async t => {
  const {guard}=googleOpenAIFixture(t);
  for (const headers of [{},{authorization:'Bearer synthetic-oauth-token'},{authorization:'Bearer sk-'}]) {
    await assert.rejects(guard.fetch(openai,{...postJSON(openaiBody),headers}),{code:'openai_api_key_required'});
  }
  assert.equal(guard.snapshot().requests,0);
});

test('Gemini cached input settles at the published rate with the wire output limit reserved', async t => {
  const response = {candidates:[{finishReason:'STOP'}],usageMetadata:{
    promptTokenCount:100,candidatesTokenCount:20,cachedContentTokenCount:30,
  }};
  const {guard,events} = googleOpenAIFixture(t,'B',async()=>responsesSse(response));
  await (await guard.fetch(googleUrl,postJSON({generationConfig:{maxOutputTokens:64}}))).text();
  const admitted = events().find(e=>e.kind==='http_admitted');
  assert.equal(admitted.reservedUsd,(1048576*0.25+64*1.5)/1e6);
  assert.equal(events().find(e=>e.kind==='http_settled').estimatedUsd,(70*0.25+30*0.025+20*1.5)/1e6);
});
