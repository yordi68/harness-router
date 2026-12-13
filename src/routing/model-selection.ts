import { evaluateSwitchPolicy, type SwitchForecasts } from "./switch-policy.ts";
import { reserveCallUsd, type PricedModel } from "./budget.ts";
import { evaluateDispatchLimits } from "./dispatch-limits.ts";
import { evaluatePolicy, type SensitivePathPolicy } from "./policy.ts";
import { isEffortLevel } from "./request-boundary.ts";
import type { EffortState, RouteAdvice, RunSignals } from "./rules-engine.ts";

export interface CodingChoice {
  provider: string;
  model: string;
  tier: "economy" | "higher";
  initialEffort: string;
  defaultEffort?: string;
  allowedEfforts?: string[];
}
export interface RoutingSettings extends CodingChoice { candidates: CodingChoice[] }

export function validateRoutingSettings(value: unknown): RoutingSettings {
  const r = value as CodingChoice & { candidates?: CodingChoice[] };
  const valid = (m: CodingChoice) => m && typeof m.provider === "string" && m.provider.trim() &&
    typeof m.model === "string" && m.model.trim() && ["economy", "higher"].includes(m.tier) && isEffortLevel(m.initialEffort) &&
    (m.defaultEffort === undefined || (isEffortLevel(m.defaultEffort) &&
      (m.allowedEfforts === undefined || m.allowedEfforts.includes(m.defaultEffort)))) &&
    (m.allowedEfforts === undefined || (Array.isArray(m.allowedEfforts) && m.allowedEfforts.length > 0 &&
      m.allowedEfforts.every(isEffortLevel) && new Set(m.allowedEfforts).size === m.allowedEfforts.length &&
      m.allowedEfforts.includes(m.initialEffort)));
  if (!valid(r)) throw new Error("Invalid starting physical-model configuration.");
  const candidates = r.candidates ?? [r];
  if (!Array.isArray(candidates) || !candidates.length || !candidates.every(valid) ||
      new Set(candidates.map((c) => JSON.stringify([c.provider, c.model]))).size !== candidates.length) {
    throw new Error("Invalid or duplicate physical-model candidates.");
  }
  const initial = candidates.find((c) => c.provider === r.provider && c.model === r.model);
  if (!initial || initial.tier !== r.tier || initial.initialEffort !== r.initialEffort ||
      JSON.stringify(initial.allowedEfforts) !== JSON.stringify(r.allowedEfforts)) {
    throw new Error("Starting model must agree with its candidate definition.");
  }
  return { ...r, candidates };
}

export interface AvailableCodingModel<M extends PricedModel = PricedModel> {
  config: CodingChoice;
  model: M;
  supported: readonly string[];
  // Credential readiness only, not a claim of remaining quota.
  ready: boolean;
}

// Configuration can narrow Pi's advertised controls, never invent controls.
export function allowedEfforts(config: CodingChoice, supported: readonly string[]) {
  return supported.filter((level) => !config.allowedEfforts || config.allowedEfforts.includes(level));
}

