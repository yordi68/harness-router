import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
import { createSignatureTransport } from './signature-transport.ts';
import { IMPORTED_TOOL_SIGNATURE } from '../src/providers/google-tool-continuation.ts';
// Explicit fixture only. Run under --network none; no credentials are loaded.
export default function (pi: ExtensionAPI) {
  const baseline = process.env.GOOGLE_SIGNATURE_FIXTURE === 'baseline';
  let transport: ReturnType<typeof createSignatureTransport> | undefined;
  let record = (_data: object) => {};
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
    if (process.env.GOOGLE_SIGNATURE_GUARDED !== '1') {
      transport = createSignatureTransport({baseline,record});
      globalThis.fetch = transport.fetch;
    }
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
  pi.on('agent_settled', () => record({kind:'fixture_settled',...transport?.stats()}));
}
