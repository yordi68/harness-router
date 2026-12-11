import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
// Loaded only by pool-live-check.py. Changes output caps, never the conversation.
export default function (pi: ExtensionAPI) {
  const record = (ctx: any, data: object) => ctx.ui.notify(`POOL_CHECK ${JSON.stringify(data)}`, 'info');
  pi.on('session_start', () => {
    const install = (globalThis as any)[Symbol.for('pool-live.install-guard')];
    if (!install) throw new Error('Live HTTP guard preload missing.');
    install();
  });
  pi.on('before_provider_request', (event, ctx) => {
    const payload = event.payload as any;
    if (payload.model === '@cf/zai-org/glm-4.7-flash') {
      delete payload.max_completion_tokens;
      payload.max_tokens = 2048;
    } else if (payload.config) payload.config.maxOutputTokens = 2048;
    else if (payload.generationConfig) payload.generationConfig.maxOutputTokens = 2048;
    record(ctx, {kind:'payload_cap', model:payload.model ?? null, cap:2048});
    return payload;
  });
  pi.on('tool_call', (event, ctx) => {
    record(ctx, {kind:'tool_call', tool:event.toolName, input:event.input});
    if (event.toolName !== 'read' || (event.input as any)?.path !== 'auth/note.txt') {
      return {block:true, terminate:true, reason:'Only the fixed public fixture read is permitted.'};
    }
  });
  pi.on('tool_execution_end', (event, ctx) => record(ctx, {kind:'tool_result', tool:event.toolName, isError:event.isError}));
  pi.on('message_end', (event, ctx) => {
    if (event.message.role !== 'assistant') return;
    const m = event.message;
    record(ctx, {kind:'assistant_result', provider:m.provider, model:m.model, effort:m.thinkingLevel ?? null,
      errorCategory:m.stopReason === 'error' ? /Live-check HTTP/.test(m.errorMessage ?? '') ? 'check_guard_denied' : /429|quota|rate.limit/i.test(m.errorMessage ?? '') ? 'quota_or_rate_limit' : /signature/i.test(m.errorMessage ?? '') ? 'signature_error' : /400|invalid.argument/i.test(m.errorMessage ?? '') ? 'invalid_request' : 'unclassified_provider_error' : null,
      stopReason:m.stopReason, text:m.content.filter(p=>p.type==='text').map(p=>p.text).join(''),
      toolCalls:m.content.filter(p=>p.type==='toolCall'), usage:m.usage});
    if (m.stopReason === 'error' || m.stopReason === 'aborted') ctx.abort();
  });
}
