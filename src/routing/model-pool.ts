import type { PricedModel } from "./budget.ts";
import { loadCacheProfiles } from "./cache.ts";
import { validateRoutingSettings } from "./model-selection.ts";
import { validatePolicy } from "./policy.ts";
import { validateReportingSettings } from "./reporting.ts";

// Only named profiles are accepted. A misspelling must not silently send
// task data to the default providers. Never use an environment value as a path.
export function loadModelPool(name: string | undefined, read: (file: string) => unknown, allowOpenAI?: string) {
  const base = validatePolicy(read("policy.json"));
  const reporting = validateReportingSettings(read("reporting.json"));
  if (!name || name === "cloudflare-google") return {
    name: "cloudflare-google" as const, policy: base, reporting,
    routing: validateRoutingSettings(read("request-routing.json")),
    cacheProfiles: loadCacheProfiles(read("models.json")), openaiMaxOutputTokens: undefined,
  };
  if (name !== "google-openai" && name !== "openai-mini") throw new Error("Unknown ROUTER_MODEL_POOL.");
  if (allowOpenAI !== "1") throw new Error("This model pool requires explicit ROUTER_ALLOW_OPENAI_API=1.");
  const openaiOnly = name === "openai-mini";
  const profile = read(openaiOnly ? "openai-mini.json" : "google-openai.json") as {
    policyVersion: string; earlyEvidenceToolWindow: number; maxEstimatedUsdPerTask: number; allowedModels: unknown; candidates: unknown[]; openaiMaxOutputTokens: number;
  };
  const policy = validatePolicy({ ...base, version: profile.policyVersion,
    escalation: { ...base.escalation, earlyEvidenceToolWindow: profile.earlyEvidenceToolWindow },
    budget: { ...base.budget, maxEstimatedUsdPerTask: profile.maxEstimatedUsdPerTask },
    allowedModels: profile.allowedModels, allowedDecisionModels: [] });
  const routing = validateRoutingSettings({ ...profile.candidates[0] as object, candidates: profile.candidates });
  const [economy, higher] = routing.candidates;
  if (routing.candidates.length !== 2 ||
      economy.provider !== (openaiOnly ? "openai" : "google") ||
      economy.model !== (openaiOnly ? "gpt-4o-mini" : "gemini-3.1-flash-lite") ||
      (openaiOnly && (economy.initialEffort !== "off" || economy.allowedEfforts?.length !== 1)) ||
      economy.tier !== "economy" || higher.provider !== "openai" || higher.model !== "gpt-5.4-mini" ||
      higher.tier !== "higher" || profile.openaiMaxOutputTokens !== 16384 || profile.maxEstimatedUsdPerTask !== 1 ||
      policy.allowedModels.length !== 2 || !routing.candidates.every(c =>
        policy.allowedModels.some(m => m.provider === c.provider && m.id === c.model))) {
    throw new Error("Inconsistent model pool or allowlist.");
  }
  return {
    name, policy, routing, cacheProfiles: loadCacheProfiles(profile), openaiMaxOutputTokens: profile.openaiMaxOutputTokens,
    reporting: { ...reporting, baselineModel: { provider: higher.provider, id: higher.model } },
  };
}

// Use the same reduced capacity for both dispatch and reservation. Do not
// mutate the shared registry. The account-login path ignores output caps.
export function boundedModel<M extends PricedModel & { api: string }>(model: M, limit?: number): M {
  if (!limit || model.provider !== "openai") return model;
  if (model.api !== "openai-responses" || !["gpt-4o-mini", "gpt-5.4-mini"].includes(model.id)) {
    throw new Error("Output cap requires the configured OpenAI Responses model.");
  }
  return { ...model, maxTokens: Math.min(model.maxTokens, limit) };
}

export function capResponsesPayload(payload: unknown, limit: number) {
  const body = payload as { max_output_tokens?: number };
  const supplied = body.max_output_tokens;
  if (supplied !== undefined && (!Number.isSafeInteger(supplied) || supplied < 16)) {
    throw new Error("Invalid OpenAI Responses output cap.");
  }
  return { ...body, max_output_tokens: Math.min(limit, supplied ?? limit) };
}

// Pi's available list includes stored API keys and keys resolved from the
// environment. OAuth sign-in cannot enforce the wire limit and is excluded.
export function codingAuthReady<M extends PricedModel>(
  model: M, available: readonly { provider: string; id: string }[],
  isUsingOAuth: (model: M) => boolean, env: NodeJS.ProcessEnv,
) {
  if (!available.some(m => m.provider === model.provider && m.id === model.id)) return false;
  return model.provider !== "openai" || (env.ROUTER_ALLOW_OPENAI_API === "1" && !isUsingOAuth(model));
}
