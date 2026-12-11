// Actual guarded Pi, actual loopback HTTP, synthetic provider contract only.
// Invoke exclusively in a network-disabled container with dummy credentials.
import { createServer } from 'node:http';
import { appendFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runGuardedPi } from '../eval/guarded-pi.mjs';
import { createSignatureTransport } from './signature-transport.ts';
const directory=process.env.ROUTER_BUDGET_DIR;
const originalFetch=globalThis.fetch;
const record=data=>appendFileSync(join(directory,'signature-server.jsonl'),JSON.stringify(data)+'\n',{mode:0o600});
const synthetic=createSignatureTransport({baseline:process.env.GOOGLE_SIGNATURE_FIXTURE==='baseline',record});
const server=createServer(async(request,response)=>{
  try {
    const chunks=[];for await(const chunk of request)chunks.push(chunk);
    const target=new URL(request.url,'http://fixture').searchParams.get('target');
    const result=await synthetic.fetch(target,{method:'POST',body:Buffer.concat(chunks)});
    response.writeHead(result.status,Object.fromEntries(result.headers));
    response.end(Buffer.from(await result.arrayBuffer()));
  } catch(error) {
    record({kind:'fixture_error',message:error.message});
    response.writeHead(500,{'content-type':'application/json'});
    response.end(JSON.stringify({error:{message:'Synthetic fixture assertion failed'}}));
  }
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const policy=JSON.parse(readFileSync(new URL('../eval/transport-policy.json',import.meta.url),'utf8'));
try {
  await runGuardedPi({policy:{...policy,maxHttpRequests:3},transport:async request=>originalFetch(
    `http://127.0.0.1:${server.address().port}/fixture?target=${encodeURIComponent(request.url)}`,
    {method:request.method,body:await request.text(),signal:request.signal})});
} catch(error) {
  console.error('Offline guarded signature Pi failed: '+error.message);
  process.exitCode=1;server.close();
}
