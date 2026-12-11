import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
import assert from 'node:assert/strict';
import { IMPORTED_TOOL_SIGNATURE } from '../src/providers/google-tool-continuation.ts';
// Explicit fixture only. Run under --network none; no credentials are loaded.
export default function (pi: ExtensionAPI) {
  const baseline = process.env.GOOGLE_SIGNATURE_FIXTURE === 'baseline';
  let attempts = 0;
  let googleRequests = 0;
  let record = (_data: object) => {};
  const nativeSignature = 'bmF0aXZlLWdvb2dsZS1zaWduYXR1cmU=';
  pi.on('before_provider_request', (event) => {
    // Negative control: reproduce Pi 1.8.0's unsigned imported function call.
    if (!baseline) return;
    const p = event.payload as any;
    if (p.model !== 'gemini-3.1-flash-lite') return;
    for (const content of p.contents) for (const part of content.parts) {
      if (part.thoughtSignature === IMPORTED_TOOL_SIGNATURE) delete part.thoughtSignature;
    }
  });
  pi.on('session_start', (_event, ctx) => {
    record = (data) => ctx.ui.notify(`SIGNATURE_CHECK ${JSON.stringify(data)}`, 'info');
    globalThis.fetch = async (input, init) => {
      const req = new Request(input, init);
      const url = new URL(req.url);
      const body = JSON.parse(await req.text());
      assert.ok(++attempts <= 3, 'Unexpected retry/extra HTTP request');
      if (url.hostname === 'api.cloudflare.com') {
        assert.equal(attempts, 1);
        assert.equal(body.model, '@cf/zai-org/glm-4.7-flash');
        const chunks = [
          {choices:[{index:0,delta:{role:'assistant',tool_calls:[{index:0,id:'chatcmpl-tool-glm-17',type:'function',function:{name:'read',arguments:'{"path":"auth/note.txt"}'}}]},finish_reason:null}]},
          {choices:[{index:0,delta:{},finish_reason:'tool_calls'}],usage:{prompt_tokens:333,completion_tokens:51,total_tokens:384}},
        ];
        record({kind:'mock_http',provider:'cloudflare-workers-ai',status:200});
        return new Response(chunks.map(c=>`data: ${JSON.stringify(c)}\n\n`).join('')+'data: [DONE]\n\n',{headers:{'content-type':'text/event-stream'}});
      }
      assert.equal(url.hostname, 'generativelanguage.googleapis.com');
      googleRequests++;
      const parts = body.contents.flatMap((c: any) => c.parts);
      const imported = parts.find((p: any) => p.functionCall?.id === 'chatcmpl-tool-glm-17');
      assert.ok(imported);
      assert.deepEqual(imported.functionCall, {id:'chatcmpl-tool-glm-17',name:'read',args:{path:'auth/note.txt'}});
      assert.ok(parts.some((p: any)=>p.functionResponse?.id === 'chatcmpl-tool-glm-17' && p.functionResponse.response.output.includes('POOL_OK_17')));
      assert.equal(body.generationConfig.thinkingConfig.thinkingLevel,'MEDIUM');
      if (baseline) {
        assert.equal(imported.thoughtSignature, undefined);
        record({kind:'mock_http',provider:'google',status:400,missingImportedSignature:true});
        return new Response(JSON.stringify({error:{code:400,status:'INVALID_ARGUMENT',message:'Synthetic regression: functionCall is missing a thought_signature.'}}),{status:400,headers:{'content-type':'application/json'}});
      }
      assert.equal(imported.thoughtSignature,IMPORTED_TOOL_SIGNATURE);
      if (googleRequests === 2) {
        const native = parts.find((p: any)=>p.functionCall?.id === 'native-google-18');
        assert.equal(native.thoughtSignature,nativeSignature);
        assert.ok(parts.some((p: any)=>p.functionResponse?.id === 'native-google-18'));
      }
      record({kind:'mock_http',provider:'google',status:200,importedMarkerVerified:true,nativeSignaturePreserved:googleRequests===2});
      const part = googleRequests === 1
        ? {functionCall:{id:'native-google-18',name:'read',args:{path:'auth/note.txt'}},thoughtSignature:nativeSignature}
        : {text:'POOL_OK_17'};
      return new Response(`data: ${JSON.stringify({candidates:[{index:0,content:{role:'model',parts:[part]},finishReason:'STOP'}],usageMetadata:{promptTokenCount:450,candidatesTokenCount:20,totalTokenCount:470}})}\n\n`,{headers:{'content-type':'text/event-stream'}});
    };
  });
  pi.on('message_end', (event, ctx) => {
    if(event.message.role!=='assistant') return;
    const m=event.message;
    record({kind:'assistant',provider:m.provider,model:m.model,effort:m.thinkingLevel,stopReason:m.stopReason,
      text:m.content.filter(p=>p.type==='text').map(p=>p.text).join(''),
      signatureError:/thought_signature/.test(m.errorMessage ?? '')});
    if(m.stopReason==='error') ctx.abort();
  });
  pi.on('tool_execution_end', (event) => record({kind:'tool_result',tool:event.toolName,isError:event.isError}));
  pi.on('agent_settled', () => record({kind:'fixture_settled',attempts,googleRequests}));
}
