import assert from 'node:assert/strict';
import { test } from "./_collect.mjs";
import {readFileSync} from 'node:fs';
import {validatePolicy} from '../src/routing/policy.ts';
import {estimateCacheCall,CacheTracker,unknownCacheProfile} from '../src/routing/cache.ts';
import {evaluateSwitchPolicy,latencyObservation} from '../src/routing/switch-policy.ts';
import {selectPhysicalModel} from '../src/routing/model-selection.ts';
const policy=validatePolicy(JSON.parse(readFileSync(new URL('../config/policy.json',import.meta.url),'utf8')));
const high={provider:'synthetic',id:'high',contextWindow:100000,maxTokens:100,cost:{input:1,output:0}};
const low={...high,id:'low',cost:{input:0.2,output:0}};
const profile=m=>({...unknownCacheProfile(m),support:'supported',readUsdPerMillion:m.cost.input*0.05,writeUsdPerMillion:m.cost.input*1.25,lifetimeSeconds:300,effortChangesPreserveCache:true});
const evidence={state:'eligible',reason:'fixture',generation:1,lastReset:'fixture',elapsedMs:1000,matchingPrefix:true,prefixTokensEstimate:60000,reusableTokensEstimate:60000,tokenBasis:'serialized-transcript-utf8-bytes-divided-by-four; uncalibrated'};
const forecasts=(state='eligible')=>({stay:estimateCacheCall(high,{...evidence,state,reusableTokensEstimate:state==='eligible'?60000:0},profile(high),0),switch:estimateCacheCall(low,{...evidence,state:'cold',reusableTokensEstimate:0},profile(low),0)});
test('a warm 60k prefix makes a five-times-costlier next switch fail policy; cold context can pass',()=>{
 const warm=forecasts();assert.equal(warm.stay.nextCallEstimatedUsd,0.003);assert.equal(warm.switch.nextCallEstimatedUsd,0.015);
 assert.equal(evaluateSwitchPolicy(policy,false,warm).rule,'no_switch_next_call_more_expensive');
 const cold=forecasts('cold');assert.equal(cold.stay.nextCallEstimatedUsd,0.075);assert.equal(evaluateSwitchPolicy(policy,false,cold).allowed,true);
});
test('unknown cache prices, effort behavior and forecasts cannot justify discretionary switches',()=>{
 for(const prices of [undefined,{...forecasts(),stay:{...forecasts().stay,nextCallEstimatedUsd:null}}])assert.equal(evaluateSwitchPolicy(policy,false,prices).rule,'no_switch_unknown_cache_cost');
 assert.equal(evaluateSwitchPolicy(policy,true).rule,'mandatory_escalation_budgeted');
});
test('output forecast uses reported output and target capacity separately from the reservation',()=>{
 const m={...high,cost:{input:1,output:2}};const tracker=new CacheTracker();const messages=[{role:'user',content:'x'}];
 const first=tracker.capture(messages,m,'low',1);assert.equal(first.outputTokensEstimate,1024);
 tracker.observe(first,{input:10,output:17,cacheRead:0,cacheWrite:0},true);
 const next=tracker.capture(messages,m,'low',2);assert.equal(next.outputTokensEstimate,17);
 const price=estimateCacheCall(m,evidence,profile(m),next.outputTokensEstimate);
 assert.equal(price.outputTokensEstimate,17);assert.equal(price.outputEstimatedUsd,0.000034);assert.equal(price.outputCapacityUsd,0.0002);
});
test('expired TTL and compaction reset eliminate locally warm cache advantage',()=>{
 const tracker=new CacheTracker();const messages=[{role:'user',content:'x'.repeat(240000)}];
 const request=tracker.capture(messages,high,'low',1000);tracker.observe(request,{input:60000,output:0,cacheRead:0,cacheWrite:0},true);
 const describe=at=>tracker.describe(messages,tracker.capture(messages,high,'low',at),profile(high));
 assert.equal(describe(2000).state,'eligible');assert.equal(describe(301000).state,'cold');
 tracker.reset('compaction_manual');assert.equal(describe(2000).state,'cold');
});
const pool=()=>[
 {config:{provider:'cloudflare-workers-ai',model:'@cf/zai-org/glm-4.7-flash',tier:'economy',initialEffort:'off'},supported:['off'],ready:true,model:{...low,provider:'cloudflare-workers-ai',id:'@cf/zai-org/glm-4.7-flash'}},
 {config:{provider:'google',model:'gemini-3.1-flash-lite',tier:'higher',initialEffort:'low'},supported:['low','medium','high'],ready:true,model:{...high,provider:'google',id:'gemini-3.1-flash-lite'}},
];
const early={action:'step_up',nextStep:'change_model',reason:'Synthetic difficult task.'};
test('selector records optional advice but stays safely when cache economics are unknown',()=>{
 const candidates=pool();const choice=selectPhysicalModel(policy,{toolFailureStreak:0,testFailureStreak:0},candidates[0],{current:'off',supported:['off']},false,early,candidates,0);
 assert.equal(choice.switched,false);assert.equal(choice.model.id,candidates[0].model.id);assert.equal(choice.switchPolicy.rule,'no_switch_unknown_cache_cost');
 assert.equal(choice.policyDecision.rule,'early_escalation');assert.equal(choice.considered[0].allowed,false);
});
test('mandatory floor and observed failures override optional economics but never the budget',()=>{
 const candidates=pool();
 for(const [sensitive,signals] of [[true,{toolFailureStreak:0,testFailureStreak:0}],[false,{toolFailureStreak:3,testFailureStreak:0}]]){
  const choose=used=>selectPhysicalModel(policy,signals,candidates[0],{current:'off',supported:['off']},sensitive,early,candidates,used);
  assert.equal(choose(0).switched,true);assert.equal(choose(0).switchPolicy.mandatory,true);assert.equal(choose(0.5).model,undefined);
 }
});
test('latency target is inclusive, observed and explicitly unknown for invalid clocks',()=>{
 assert.equal(latencyObservation(1000,31000,30000).met,true);assert.equal(latencyObservation(1000,31001,30000).met,false);
 for(const [start,end] of [[NaN,1],[1,Infinity],[2,1]])assert.equal(latencyObservation(start,end,30000).met,null);
});
test('policy rejects missing or permissive switching safeguards and invalid latency targets',()=>{
 for(const switching of [undefined,{...policy.switching,unknownCacheEconomics:'allow'},{...policy.switching,maxDiscretionaryNextCallCostRatio:2},{...policy.switching,minimumEstimatedSavingUsd:-1},{...policy.switching,allowModelDowngrades:true}])assert.throws(()=>validatePolicy({...policy,switching}));
 for(const latency of [undefined,{...policy.latency,targetMsPerCall:0},{...policy.latency,onMiss:'downgrade'}])assert.throws(()=>validatePolicy({...policy,latency}));
});
test('compaction reserves both possible summary requests before selecting the target',()=>{
 const candidates=pool();const one=selectPhysicalModel(policy,{toolFailureStreak:0,testFailureStreak:0},candidates[0],{current:'off',supported:['off']},false,{action:'stay',nextStep:'none',reason:'Summary'},candidates,0,undefined,1);
 const two=selectPhysicalModel(policy,{toolFailureStreak:0,testFailureStreak:0},candidates[0],{current:'off',supported:['off']},false,{action:'stay',nextStep:'none',reason:'Summary'},candidates,0,undefined,2);
 assert.equal(two.budget.nextCallReservedUsd,one.budget.nextCallReservedUsd*2);
 const blocked=selectPhysicalModel(policy,{toolFailureStreak:0,testFailureStreak:0},candidates[0],{current:'off',supported:['off']},false,{action:'stay',nextStep:'none',reason:'Summary'},candidates,0.5-one.budget.nextCallReservedUsd,undefined,2);
 assert.equal(blocked.model,undefined);
});
