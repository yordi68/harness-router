import { appendFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { SharedBudget, SharedBudgetError } from '../src/routing/shared-budget.ts';
const audit = (data) => appendFileSync('/tmp/pool-http.jsonl', JSON.stringify(data)+'\n', {mode:0o600});
audit({kind:'guard_loaded'});
// Explicit live-check preload: cap the real HTTP boundary, including SDK retries.
let originalFetch;
let ledger;
const sessionId = randomUUID();
const seen = new Set();
const guardedFetch = async (input, init) => {
  const request = new Request(input, init);
  const url = new URL(request.url);
  const body = await request.clone().text();
  const data = JSON.parse(body);
  const cloudflare = url.hostname === 'api.cloudflare.com' && url.pathname === `/client/v4/accounts/${process.env.CLOUDFLARE_ACCOUNT_ID}/ai/v1/chat/completions` && data.model === '@cf/zai-org/glm-4.7-flash';
  const google = url.hostname === 'generativelanguage.googleapis.com' && url.pathname.includes('/models/gemini-3.1-flash-lite:streamGenerateContent');
  const allowance = cloudflare ? 0.061 : 0.37; // Rounded-up full catalog capacities, not token forecasts.
  const cap = cloudflare ? data.max_tokens ?? data.max_completion_tokens : data.generationConfig?.maxOutputTokens;
  const key = url.pathname + body;
  if ((!cloudflare && !google) || request.method !== 'POST' || body.length > 24000 ||
      !Number.isInteger(cap) || cap < 1 || cap > 2048 || seen.has(key) || Number(request.headers.get('x-stainless-retry-count') ?? 0) > 0) {
    audit({kind:'http_denied', reason:'request_shape_or_duplicate', knownProvider:cloudflare || google, cap:cap ?? null});
    throw new Error('Live-check HTTP boundary denied request; no fallback.');
  }
  if (!ledger || globalThis.fetch !== guardedFetch) throw new Error('HTTP guard is not installed.');
  try { ledger.reserve(randomUUID(), allowance, sessionId, true); }
  catch (error) {
    audit({kind:'http_denied',reason:error instanceof SharedBudgetError ? error.code : 'ledger_error'});
    throw new Error('Live-check HTTP boundary denied request; shared limit or ledger unavailable.');
  }
  const snapshot = ledger.snapshot();
  const attempts = snapshot.requests;
  const retainedUsd = snapshot.usedUsd;
  seen.add(key);
  // Never log URL, headers, request body, or provider error text.
  audit({kind:'http_attempt', attempt:attempts, provider:cloudflare?'cloudflare-workers-ai':'google', maxOutputTokens:cap, bodyCharacters:body.length, retainedFullCapacityAllowanceUsd:retainedUsd});
  const response = await originalFetch(request, {signal:AbortSignal.any([request.signal, AbortSignal.timeout(45000)]), redirect:'error'});
  audit({kind:'http_status', attempt:attempts, status:response.status});
  return response;
};

// Pi installs its own fetch at startup; install after that during session_start.
globalThis[Symbol.for('pool-live.install-guard')] = () => {
  if (!process.env.ROUTER_TASK_ID || !process.env.ROUTER_BUDGET_DIR) throw new Error('HTTP guard requires shared task identity and durable budget directory.');
  ledger ??= new SharedBudget(process.env.ROUTER_BUDGET_DIR, process.env.ROUTER_TASK_ID + ':http', 0.5, 3);
  if (globalThis.fetch !== guardedFetch) originalFetch = globalThis.fetch;
  globalThis.fetch = guardedFetch;
  audit({kind:'guard_installed'});
};
