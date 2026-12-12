import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createTransportGuard, validateTransportPolicy } from '../eval/transport-guard.mjs';

const profile = JSON.parse(readFileSync(new URL('../eval/transport-policy.json', import.meta.url), 'utf8'));
const account = '0'.repeat(32);
const glmUrl = `https://api.cloudflare.com/client/v4/accounts/${account}/ai/v1/chat/completions`;
const googleUrl = 'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.1-flash-lite:streamGenerateContent?alt=sse';
const glmBody = JSON.stringify({model:'@cf/zai-org/glm-4.7-flash', messages:[{role:'user',content:'fixture'}],max_tokens:131072});
const googleBody = JSON.stringify({contents:[{role:'user',parts:[{text:'fixture'}]}],generationConfig:{maxOutputTokens:65536}});
const post = body => ({method:'POST',body});
const sse = rows => new Response(rows.map(row=>'data: '+JSON.stringify(row)+'\n\n').join('')+'data: [DONE]\n\n',{headers:{'content-type':'text/event-stream'}});
const glmSuccess = () => sse([{choices:[{finish_reason:'stop'}],usage:{prompt_tokens:100,completion_tokens:20}}]);
const googleSuccess = () => sse([{candidates:[{finishReason:'STOP',content:{parts:[{text:'fixture'}]}}],usageMetadata:{promptTokenCount:100,candidatesTokenCount:20,thoughtsTokenCount:10}}]);
function fixture(t, condition='B', fetchImpl=async()=>glmSuccess(), policy=profile) {
  const directory=mkdtempSync(join(tmpdir(),'router-eval-http-'));
  t.after(()=>rmSync(directory,{recursive:true,force:true}));
  const options={directory,taskId:'fixture',condition,policy,fetchImpl,auditPath:join(directory,'audit.jsonl'),accountId:()=>account};
  return {guard:createTransportGuard(options),options};
}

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

test('failed Google requests retain allowance and block another session before HTTP', async t => {
  let calls=0;
  const {guard,options}=fixture(t,'A',async()=>{calls++;return new Response('synthetic failure',{status:503});});
  await (await guard.fetch(googleUrl,post(googleBody))).text();
  assert.equal(guard.snapshot().usedUsd,0.360448);
  const restarted=createTransportGuard(options);
  await assert.rejects(restarted.fetch(googleUrl,post(googleBody)),{code:'task_budget_limit'});
  assert.equal(calls,1);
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

test('unknown cache prices, partial streams and invalid usage retain capacity', async t => {
  for(const response of [
    sse([{choices:[{finish_reason:'stop'}],usage:{prompt_tokens:100,completion_tokens:20,prompt_tokens_details:{cached_tokens:10}}}]),
    sse([{usage:{prompt_tokens:100,completion_tokens:20}}]),
    sse([{choices:[{finish_reason:'stop'}],usage:{prompt_tokens:100,completion_tokens:-1}}]),
  ]) {
    const {guard}=fixture(t,'B',async()=>response);
    await (await guard.fetch(glmUrl,post(glmBody))).text();
    assert.ok(guard.snapshot().retainedUsd>0);
  }
});

test('pinned models, text-only prices, capacity and aborts are checked before transport', async t => {
  let calls=0;
  const {guard}=fixture(t,'B',async()=>{calls++;return glmSuccess();});
  await assert.rejects(guard.fetch(googleUrl,post(googleBody)),{code:'provider_or_model_not_allowed'});
  await assert.rejects(guard.fetch(glmUrl,post(JSON.stringify({...JSON.parse(glmBody),max_tokens:131073}))),{code:'output_capacity_not_allowed'});
  await assert.rejects(guard.fetch(glmUrl,post(JSON.stringify({...JSON.parse(glmBody),image_url:'fixture'}))),{code:'nontext_prices_unknown'});
  await assert.rejects(guard.fetch(glmUrl,{...post(glmBody),signal:AbortSignal.abort()}),{code:'request_aborted'});
  assert.equal(calls,0);assert.equal(guard.snapshot().requests,0);
});

test('guard profile rejects changed prices, models and permissive limits', () => {
  assert.throws(()=>validateTransportPolicy({...profile,maxHttpRequests:201}));
  assert.throws(()=>validateTransportPolicy({...profile,estimatedTaskLimitUsd:1}));
  assert.throws(()=>validateTransportPolicy({...profile,models:{...profile.models,google:{...profile.models.google,inputUsdPerMillion:0}}}));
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
  const {guard,options}=fixture(t,'B',async()=>glmSuccess());
  await (await guard.fetch(glmUrl,post(glmBody))).text();
  const rows=readFileSync(options.auditPath,'utf8').trim().split('\n').map(JSON.parse);
  assert.equal(rows.filter(row=>row.kind==='http_end').length,1);
  assert.equal(rows.find(row=>row.kind==='http_usage').usage.cacheReported,false);
  const error=fixture(t,'B',async()=>new Response('synthetic error',{status:503}));
  await (await error.guard.fetch(glmUrl,post(glmBody))).text();
  const errors=readFileSync(error.options.auditPath,'utf8').trim().split('\n').map(JSON.parse);
  assert.equal(errors.find(row=>row.kind==='http_end').reason,'error_response');
  assert.equal(errors.filter(row=>row.kind==='http_usage').length,0);
  assert.ok(error.guard.snapshot().retainedUsd>0);
});

test('reported cached usage is exported even when unknown cache prices retain the allowance', async t => {
  const response=sse([{choices:[{finish_reason:'stop'}],usage:{prompt_tokens:100,completion_tokens:20,prompt_tokens_details:{cached_tokens:10}}}]);
  const {guard,options}=fixture(t,'B',async()=>response);
  await (await guard.fetch(glmUrl,post(glmBody))).text();
  const rows=readFileSync(options.auditPath,'utf8').trim().split('\n').map(JSON.parse);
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

test('quota recovery cannot forgive an unsuccessful Google allowance', async t => {
  const {guard}=fixture(t,'A',async()=>new Response('quota',{status:429}));
  await (await guard.fetch(googleUrl,post(googleBody))).text();
  const before=guard.snapshot();
  assert.throws(()=>guard.resumeQuota({pauseId:before.pause.id,availabilityAsserted:true,nextCalls:googleNext}),{code:'task_budget_limit'});
  assert.deepEqual(guard.snapshot(),before);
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

import { SharedBudget } from '../src/routing/shared-budget.ts';
import { resumeRoutingQuota } from '../src/routing/evaluation-transport.ts';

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

import { spawnSync } from 'node:child_process';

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
