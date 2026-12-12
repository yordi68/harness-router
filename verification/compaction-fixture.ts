import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
import assert from 'node:assert/strict';
// Synthetic HTTP only, for real Pi manual compaction under --network none.
export default function(pi: ExtensionAPI) {
 let reason='unknown', calls=0, compacting=false;
 let record=(_data:object)=>{};
 pi.on('session_start',(_event,ctx)=>{
  record=data=>ctx.ui.notify(`COMPACT_CHECK ${JSON.stringify(data)}`,'info');
  const transport: typeof fetch = async(input,init)=>{
   const req=new Request(input,init);const body=JSON.parse(await req.text());calls++;
   assert.equal(new URL(req.url).hostname,'api.cloudflare.com');
   const direct=compacting;
   const text=direct?'COMPACTION_SUMMARY_FIXTURE_92. The earlier user asked a public test. No files changed.':'FIXTURE_REPLY_'+calls;
   record({kind:'mock_http',request:calls,reason,compacting,containsSummary:JSON.stringify(body.messages).includes('COMPACTION_SUMMARY_FIXTURE_92')});
   const chunks=[{choices:[{index:0,delta:{role:'assistant',content:text},finish_reason:null}]},
    {choices:[{index:0,delta:{},finish_reason:'stop'}],usage:{prompt_tokens:400,completion_tokens:30,total_tokens:430,prompt_tokens_details:{cached_tokens:!direct&&calls===2?200:0}}}];
   return new Response(chunks.map(c=>`data: ${JSON.stringify(c)}\n\n`).join('')+'data: [DONE]\n\n',{headers:{'content-type':'text/event-stream'}});
  };
  if(process.env.ROUTER_EVAL_CONDITION==='Best'){
    (globalThis as typeof globalThis & {quotaFixture?: typeof fetch}).quotaFixture=transport;
  } else globalThis.fetch=transport;
 });
 pi.on('before_provider_request',(_event,ctx)=>{
  const latest=ctx.sessionManager.getEntries().filter(e=>e.type==='custom'&&e.customType==='routed-harness-decision').at(-1);
  const decision=latest?.type==='custom'?latest.data as any:undefined;
  reason=decision?.reason;
  record({kind:'route',decision});
 });
 pi.on('session_before_compact',()=>{compacting=true;record({kind:'compaction_started'});});
 pi.on('session_compact',(event)=>{compacting=false;record({kind:'actual_compaction_event',reason:event.reason,fromExtension:event.fromExtension,tokensBefore:event.compactionEntry.tokensBefore,hasUsage:!!event.compactionEntry.usage});});
}
