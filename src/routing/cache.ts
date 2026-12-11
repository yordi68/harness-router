import { createHash } from "node:crypto";
import { reserveCallUsd, type PricedModel } from "./budget.ts";

export interface CacheProfile {
  provider: string;
  id: string;
  support: "unknown" | "supported" | "unavailable";
  readUsdPerMillion: number | null;
  writeUsdPerMillion: number | null;
  lifetimeSeconds: number | null;
  effortChangesPreserveCache: boolean | null;
}
export const modelKey = (model: { provider: string; id: string }) => JSON.stringify([model.provider, model.id]);
const price = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value >= 0;
const moneyOrNull = (value: number) => price(value) ? value : null;
const count = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) >= 0;
export function unknownCacheProfile(model: { provider: string; id: string }): CacheProfile {
  return { provider: model.provider, id: model.id, support: "unknown", readUsdPerMillion: null,
    writeUsdPerMillion: null, lifetimeSeconds: null, effortChangesPreserveCache: null };
}

export function loadCacheProfiles(value: unknown): Map<string, CacheProfile> {
  const root = value as { models?: Record<string, unknown>[] };
  if (!root || !Array.isArray(root.models)) throw new Error("Cache metadata requires a model list.");
  const profiles = new Map<string, CacheProfile>();
  for (const row of root.models) {
    if (!row || typeof row.provider !== "string" || !row.provider.trim() || typeof row.id !== "string" || !row.id.trim()) throw new Error("Invalid cache model reference.");
    const profile: CacheProfile = { provider: row.provider, id: row.id,
      support: (row.cacheSupport ?? "unknown") as CacheProfile["support"],
      readUsdPerMillion: (row.cacheReadUsdPerMillionTokensForOurAccess ?? null) as number | null,
      writeUsdPerMillion: (row.cacheWriteUsdPerMillionTokensForOurAccess ?? null) as number | null,
      lifetimeSeconds: (row.cacheLifetimeSeconds ?? null) as number | null,
      effortChangesPreserveCache: (row.effortChangesPreserveCache ?? null) as boolean | null };
    if (!["unknown", "supported", "unavailable"].includes(profile.support) ||
        [profile.readUsdPerMillion, profile.writeUsdPerMillion].some((v) => v !== null && !price(v)) ||
        (profile.lifetimeSeconds !== null && (!price(profile.lifetimeSeconds) || profile.lifetimeSeconds === 0)) ||
        (profile.effortChangesPreserveCache !== null && typeof profile.effortChangesPreserveCache !== "boolean") || profiles.has(modelKey(profile))) {
      throw new Error("Invalid or duplicate cache metadata; unknown values must stay null.");
    }
    profiles.set(modelKey(profile), profile);
  }
  return profiles;
}

function digest(messages: readonly unknown[]) {
  return createHash("sha256").update(JSON.stringify(messages)).digest("hex");
}
export interface CacheRequest {
  generation: number;
  modelKey: string;
  effort: string;
  requestedAtMs: number;
  messageCount: number;
  transcriptDigest: string;
  prefixTokensEstimate: number;
  outputTokensEstimate: number;
}
export interface CacheEvidence {
  state: "cold" | "eligible" | "unknown" | "unavailable";
  reason: string;
  generation: number;
  lastReset: string;
  elapsedMs: number | null;
  matchingPrefix: boolean;
  prefixTokensEstimate: number;
  reusableTokensEstimate: number;
  tokenBasis: "serialized-transcript-utf8-bytes-divided-by-four; uncalibrated";
}

