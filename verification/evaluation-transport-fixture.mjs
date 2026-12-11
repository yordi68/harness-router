// Explicit offline entry point only. A real loopback HTTP server supplies
// synthetic provider wire responses; run with --network none and dummy keys.
import { createServer } from 'node:http';
import { appendFileSync, readFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { runGuardedPi } from '../eval/guarded-pi.mjs';
const originalFetch = globalThis.fetch;
const directory = process.env.ROUTER_BUDGET_DIR;
mkdirSync(directory,{recursive:true});
const mode = process.env.EVAL_FIXTURE_MODE;
const session = process.env.EVAL_FIXTURE_SESSION;
let requests = 0;
const server = createServer(async (request,response) => {
  const chunks=[];for await(const chunk of request)chunks.push(chunk);
  const body=JSON.parse(Buffer.concat(chunks).toString());
  requests++;
  appendFileSync(join(directory,`fixture-server-${mode}-${session}.jsonl`),JSON.stringify({request:requests,
    model:body.model ?? 'gemini-3.1-flash-lite', effort:body.reasoning_effort ?? body.generationConfig?.thinkingConfig ?? null,
    maxOutput:body.max_tokens ?? body.max_completion_tokens ?? body.generationConfig?.maxOutputTokens ?? null})+'\n');
  if(mode==='A-budget'||mode==='B-retry'&&requests===1){
    response.writeHead(503,{'content-type':'application/json'});
    response.end(JSON.stringify({error:{code:503,status:'UNAVAILABLE',message:'Synthetic offline retry'}}));return;
  }
  response.writeHead(200,{'content-type':'text/event-stream'});
  const tool=mode==='B-cap';
  const rows=[{choices:[{index:0,delta:tool?{role:'assistant',tool_calls:[{index:0,id:`fixture-${requests}`,type:'function',function:{name:'read',arguments:'{"path":"note.txt"}'}}]}:{role:'assistant',content:'EVAL_OK'},finish_reason:null}]},
    {choices:[{index:0,delta:{},finish_reason:tool?'tool_calls':'stop'}],usage:{prompt_tokens:100,completion_tokens:20,total_tokens:120}}];
  response.end(rows.map(row=>'data: '+JSON.stringify(row)+'\n\n').join('')+'data: [DONE]\n\n');
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const policy=JSON.parse(readFileSync(new URL('../eval/transport-policy.json',import.meta.url),'utf8'));
try {
  await runGuardedPi({policy:{...policy,maxHttpRequests:3},transport:async request=>
    originalFetch(`http://127.0.0.1:${server.address().port}/fixture`,{method:request.method,body:await request.text(),signal:request.signal})});
} catch(error) { console.error('Offline guarded Pi failed: '+error.message);process.exitCode=1;server.close(); }