export function selectPhysicalModel<M extends PricedModel>(
  policy: SensitivePathPolicy, signals: RunSignals, current: AvailableCodingModel<M>,
  effort: EffortState, sensitive: boolean, advice: RouteAdvice,
  candidates: readonly AvailableCodingModel<M>[], usedUsd: number | undefined,
  forecast?: (model: M, targetEffort: string) => SwitchForecasts["stay"],
  reservationMultiplier: 1 | 2 = 1,
  reservationPrice: (model: M) => number | undefined = reserveCallUsd,
) {
  const policyDecision = evaluatePolicy(policy, advice, sensitive, current.config.tier, effort, signals);
  const requestedSwitch = policyDecision.advice.nextStep === "change_model";
  const mandatory = sensitive || policyDecision.rules.includes("workspace_action_escalation") ||
    policyDecision.rules.includes("settle_test_failure_escalation") ||
    policyDecision.rules.includes("test_failure_after_edit_escalation") ||
    (signals.testFailuresInWindow ?? signals.testFailureStreak) >= policy.escalation.newFailuresBeforeStepUp ||
    (signals.toolFailuresInWindow ?? signals.toolFailureStreak) >= policy.escalation.newFailuresBeforeStepUp;
  const fullAllowance = (model: M) => { const usd = reservationPrice(model); return usd === undefined ? undefined : usd * reservationMultiplier; };
  const stayReservedUsd = fullAllowance(current.model);
  const considered: { provider: string; model: string; allowed: boolean; rule: string; reservedUsd?: number;
    switchPolicy?: ReturnType<typeof evaluateSwitchPolicy>; cacheForecasts?: SwitchForecasts }[] = [];
  let lastSwitchPolicy: ReturnType<typeof evaluateSwitchPolicy> | undefined;
  function choose(candidate: AvailableCodingModel<M>, switching: boolean, fallback = false) {
    const levels = allowedEfforts(candidate.config, candidate.supported);
    // A stronger target starts a new effort window; only recheck its floors.
    const preferredTarget = switching && mandatory
      ? candidate.config.defaultEffort ?? candidate.config.initialEffort
      : switching ? candidate.config.initialEffort : effort.current;
    const checkedTarget = switching
      ? evaluatePolicy(policy, { action: "stay", nextStep: "none", reason: "Check target floor." }, sensitive, candidate.config.tier,
          { current: preferredTarget, supported: levels })
      : fallback ? evaluatePolicy(policy, { action: "stay", nextStep: "none",
          reason: lastSwitchPolicy?.reason ?? "No permitted optional switch; keep this model." }, sensitive, candidate.config.tier,
          { current: effort.current, supported: levels }, signals)
      : policyDecision;
    const target = [checkedTarget.advice.suggestedEffort, preferredTarget]
      .find((value): value is string => !!value && levels.includes(value)) ?? levels[0];
    const reservedUsd = fullAllowance(candidate.model);
    const limits = evaluateDispatchLimits(policy, { model: candidate.model, budget: { usedUsd, nextCallReservedUsd: reservedUsd } });
    const controlsResolved = !["await_model", "change_model"].includes(checkedTarget.advice.nextStep) && isEffortLevel(target) && levels.includes(target);
    const cacheForecasts = switching && forecast ? { stay: forecast(current.model, effort.current), switch: forecast(candidate.model, target) } : undefined;
    const switchingRule = switching ? evaluateSwitchPolicy(policy, mandatory, cacheForecasts) : undefined;
    if (switchingRule) lastSwitchPolicy = switchingRule;
    const allowed = candidate.ready && limits.allowed && controlsResolved && (switchingRule?.allowed ?? true);
    considered.push({ provider: candidate.model.provider, model: candidate.model.id, allowed, reservedUsd,
      rule: !candidate.ready ? "credentials_unavailable" : !limits.allowed ? limits.rule : !controlsResolved ? "effort_or_floor_unresolved"
        : switchingRule?.allowed === false ? switchingRule.rule : "dispatch_limits_passed", switchPolicy: switchingRule, cacheForecasts });
    if (!allowed) return undefined;
    return { model: candidate.model, config: candidate.config, effort: target, switched: switching,
      policyDecision, targetPolicy: checkedTarget, switchPolicy: switchingRule ?? (fallback ? lastSwitchPolicy : undefined), dispatchLimits: limits,
      budget: { usedUsd, nextCallReservedUsd: reservedUsd }, considered,
      estimates: { basis: "full-capacity-catalog-allowance", cacheState: "see-cache-forecasts", stayReservedUsd, switchReservedUsd: switching ? reservedUsd : null },
      reason: switching ? `${policyDecision.advice.reason} ${switchingRule?.reason} Select ${candidate.model.provider}/${candidate.model.id} at ${target}. ${checkedTarget.advice.reason}`
        : fallback ? `${lastSwitchPolicy?.reason ?? "No permitted discretionary switch is available."} ${checkedTarget.advice.reason}` : policyDecision.advice.reason };
  }
  const choices = requestedSwitch ? candidates.filter(c => current.config.tier === "economy" && c.config.tier === "higher") : [current];
  for (const candidate of choices) {
    const choice = choose(candidate, requestedSwitch);
    if (choice) return choice;
  }
  if (requestedSwitch && !mandatory) {
    const stay = choose(current, false, true);
    if (stay) return stay;
  }
  return { model: undefined, config: undefined, effort: undefined, switched: false, policyDecision,
    targetPolicy: undefined, switchPolicy: lastSwitchPolicy, dispatchLimits: undefined,
    budget: { usedUsd, nextCallReservedUsd: undefined }, considered,
    estimates: { basis: "full-capacity-catalog-allowance", cacheState: "see-cache-forecasts", stayReservedUsd, switchReservedUsd: null },
    reason: `Request paused: ${policyDecision.advice.reason} No configured, credential-ready model meets the required tier, effort and estimated task budget. No downgrade or paid fallback.` };
}
