import type { SensitivePathPolicy } from "./policy.ts";
import type { estimateCacheCall } from "./cache.ts";
export interface SwitchForecasts { stay: ReturnType<typeof estimateCacheCall>; switch: ReturnType<typeof estimateCacheCall> }
export function evaluateSwitchPolicy(policy: SensitivePathPolicy, mandatory: boolean, forecasts?: SwitchForecasts) {
  const stayUsd = forecasts?.stay.nextCallEstimatedUsd ?? null;
  const switchUsd = forecasts?.switch.nextCallEstimatedUsd ?? null;
  const known = stayUsd !== null && switchUsd !== null && [stayUsd, switchUsd].every(v=>Number.isFinite(v) && v >= 0);
  const differenceUsd = known ? switchUsd! - stayUsd! : null;
  const common = { mandatory, stayEstimatedUsd: stayUsd, switchEstimatedUsd: switchUsd, differenceUsd,
    cacheState: forecasts?.stay.cache.state ?? "unknown" };
  // Quality floors and observed repeated failures can require a costlier model.
  // They still pass the independent full-capacity budget/allowlist gate.
  if (mandatory) return { ...common, allowed: true, rule: "mandatory_escalation_budgeted",
    reason: "Sensitive work or repeated failures require this escalation. Cache forecasts do not weaken that requirement; the full-capacity shared budget must permit it." };
  if (!known) return { ...common, allowed: false, rule: "no_switch_unknown_cache_cost",
    reason: "Keep this model: discretionary switches require known stay/switch cache costs. Unknown prices or cache state cannot justify an extra call cost." };
  if (switchUsd! > stayUsd! * policy.switching.maxDiscretionaryNextCallCostRatio ||
      stayUsd! - switchUsd! < policy.switching.minimumEstimatedSavingUsd) {
    return { ...common, allowed: false, rule: "no_switch_next_call_more_expensive",
      reason: "Keep this model: the next-call switch forecast fails the policy cost ratio or minimum saving, including any cold-cache write premium." };
  }
  return { ...common, allowed: true, rule: "discretionary_switch_economics_passed",
    reason: "Known cache-adjusted next-call forecasts meet the policy cost ratio and minimum saving. Forecasts are not a bill or a cost guarantee." };
}
export function latencyObservation(startedAtMs: number, completedAtMs: number, targetMs: number) {
  const elapsedMs = Number.isFinite(startedAtMs) && Number.isFinite(completedAtMs) && completedAtMs >= startedAtMs ? completedAtMs - startedAtMs : null;
  return { elapsedMs, targetMs, met: elapsedMs === null ? null : elapsedMs <= targetMs,
    basis: "routing-start-to-correlated-message-end; includes routing and provider preparation; not pure HTTP latency",
    action: "record-only; target does not relax floors or override the task budget" };
}
