// Test preload only. Keep the synthetic fetch through Pi's startup replacement.
// This affects only explicitly instrumented, network-disabled fixture processes.
import assert from 'node:assert/strict';
import {appendFileSync} from 'node:fs';
let calls=0;
const child=!!process.env.ROUTER_CHILD_ID;
const scenario=process.env.SUBTASK_SCENARIO;
export const mockFetch=async(input,init)=>{
 const request=new Request(input,init);const body=JSON.parse(await request.text());calls++;
 const all=JSON.stringify(body);
 if(child){
   assert.ok(!all.includes('PARENT_HISTORY_CANARY_48'),'Child received parent history');
   assert.ok(all.includes('Inspect the public fixture'),'Written objective missing');
   assert.equal(new URL(request.url).hostname,'generativelanguage.googleapis.com','Inherited floor did not select Google');
   assert.equal(body.generationConfig.thinkingConfig.thinkingLevel,'MEDIUM');
   assert.equal(body.generationConfig.maxOutputTokens,2048);
   assert.ok(!all.includes('"name":"route_subtask"'),'Nested delegation enabled');
 }
 appendFileSync('/tmp/subtask-http.jsonl',JSON.stringify({child,scenario,call:calls,provider:new URL(request.url).hostname,childContextExcludesCanary:child,outputCap:child?body.generationConfig.maxOutputTokens:null})+'\n');
 if(child&&scenario==='quota')return new Response(JSON.stringify({error:{code:429,status:'RESOURCE_EXHAUSTED',message:'Synthetic quota exhaustion'}}),{status:429,headers:{'content-type':'application/json'}});
 if(body.model==='@cf/zai-org/glm-4.7-flash'){
  assert.ok(!child);assert.equal(calls,1);
  const args={version:1,objective:'Inspect the public fixture',acceptanceCriteria:['Report the fixture contents'],files:['auth/note.txt'],facts:['The fixture is public and read-only']};
  const chunks=[{choices:[{index:0,delta:{role:'assistant',tool_calls:[{index:0,id:'child-tool-1',type:'function',function:{name:'route_subtask',arguments:JSON.stringify(args)}}]},finish_reason:null}]},{choices:[{index:0,delta:{},finish_reason:'tool_calls'}],usage:{prompt_tokens:400,completion_tokens:60,total_tokens:460}}];
  return new Response(chunks.map(c=>`data: ${JSON.stringify(c)}\n\n`).join('')+'data: [DONE]\n\n',{headers:{'content-type':'text/event-stream'}});
 }
 const read=child&&(calls===1||scenario==='request-cap');
 const part=read?{functionCall:{id:`child-read-${calls}`,name:'read',args:{path:scenario==='scope'?'unlisted.txt':'auth/note.txt'}},thoughtSignature:'Y2hpbGQtc2ln'}:{text:child?'SUBTASK_OK_61':'PARENT_DONE'};
 return new Response(`data: ${JSON.stringify({candidates:[{index:0,content:{role:'model',parts:[part]},finishReason:'STOP'}],usageMetadata:{promptTokenCount:400,candidatesTokenCount:40,totalTokenCount:440}})}\n\n`,{headers:{'content-type':'text/event-stream'}});
};

if (!process.env.ROUTER_EVAL_CONDITION) Object.defineProperty(globalThis,"fetch",{configurable:true,get:()=>mockFetch,set:()=>{}});
