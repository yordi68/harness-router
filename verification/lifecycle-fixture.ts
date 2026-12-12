import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
export default function(pi: ExtensionAPI) {
 let record=(_data:object)=>{};
 let context:any;
 pi.registerCommand('lifecycle_fixture',{
  description:'Offline fixture control only',
  async handler(args,ctx){
   const command=args.trim();
   if(command==='reload'){await ctx.reload();return;}
   if(command==='tree'){
    const first=ctx.sessionManager.getEntries().find(e=>e.type==='message'&&e.message.role==='user');
    if(!first)throw new Error('No fixture user entry');
    await ctx.navigateTree(first.id,{summarize:false});return;
   }
   if(command==='mutate'){writeFileSync(join(ctx.cwd,'source.txt'),'changed source revision');return;}
   if(!['fail-two','fail-one','pass','plain','quota','recover','sensitive-quota'].includes(command))throw new Error('Unknown fixture mode');
   writeFileSync('/shared/mode',command);writeFileSync('/shared/test-result',command==='pass'?'pass':'fail');
  }
 });
 pi.on('session_start',(_event,ctx)=>{
  context=ctx;record=data=>ctx.ui.notify(`LIFECYCLE_CHECK ${JSON.stringify(data)}`,'info');
  record({kind:'session_started',sessionId:ctx.sessionManager.getSessionId()});
  const transport: typeof fetch = async(input,init)=>{
   const request=new Request(input,init);const body=JSON.parse(await request.text());
   const mode=readFileSync('/shared/mode','utf8');
   const calls=ctx.sessionManager.getEntries().filter(e=>e.type==='custom'&&e.customType==='lifecycle-fixture-call'&&(e.data as any).mode===mode).length;
   pi.appendEntry('lifecycle-fixture-call',{mode,index:calls});
   const provider=new URL(request.url).hostname==='api.cloudflare.com'?'cloudflare-workers-ai':'google';
   const failQuota=mode==='quota'||mode==='sensitive-quota'&&provider==='google';
   record({kind:'mock_http',mode,index:calls,provider,status:failQuota?429:200});
   if(failQuota)return new Response(JSON.stringify({error:{code:429,status:'RESOURCE_EXHAUSTED',message:'Synthetic quota exhausted'}}),{status:429,headers:{'content-type':'application/json','retry-after':'0'}});
   const test=mode==='fail-two'&&calls<2||mode==='fail-one'&&calls===0||mode==='pass'&&calls===0;
   const sensitive=mode==='sensitive-quota'&&calls===0;
   const call=test?{id:`${mode}-${calls}`,name:'bash',args:{command:'npm test'}}:sensitive?{id:'sensitive-read',name:'read',args:{path:'auth/note.txt'}}:null;
   if(provider==='google'){
    const part=call?{functionCall:call,thoughtSignature:'Zml4dHVyZQ=='}:{text:'FIXTURE_DONE'};
    return new Response(`data: ${JSON.stringify({candidates:[{index:0,content:{role:'model',parts:[part]},finishReason:'STOP'}],usageMetadata:{promptTokenCount:400,candidatesTokenCount:30,totalTokenCount:430}})}\n\n`,{headers:{'content-type':'text/event-stream'}});
   }
   const delta=call?{role:'assistant',tool_calls:[{index:0,id:call.id,type:'function',function:{name:call.name,arguments:JSON.stringify(call.args)}}]}:{role:'assistant',content:'FIXTURE_DONE'};
   const chunks=[{choices:[{index:0,delta,finish_reason:null}]},{choices:[{index:0,delta:{},finish_reason:call?'tool_calls':'stop'}],usage:{prompt_tokens:400,completion_tokens:30,total_tokens:430}}];
   return new Response(chunks.map(c=>`data: ${JSON.stringify(c)}\n\n`).join('')+'data: [DONE]\n\n',{headers:{'content-type':'text/event-stream'}});
  };
  if(process.env.ROUTER_EVAL_CONDITION==='Best'){
   const fixture=globalThis as typeof globalThis & {quotaFixture?: typeof fetch};
   fixture.quotaFixture=transport;
  } else globalThis.fetch=transport;
 });
 pi.on('before_provider_request',(_event,ctx)=>{
  const latest=ctx.sessionManager.getEntries().filter(e=>e.type==='custom'&&e.customType==='routed-harness-decision').at(-1);
  if(latest?.type==='custom')record({kind:'decision',decision:latest.data});
 });
 pi.on('session_tree',()=>record({kind:'actual_tree_event'}));
}
