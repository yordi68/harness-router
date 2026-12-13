import { appendFileSync, writeFileSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { retryAfterTime } from '../src/routing/session-state.ts';
import { SharedBudget, SharedBudgetError } from '../src/routing/shared-budget.ts';

const integer = value => Number.isSafeInteger(value) && value >= 0;
const openaiModels = new Map([['gpt-5.4-mini', 'openai'], ['gpt-4o-mini', 'openai-mini']]);
const openaiPricing = [400000, 16384, 0.75, 4.5, 0.075];
const reservation = (model, outputLimit = model.maxOutputTokens) =>
  (model.contextWindow * model.inputUsdPerMillion + outputLimit * model.outputUsdPerMillion) / 1e6;
export function validateTransportPolicy(policy) {
  const openaiOnly = policy?.profile === 'openai-mini';
  const alternate = openaiOnly || policy?.profile === 'google-openai';
  const revised = alternate && policy.version === '1.2.0';
  if (!policy || (!alternate && policy.profile !== undefined) || (openaiOnly ? !revised : alternate ? !['1.1.0','1.2.0'].includes(policy.version) : policy.version !== '1.0.0') ||
      (alternate ? !(typeof policy.estimatedTaskLimitUsd === 'number' && policy.estimatedTaskLimitUsd > 0 && policy.estimatedTaskLimitUsd <= (revised ? 1 : 0.5)) : policy.estimatedTaskLimitUsd !== 0.5) ||
      !Number.isSafeInteger(policy.maxHttpRequests) || policy.maxHttpRequests < 1 || policy.maxHttpRequests > 200 ||
      !Number.isSafeInteger(policy.maxRequestBytes) || policy.maxRequestBytes < 1 || policy.maxRequestBytes > 4194304 ||
      !Number.isSafeInteger(policy.maxUsageEventBytes) || policy.maxUsageEventBytes < 1 || policy.maxUsageEventBytes > 262144) throw new Error('Invalid evaluation transport policy.');
  const expected = openaiOnly ? {
    'openai-mini': [128000, 16384, 0.15, 0.6, 0.075],
    openai: openaiPricing,
  } : {
    google: [1048576, 65536, 0.25, 1.5, revised ? 0.025 : undefined],
    ...(alternate ? {openai: openaiPricing} : {glm: [131072, 131072, 0.0605, 0.4], clef: [24576, 0, 0.038, 0]}),
  };
  if (Object.keys(policy.models ?? {}).length !== Object.keys(expected).length) throw new Error('Unexpected evaluation transport model set.');
  for (const [key, values] of Object.entries(expected)) {
    const model = policy.models?.[key];
    if (!model || [model.contextWindow, model.maxOutputTokens, model.inputUsdPerMillion, model.outputUsdPerMillion, model.cachedInputUsdPerMillion].some((value, index) => value !== values[index])) throw new Error('Evaluation transport model metadata differs from the pinned profile.');
  }
  return policy;
}

// A second, independent upper-bound gate. Its allowances are NOT summed with
// the router ledger, which accounts for the same work at a different boundary.
export function createTransportGuard({directory, taskId, condition, policy, purpose = 'development', evidenceKind = 'scripted-offline', selectionId = null, fetchImpl = globalThis.fetch, auditPath, accountId = () => process.env.CLOUDFLARE_ACCOUNT_ID}) {
  validateTransportPolicy(policy);
  const openaiOnly = policy.profile === 'openai-mini';
  const alternate = openaiOnly || policy.profile === 'google-openai';
  const revised = alternate && policy.version === '1.2.0';
  const googleModel = 'gemini-3.1-flash-lite';
  const googleMethods = new Set(['streamGenerateContent', 'generateContent'].map(method =>
    `/v1beta/models/${googleModel}:${method}`));
  const allowed = new Set(condition === 'Best' ? Object.keys(policy.models) :
    [condition === 'A' ? (alternate ? 'openai' : 'google') : (openaiOnly ? 'openai-mini' : alternate ? 'google' : 'glm')]);
  if (selectionId !== null && !/^[a-f0-9]{64}$/.test(selectionId)) throw new Error('Invalid transport selection identity.');
  if (!['development', 'heldout', 'heldout-followup'].includes(purpose) || (purpose === 'heldout-followup' && (!alternate || condition !== 'Best' || selectionId !== null)) || (openaiOnly && purpose === 'heldout') || !['scripted-offline', 'provider'].includes(evidenceKind) || !['A', 'B', 'Best'].includes(condition) || typeof fetchImpl !== 'function' || !auditPath) throw new Error('Evaluation transport identity is missing.');
  const ledger = new SharedBudget(directory, taskId + ':transport', policy.estimatedTaskLimitUsd, policy.maxHttpRequests);
  const sessionId = randomUUID();
  const audit = data => {
    appendFileSync(auditPath, JSON.stringify({atMs: Date.now(), ...data}) + '\n', {mode: 0o600});
    const pending = join(directory, '.transport-receipt-' + randomUUID() + '.json');
    try {
      ledger.snapshot(snapshot => {
        writeFileSync(pending, JSON.stringify({schemaVersion: 1, condition, purpose, evidenceKind, selectionId, policyVersion: policy.version,
          basis: 'independent HTTP catalog-estimate gate; do not sum with router ledger; not a bill',
          ...snapshot}) + '\n', {mode: 0o600, flag: 'wx'});
        renameSync(pending, join(directory, 'transport-receipt.json'));
      });
    } finally { rmSync(pending, {force: true}); }
  };
  const denied = (reason, kind = 'http_denied') => {
    audit({kind, reason});
    const error = new Error(`Evaluation HTTP boundary denied request (${reason}).`);
    error.code = reason;
    throw error;
  };
  // Validate storage now: a launcher startup failure is fatal before Pi runs.
  ledger.snapshot();
  audit({kind: 'guard_ready', condition, purpose, evidenceKind, selectionId, policyVersion: policy.version, maxRequests: policy.maxHttpRequests, limitUsd: policy.estimatedTaskLimitUsd});
  async function guardedFetch(input, init) {
    let request = new Request(input, init);
    if (request.signal.aborted) return denied('request_aborted');
    const url = new URL(request.url);
    if (url.protocol !== 'https:' || url.port || url.username || url.password || request.method !== 'POST') return denied('request_shape');
    let body;
    try {
      const text = await request.clone().text();
      if (Buffer.byteLength(text) > policy.maxRequestBytes) return denied('request_too_large');
      body = JSON.parse(text);
    } catch (error) {
      if (error.code) throw error;
      return denied('invalid_request_json');
    }
    if (!body || typeof body !== 'object' || Array.isArray(body)) return denied('invalid_request_json');
    const account = alternate ? null : accountId();
    const cloudflarePath = /^[a-fA-F0-9]{32}$/.test(account ?? '') ? `/client/v4/accounts/${account}/ai/` : null;
    let key;
    if (cloudflarePath && url.hostname === 'api.cloudflare.com' &&
        url.pathname === cloudflarePath + 'v1/chat/completions' && body.model === '@cf/zai-org/glm-4.7-flash') key = 'glm';
    if (url.hostname === 'generativelanguage.googleapis.com' && googleMethods.has(url.pathname)) key = 'google';
    if (cloudflarePath && url.hostname === 'api.cloudflare.com' &&
        url.pathname === cloudflarePath + 'run/@cf/cloudflare/clef-flash' && body.model === 'clef-flash') key = 'clef';
    if (url.hostname === 'api.openai.com' && url.pathname === '/v1/responses' && !url.search) key = openaiModels.get(body.model);
    if (!allowed.has(key)) return denied('provider_or_model_not_allowed');
    const usesOpenAI = key === 'openai' || key === 'openai-mini';
    // Only text prices are established. Never guess prices for image/audio data.
    const containsNonText = value => value && typeof value === 'object' &&
      (['input_image', 'input_file', 'input_audio'].includes(value.type) ||
      Object.keys(value).some(k => ['inlineData', 'fileData', 'image_url', 'input_audio'].includes(k)) || Object.values(value).some(containsNonText));
    if (containsNonText(body)) return denied('nontext_prices_unknown');
    if (revised && key === 'google' && (
      body.cachedContent || body.tools?.some(tool => !Array.isArray(tool.functionDeclarations))
    )) return denied('unsupported_google_pricing');
    const model = policy.models[key];
    let cap = key === 'glm' ? body.max_tokens ?? body.max_completion_tokens : key === 'google' ? body.generationConfig?.maxOutputTokens :
      usesOpenAI ? body.max_output_tokens : 0;
    let clamped = false;
    if (usesOpenAI) {
      // ChatGPT sign-in omits max_output_tokens. Only use an explicitly
      // enabled OpenAI API key, for which the wire limit is supported.
      if (!/^Bearer sk-[^\s,]+$/.test(request.headers.get('authorization') ?? '')) return denied('openai_api_key_required');
      if (body.service_tier !== undefined && !['auto', 'default'].includes(body.service_tier) ||
          body.tools !== undefined && (!Array.isArray(body.tools) || body.tools.some(tool => tool?.type !== 'function')) ||
          body.background || body.prompt || body.conversation || body.previous_response_id) return denied('unsupported_openai_pricing');
      // Pinned A and Pi's compactor bypass the router's ordinary payload hook.
      if (cap === undefined || (integer(cap) && cap > model.maxOutputTokens)) {
        cap = body.max_output_tokens = model.maxOutputTokens;
        const text = JSON.stringify(body);
        if (Buffer.byteLength(text) > policy.maxRequestBytes) return denied('request_too_large');
        request = new Request(request, {body: text});
        request.headers.delete('content-length');
        clamped = true;
      }
    }
    const minimum = usesOpenAI ? 16 : key === 'clef' ? 0 : 1;
    if (cap !== undefined && (!integer(cap) || cap < minimum || cap > model.maxOutputTokens)) return denied('output_capacity_not_allowed');
    const allowance = reservation(model, revised ? cap : undefined);
    const id = randomUUID();
    try { ledger.reserve(id, allowance, sessionId, true); }
    catch (error) { return denied(error instanceof SharedBudgetError ? error.code : 'ledger_error'); }
    const startedAtMs = Date.now();
    audit({kind: 'http_admitted', requestId: id, model: key, reservedUsd: allowance,
      ...(usesOpenAI ? {maxOutputTokens: cap, outputClamped: clamped} : revised ? {maxOutputTokens: cap ?? model.maxOutputTokens} : {})});
    let timingFinished = false;
    const endTiming = (reason, status = null) => {
      if (timingFinished) return;
      timingFinished = true;
      audit({kind: 'http_end', requestId: id, model: key, reason, status, elapsedMs: Date.now() - startedAtMs});
    };
    let response;
    try { response = await fetchImpl(request, {redirect: 'error'}); }
    catch {
      endTiming('transport_failure');
      audit({kind: 'http_unsettled', requestId: id, reason: 'transport_failure'});
      throw new Error('Evaluation provider transport failed; allowance retained.');
    }
    audit({kind: 'http_status', requestId: id, status: response.status});
    if (response.status === 429) {
      const pause=ledger.pauseForQuota(usesOpenAI ? 'openai' : key === 'google' ? 'google' : 'cloudflare-workers-ai',
        openaiOnly && usesOpenAI ? body.model : key,
        retryAfterTime(Object.fromEntries(response.headers),Date.now()));
      audit({kind: 'http_quota_paused', requestId: id, pause});
    }
    if (!response.body) { endTiming('empty_response', response.status); return response; } // Capacity retained.
    let usage, terminal = false, invalid = false, protocolComplete = false, cancelled = false, accountingFinished = false;
    function observe(data) {
      if (!data || typeof data !== 'object' || data.error) { invalid = true; return; }
      let next;
      if (key === 'google' && data.usageMetadata) {
        const u = data.usageMetadata;
        if (!integer(u.promptTokenCount) || !integer(u.candidatesTokenCount) ||
            (u.thoughtsTokenCount !== undefined && !integer(u.thoughtsTokenCount)) ||
            (u.cachedContentTokenCount !== undefined && !integer(u.cachedContentTokenCount))) { invalid = true; return; }
        next = {input: u.promptTokenCount, output: u.candidatesTokenCount + (u.thoughtsTokenCount ?? 0), cache: u.cachedContentTokenCount ?? 0, cacheReported: u.cachedContentTokenCount !== undefined};
      } else if (key === 'glm' && data.usage) {
        const u = data.usage;
        if (!integer(u.prompt_tokens) || !integer(u.completion_tokens) ||
            (u.prompt_tokens_details?.cached_tokens !== undefined && !integer(u.prompt_tokens_details.cached_tokens))) { invalid = true; return; }
        next = {input: u.prompt_tokens, output: u.completion_tokens, cache: u.prompt_tokens_details?.cached_tokens ?? 0, cacheReported: u.prompt_tokens_details?.cached_tokens !== undefined};
      } else if (usesOpenAI) {
        // Responses reports cumulative final usage. Reasoning tokens are
        // already in output_tokens, and cached tokens are a subset of input.
        if (['response.failed', 'response.incomplete', 'error'].includes(data.type)) { invalid = true; return; }
        if (sse && data.type !== 'response.completed') return;
        const result = sse ? data.response : data;
        const u = result?.usage;
        const cache = u?.input_tokens_details?.cached_tokens;
        if (terminal || result?.status !== 'completed' || result.error ||
            !integer(u?.input_tokens) || !integer(u.output_tokens) ||
            (u.total_tokens !== undefined && u.total_tokens !== u.input_tokens + u.output_tokens) ||
            (cache !== undefined && !integer(cache)) || u.output_tokens > cap) { invalid = true; return; }
        next = {input: u.input_tokens, output: u.output_tokens, cache: cache ?? 0, cacheReported: cache !== undefined};
        terminal = true;
        protocolComplete = true;
      } else if (key === 'clef' && data.result?.usage) {
        const u = data.result.usage;
        if (!integer(u.input_tokens) || !integer(u.output_tokens)) { invalid = true; return; }
        next = {input: u.input_tokens, output: u.output_tokens, cache: 0, cacheReported: false};
        terminal = data.success === true;
      }
      if (!usesOpenAI && (data.candidates?.some(c => typeof c.finishReason === 'string') || data.choices?.some(c => c.finish_reason !== null && c.finish_reason !== undefined))) terminal = true;
      if (key === 'google' && terminal && data.usageMetadata) protocolComplete = true;
      if (next) {
        if (next.input > model.contextWindow || next.output > model.maxOutputTokens || next.cache > next.input) invalid = true;
        usage = usage ? {input: Math.max(usage.input, next.input), output: Math.max(usage.output, next.output), cache: Math.max(usage.cache, next.cache), cacheReported: next.cacheReported && next.input >= usage.input && next.output >= usage.output && next.cache >= usage.cache} : next;
      }
    }
    const sse = /text\/event-stream/i.test(response.headers.get('content-type') ?? '');
    const decoder = new TextDecoder();
    let buffer = '';
    const reader = response.body.getReader();
    function parseEvent(event) {
      const data = event.split(/\r?\n/).filter(line => line.startsWith('data:')).map(line => line.slice(5).trimStart()).join('\n').trim();
      if (data === '[DONE]') { protocolComplete = true; return; }
      if (!data) return;
      try { observe(JSON.parse(data)); } catch { invalid = true; }
    }
    function ingest(chunk, final = false) {
      if (!response.ok) return; // Observe error timing, never settle error usage.
      buffer += decoder.decode(chunk, {stream: !final});
      if (sse) {
        const events = buffer.split(/\r?\n\r?\n/);
        buffer = events.pop();
        for (const event of events) {
          if (Buffer.byteLength(event) > policy.maxUsageEventBytes) invalid = true;
          else parseEvent(event);
        }
      }
      if (Buffer.byteLength(buffer) > policy.maxUsageEventBytes) { invalid = true; buffer = ''; }
      if (final && buffer.trim()) {
        if (sse) parseEvent(buffer);
        else { try { observe(JSON.parse(buffer)); } catch { invalid = true; } }
      }
    }
    function finish() {
      if (accountingFinished) return;
      accountingFinished = true;
      endTiming(response.ok ? 'completed' : 'error_response', response.status);
      const validUsage = response.ok && !request.signal.aborted && !invalid && terminal && usage;
      if (validUsage) audit({kind: 'http_usage', requestId: id, model: key, usage});
      const trusted = validUsage && (!revised || (usage.input <= model.contextWindow && usage.output <= (cap ?? model.maxOutputTokens))) && (usage.cache === 0 || model.cachedInputUsdPerMillion !== undefined);
      if (!trusted) {
        audit({kind: 'http_unsettled', requestId: id, reason: !response.ok ? 'http_error' : usage?.cache ? 'cache_prices_unknown' : 'missing_or_invalid_usage'});
        return;
      }
      const usd = ((usage.input - usage.cache) * model.inputUsdPerMillion +
        usage.cache * (model.cachedInputUsdPerMillion ?? 0) + usage.output * model.outputUsdPerMillion) / 1e6;
      ledger.settle(id, usd, sessionId);
      audit({kind: 'http_settled', requestId: id, usage, estimatedUsd: usd});
    }
    const stream = new ReadableStream({
      async pull(controller) {
        try {
          const {done, value} = await reader.read();
          if (cancelled) return;
          if (done) { ingest(undefined, true); finish(); controller.close(); }
          else { ingest(value); controller.enqueue(value); }
        } catch {
          if (cancelled) return;
          endTiming('stream_or_accounting_failure', response.status);
          audit({kind: 'http_unsettled', requestId: id, reason: 'stream_or_accounting_failure'});
          controller.error(new Error('Evaluation response failed; allowance retained or settlement requires reconciliation.'));
        }
      },
      async cancel(reason) {
        cancelled = true;
        // SDKs normally cancel their reader after the SSE terminal marker.
        // That is a complete wire response; a user abort or truncated stream
        // must retain capacity and must not be settled by an in-flight pull.
        if (protocolComplete && !request.signal.aborted) finish();
        else { accountingFinished = true; endTiming('cancelled', response.status); audit({kind: 'http_unsettled', requestId: id, reason: 'response_cancelled'}); }
        await reader.cancel(reason);
      },
    });
    return new Response(stream, {status: response.status, statusText: response.statusText, headers: response.headers});
  }
  function resumeQuota({pauseId, availabilityAsserted, nextCalls} = {}) {
    const reject = reason => denied(reason, 'http_quota_resume_denied');
    if (availabilityAsserted !== true) return reject('availability_assertion_required');
    if (!Array.isArray(nextCalls) || nextCalls.length < 1 || nextCalls.length > 2) return reject('invalid_resume_calls');
    const keys=nextCalls.map(call => {
      if (call?.provider==='google' && call.id===googleModel && allowed.has('google')) return 'google';
      if (call?.provider==='openai' && allowed.has(openaiModels.get(call.id))) return openaiModels.get(call.id);
      if (call?.provider==='cloudflare-workers-ai' && call.id==='@cf/zai-org/glm-4.7-flash' && allowed.has('glm')) return 'glm';
      if (call?.provider==='cloudflare-workers-ai' && call.id==='@cf/cloudflare/clef-flash' && allowed.has('clef')) return 'clef';
      return null;
    });
    if (keys.some(key=>!key) || new Set(keys).size!==keys.length || keys.filter(key=>key!=='clef').length!==1) return reject('invalid_resume_calls');
    const before=ledger.snapshot();
    if (!before.pause || before.pause.id!==pauseId) return reject('pause_changed');
    if (before.requests + nextCalls.length > policy.maxHttpRequests) return reject('http_request_limit');
    const allowance=keys.reduce((sum,key)=>sum+reservation(policy.models[key]),0);
    try { ledger.resumeQuota(pauseId,allowance); }
    catch(error) { return reject(error instanceof SharedBudgetError ? error.code : 'ledger_error'); }
    audit({kind:'http_quota_resumed',pauseId,nextCallModels:keys,nextAllowanceUsd:allowance,
      source:'explicit-user-availability-assertion; not a provider probe'});
  }
  return {fetch: guardedFetch, snapshot: () => ledger.snapshot(), resumeQuota};
}