// Local evidence only: eligibility is not a provider cache-hit guarantee.
// Keep digests/counts, never copied prompt, file, image or tool-result text.
export class CacheTracker {
  private generation = 0;
  private lastReset = "no_local_history";
  private last?: CacheRequest & { inputTokens: number; outputTokens: number };
  reset(reason: string) {
    this.last = undefined;
    this.generation += 1;
    this.lastReset = reason;
    return { generation: this.generation, reason };
  }
  capture(messages: readonly unknown[], model: { provider: string; id: string }, effort: string, nowMs: number): CacheRequest {
    return { generation: this.generation, modelKey: modelKey(model), effort, requestedAtMs: nowMs,
      messageCount: messages.length, transcriptDigest: digest(messages),
      prefixTokensEstimate: Math.ceil(Buffer.byteLength(JSON.stringify(messages), "utf8") / 4),
      outputTokensEstimate: this.last?.outputTokens ?? 1024 };
  }
  describe(messages: readonly unknown[], request: CacheRequest, profile: CacheProfile): CacheEvidence {
    const last = this.last;
    const elapsedMs = last ? request.requestedAtMs - last.requestedAtMs : null;
    const matchingPrefix = !!last && messages.length >= last.messageCount && digest(messages.slice(0, last.messageCount)) === last.transcriptDigest;
    const base = { generation: this.generation, lastReset: this.lastReset, elapsedMs, matchingPrefix,
      prefixTokensEstimate: request.prefixTokensEstimate, reusableTokensEstimate: 0,
      tokenBasis: "serialized-transcript-utf8-bytes-divided-by-four; uncalibrated" as const };
    const result = (state: CacheEvidence["state"], reason: string): CacheEvidence => ({ ...base, state, reason });
    if (profile.support === "unavailable") return result("unavailable", "cache_unavailable_for_configured_access");
    if (profile.support === "unknown") return result("unknown", "cache_support_unknown");
    if (!last) return result("cold", this.lastReset);
    if (last.modelKey !== request.modelKey) return result("cold", "different_physical_model");
    if (request.generation !== this.generation || last.generation !== this.generation) return result("cold", "cache_generation_changed");
    if (!Number.isFinite(request.requestedAtMs) || elapsedMs === null || elapsedMs < 0) return result("unknown", "clock_invalid_or_moved_backwards");
    if (!matchingPrefix) return result("cold", "transcript_prefix_changed");
    if (last.effort !== request.effort && profile.effortChangesPreserveCache !== true) return result("unknown", "effort_change_cache_behavior_unverified");
    if (profile.lifetimeSeconds === null) return result("unknown", "cache_lifetime_unknown");
    if (elapsedMs >= profile.lifetimeSeconds * 1000) return result("cold", "cache_lifetime_elapsed");
    return { ...result("eligible", "matching_prefix_within_configured_lifetime"),
      reusableTokensEstimate: Math.min(request.prefixTokensEstimate, last.inputTokens) };
  }
  observe(request: CacheRequest, usage: unknown, successful: boolean) {
    // An in-flight response from before compaction/tree navigation cannot
    // restore the prefix evidence invalidated by that event.
    if (request.generation !== this.generation) return { accepted: false, reason: "stale_cache_generation" };
    const u = usage as { input?: unknown; output?: unknown; cacheRead?: unknown; cacheWrite?: unknown } | undefined;
    if (!successful || !u || ![u.input, u.output, u.cacheRead, u.cacheWrite].every(count)) {
      const reset = this.reset(successful ? "usage_unknown_or_invalid" : "request_failed_or_aborted");
      return { accepted: false, reason: reset.reason, generation: reset.generation };
    }
    const inputTokens = Number(u.input) + Number(u.cacheRead) + Number(u.cacheWrite);
    if (!count(inputTokens) || !Number.isFinite(request.requestedAtMs)) {
      return { accepted: false, ...this.reset("input_count_or_clock_invalid") };
    }
    this.last = { ...request, inputTokens, outputTokens: Number(u.output) };
    return { accepted: true, source: "Pi-normalized usage; provider omission is not distinguishable from zero",
      uncachedInput: u.input, cacheRead: u.cacheRead, cacheWrite: u.cacheWrite, output: u.output };
  }
}

