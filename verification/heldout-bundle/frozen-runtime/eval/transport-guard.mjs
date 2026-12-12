import { appendFileSync, writeFileSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { retryAfterTime } from '../src/routing/session-state.ts';
import { SharedBudget, SharedBudgetError } from '../src/routing/shared-budget.ts';

const integer = value => Number.isSafeInteger(value) && value >= 0;
export function validateTransportPolicy(policy) {
  if (!policy || policy.version !== '1.0.0' || policy.estimatedTaskLimitUsd !== 0.5 ||
      !Number.isSafeInteger(policy.maxHttpRequests) || policy.maxHttpRequests < 1 || policy.maxHttpRequests > 200 ||
      !Number.isSafeInteger(policy.maxRequestBytes) || policy.maxRequestBytes < 1 || policy.maxRequestBytes > 4194304 ||
      !Number.isSafeInteger(policy.maxUsageEventBytes) || policy.maxUsageEventBytes < 1 || policy.maxUsageEventBytes > 262144) throw new Error('Invalid evaluation transport policy.');
  const expected = {glm: [131072, 131072, 0.0605, 0.4], google: [1048576, 65536, 0.25, 1.5], clef: [24576, 0, 0.038, 0]};
  for (const [key, values] of Object.entries(expected)) {
    const model = policy.models?.[key];
    if (!model || [model.contextWindow, model.maxOutputTokens, model.inputUsdPerMillion, model.outputUsdPerMillion].some((value, index) => value !== values[index])) throw new Error('Evaluation transport model metadata differs from the pinned profile.');
  }
  return policy;
}

// A second, independent upper-bound gate. Its allowances are NOT summed with
// the router ledger, which accounts for the same work at a different boundary.
export function createTransportGuard({directory, taskId, condition, policy, purpose = 'development', evidenceKind = 'scripted-offline', selectionId = null, fetchImpl = globalThis.fetch, auditPath, accountId = () => process.env.CLOUDFLARE_ACCOUNT_ID}) {
  validateTransportPolicy(policy);
  if (selectionId !== null && !/^[a-f0-9]{64}$/.test(selectionId)) throw new Error('Invalid transport selection identity.');
  if (!['development', 'heldout'].includes(purpose) || !['scripted-offline', 'provider'].includes(evidenceKind) || !['A', 'B', 'Best'].includes(condition) || typeof fetchImpl !== 'function' || !auditPath) throw new Error('Evaluation transport identity is missing.');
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
    const request = new Request(input, init);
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
    const account = accountId();
    const cloudflarePath = /^[a-fA-F0-9]{32}$/.test(account ?? '') ? `/client/v4/accounts/${account}/ai/` : null;
    let key;
    if (condition !== 'A' && cloudflarePath && url.hostname === 'api.cloudflare.com' &&
        url.pathname === cloudflarePath + 'v1/chat/completions' && body.model === '@cf/zai-org/glm-4.7-flash') key = 'glm';
    if (condition !== 'B' && url.hostname === 'generativelanguage.googleapis.com' &&
        /^\/v1beta\/models\/gemini-3\.1-flash-lite:(streamGenerateContent|generateContent)$/.test(url.pathname)) key = 'google';
    if (condition === 'Best' && cloudflarePath && url.hostname === 'api.cloudflare.com' &&
        url.pathname === cloudflarePath + 'run/@cf/cloudflare/clef-flash' && body.model === 'clef-flash') key = 'clef';
    if (!key) return denied('provider_or_model_not_allowed');
    // Only text prices are established. Never guess prices for image/audio data.
    const containsNonText = value => value && typeof value === 'object' && (Object.keys(value).some(k => ['inlineData', 'fileData', 'image_url', 'input_audio'].includes(k)) || Object.values(value).some(containsNonText));
    if (containsNonText(body)) return denied('nontext_prices_unknown');
    const model = policy.models[key];
    const cap = key === 'glm' ? body.max_tokens ?? body.max_completion_tokens : key === 'google' ? body.generationConfig?.maxOutputTokens : 0;
    if (cap !== undefined && (!integer(cap) || cap < (key === 'clef' ? 0 : 1) || cap > model.maxOutputTokens)) return denied('output_capacity_not_allowed');
    const allowance = (model.contextWindow * model.inputUsdPerMillion + model.maxOutputTokens * model.outputUsdPerMillion) / 1e6;
    const id = randomUUID();
    try { ledger.reserve(id, allowance, sessionId, true); }
    catch (error) { return denied(error instanceof SharedBudgetError ? error.code : 'ledger_error'); }
    const startedAtMs = Date.now();
    audit({kind: 'http_admitted', requestId: id, model: key, reservedUsd: allowance});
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
      const pause=ledger.pauseForQuota(key === 'google' ? 'google' : 'cloudflare-workers-ai', key,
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
      } else if (key === 'clef' && data.result?.usage) {
        const u = data.result.usage;
        if (!integer(u.input_tokens) || !integer(u.output_tokens)) { invalid = true; return; }
        next = {input: u.input_tokens, output: u.output_tokens, cache: 0, cacheReported: false};
        terminal = data.success === true;
      }
      if (data.candidates?.some(c => typeof c.finishReason === 'string') || data.choices?.some(c => c.finish_reason !== null && c.finish_reason !== undefined)) terminal = true;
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
      const trusted = validUsage && usage.cache === 0;
      if (!trusted) {
        audit({kind: 'http_unsettled', requestId: id, reason: !response.ok ? 'http_error' : usage?.cache ? 'cache_prices_unknown' : 'missing_or_invalid_usage'});
        return;
      }
      const usd = (usage.input * model.inputUsdPerMillion + usage.output * model.outputUsdPerMillion) / 1e6;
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
      if (call?.provider==='google' && call.id==='gemini-3.1-flash-lite' && condition!=='B') return 'google';
      if (call?.provider==='cloudflare-workers-ai' && call.id==='@cf/zai-org/glm-4.7-flash' && condition!=='A') return 'glm';
      if (call?.provider==='cloudflare-workers-ai' && call.id==='@cf/cloudflare/clef-flash' && condition==='Best') return 'clef';
      return null;
    });
    if (keys.some(key=>!key) || new Set(keys).size!==keys.length || keys.filter(key=>key!=='clef').length!==1) return reject('invalid_resume_calls');
    const before=ledger.snapshot();
    if (!before.pause || before.pause.id!==pauseId) return reject('pause_changed');
    if (before.requests + nextCalls.length > policy.maxHttpRequests) return reject('http_request_limit');
    const allowance=keys.reduce((sum,key)=>sum+(policy.models[key].contextWindow*policy.models[key].inputUsdPerMillion+
      policy.models[key].maxOutputTokens*policy.models[key].outputUsdPerMillion)/1e6,0);
    try { ledger.resumeQuota(pauseId,allowance); }
    catch(error) { return reject(error instanceof SharedBudgetError ? error.code : 'ledger_error'); }
    audit({kind:'http_quota_resumed',pauseId,nextCallModels:keys,nextAllowanceUsd:allowance,
      source:'explicit-user-availability-assertion; not a provider probe'});
  }
  return {fetch: guardedFetch, snapshot: () => ledger.snapshot(), resumeQuota};
}
