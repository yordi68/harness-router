import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
// Real Pi SDK -> production guard -> loopback HTTP server. No external network.
export default function (pi: ExtensionAPI) {
  let serverRequests = 0;
  let notify = (_data: object) => {};
  pi.on('session_start', async (_event, ctx) => {
    notify = (data) => ctx.ui.notify(`CAP_CHECK ${JSON.stringify(data)}`, 'info');
    const transport = globalThis.fetch;
    const server = createServer(async (req, res) => {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const body = JSON.parse(Buffer.concat(chunks).toString());
      assert.equal(body.model,'@cf/zai-org/glm-4.7-flash');
      assert.equal(body.max_tokens,2048);
      serverRequests++;
      notify({kind:'loopback_request',request:serverRequests});
      res.writeHead(200,{'content-type':'text/event-stream'});
      const events = [
        {choices:[{index:0,delta:{role:'assistant',tool_calls:[{index:0,id:`cap-call-${serverRequests}`,type:'function',function:{name:'read',arguments:'{"path":"note.txt"}'}}]},finish_reason:null}]},
        {choices:[{index:0,delta:{},finish_reason:'tool_calls'}],usage:{prompt_tokens:350,completion_tokens:50,total_tokens:400}},
      ];
      res.end(events.map(e=>`data: ${JSON.stringify(e)}\n\n`).join('')+'data: [DONE]\n\n');
    });
    await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
    const address=server.address();
    assert.ok(address && typeof address !== 'string');
    globalThis.fetch = async (input, init) => {
      const request=new Request(input,init);
      // The guard sees the provider URL first. Only the captured test transport
      // rewrites it to loopback; real HTTP goes through Pi's installed fetch.
      return transport(new Request(`http://127.0.0.1:${address.port}/fixture`,request));
    };
    const install=(globalThis as any)[Symbol.for('pool-live.install-guard')];
    assert.equal(typeof install,'function');
    install(); install(); // Session reload/reinstallation must not reset counters or recurse.
    notify({kind:'installed'});
  });
  pi.on('before_provider_request',event=>{
    const p=event.payload as any;
    p.max_tokens=2048;delete p.max_completion_tokens;return p;
  });
  pi.on('message_end',(event,ctx)=>{
    if(event.message.role!=='assistant') return;
    notify({kind:'assistant',stopReason:event.message.stopReason});
    if(event.message.stopReason==='error') ctx.abort();
  });
  pi.on('agent_settled',()=>{
    const audit=readFileSync('/tmp/pool-http.jsonl','utf8').trim().split('\n').map(line=>JSON.parse(line));
    notify({kind:'settled',serverRequests,audit});
  });
}
