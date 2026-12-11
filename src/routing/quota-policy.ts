import type { SensitivePathPolicy } from "./policy.ts";

export interface QuotaCandidate {
  id: string;
  tier: "economy" | "higher";
  access: "free" | "paid" | "unknown";
  supportedEfforts?: readonly string[];
  quota: "available" | "exhausted" | "unknown";
  resetAt?: string;
}

const efforts = ["off", "minimal", "low", "medium", "high", "xhigh", "max"];

// Pure decision from verified snapshots supplied by a future provider adapter.
// This does not wait, infer quota availability, or call a provider.
export function evaluateQuota(
  policy: SensitivePathPolicy,
  sensitivePathSeen: boolean,
  candidates: readonly QuotaCandidate[],
  now = Date.now(),
) {
  const eligible = candidates.filter((candidate) => {
    if (candidate.access !== "free") return false;
    if (!sensitivePathSeen) return true;
    if (candidate.tier !== policy.sensitivePaths.minimumTier) return false;
    const minimum = efforts.indexOf(policy.sensitivePaths.minimumEffort);
    return candidate.supportedEfforts?.some((level) => efforts.indexOf(level) >= minimum) === true;
  });
  const available = eligible.filter((candidate) => candidate.quota === "available");
  if (available.length > 0) {
    return {
      action: "continue" as const,
      eligibleModelIds: available.map((candidate) => candidate.id),
      nextCheckAt: null,
      reason: "At least one free candidate meets the policy floor and is reported available. Normal routing checks still apply.",
    };
  }

  const resetTimes = eligible
    .filter((candidate) => candidate.quota === "exhausted" && candidate.resetAt)
    .map((candidate) => Date.parse(candidate.resetAt!))
    .filter((time) => Number.isFinite(time) && time > now);
  return {
    action: policy.quota.onExhaustion,
    eligibleModelIds: [],
    nextCheckAt: resetTimes.length > 0 ? new Date(Math.min(...resetTimes)).toISOString() : null,
    reason: sensitivePathSeen
      ? "Pause: no free candidate meeting the higher-tier and effort floors is confirmed available. Economy capacity cannot waive the floor."
      : "Pause: no eligible free candidate is confirmed available. Do not use paid fallback.",
  };
}