export function estimateCacheCall(model: PricedModel, evidence: CacheEvidence, profile: CacheProfile, outputTokens = 1024) {
  const inputTokens = evidence.prefixTokensEstimate;
  const ordinaryInputUsd = price(model.cost.input) ? moneyOrNull(inputTokens * model.cost.input / 1e6) : null;
  const outputCapacityUsd = count(model.maxTokens) && price(model.cost.output) ? moneyOrNull(model.maxTokens * model.cost.output / 1e6) : null;
  let cacheAwareInputUsd: number | null = null;
  let readTokensEstimate = 0, writeTokensEstimate = 0;
  if (profile.support === "unavailable") cacheAwareInputUsd = ordinaryInputUsd;
  else if (profile.support === "supported" && evidence.state !== "unknown" &&
      profile.readUsdPerMillion !== null && profile.writeUsdPerMillion !== null) {
    readTokensEstimate = evidence.state === "eligible" ? evidence.reusableTokensEstimate : 0;
    writeTokensEstimate = inputTokens - readTokensEstimate;
    cacheAwareInputUsd = moneyOrNull((readTokensEstimate * profile.readUsdPerMillion + writeTokensEstimate * profile.writeUsdPerMillion) / 1e6);
  }
  const outputTokensEstimate = count(outputTokens) && count(model.maxTokens) ? Math.min(outputTokens, model.maxTokens) : null;
  const outputEstimatedUsd = outputTokensEstimate !== null && price(model.cost.output) ? moneyOrNull(outputTokensEstimate * model.cost.output / 1e6) : null;
  return { model: { provider: model.provider, id: model.id }, cache: evidence,
    outputTokensEstimate, outputEstimatedUsd,
    nextCallEstimatedUsd: cacheAwareInputUsd !== null && outputEstimatedUsd !== null ? moneyOrNull(cacheAwareInputUsd + outputEstimatedUsd) : null,
    outputEstimateBasis: "last successful normalized output-token count, or 1024 initial tokens; capped by target output capacity; uncalibrated forecast",
    ordinaryInputUsd, cacheAwareInputUsd, outputCapacityUsd,
    totalWithOutputCapacityUsd: cacheAwareInputUsd !== null && outputCapacityUsd !== null ? moneyOrNull(cacheAwareInputUsd + outputCapacityUsd) : null,
    readTokensEstimate, writeTokensEstimate,
    basis: "heuristic prefix plus prior-output forecast; full output capacity shown separately; cache write includes premium; not a bill or guaranteed bound",
    assumptions: "matching transcript is a proxy for matching wire prefix; eligible prefix fully reused, remaining input fully written; cache block minimums unmodelled" };
}

// Budget at the largest known per-input-token rate, including cache writes.
// Unknown cache prices remain an estimate limitation, never an invented rate.
export function reserveCacheCallUsd(model: PricedModel, profile: CacheProfile) {
  const input = Math.max(model.cost.input, ...(profile.support === "supported"
    ? [profile.readUsdPerMillion, profile.writeUsdPerMillion].filter((v): v is number => v !== null) : []));
  return reserveCallUsd({ ...model, cost: { input, output: model.cost.output } });
}
export function reportedCacheUsageUsd(usage: unknown, model: PricedModel, profile: CacheProfile) {
  const u = usage as { input?: unknown; output?: unknown; cacheRead?: unknown; cacheWrite?: unknown } | undefined;
  if (!u || ![u.input, u.output, u.cacheRead, u.cacheWrite].every(count) || !price(model.cost.input) || !price(model.cost.output)) return undefined;
  const read = Number(u.cacheRead), write = Number(u.cacheWrite);
  if ((read > 0 || write > 0) && profile.support !== "supported") return undefined;
  if ((read > 0 && profile.readUsdPerMillion === null) || (write > 0 && profile.writeUsdPerMillion === null)) return undefined;
  const usd = (Number(u.input) * model.cost.input + read * (profile.readUsdPerMillion ?? 0) + write * (profile.writeUsdPerMillion ?? 0) + Number(u.output) * model.cost.output) / 1e6;
  return price(usd) ? usd : undefined;
}
