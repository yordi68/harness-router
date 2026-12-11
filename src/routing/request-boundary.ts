import { evaluateDispatchLimits, type DispatchContext } from "./dispatch-limits.ts";
import { evaluatePolicy, type SensitivePathPolicy } from "./policy.ts";
import { recommendRoute, type EffortState, type RunSignals, type RouteAdvice } from "./rules-engine.ts";

export const effortLevels = ["off", "minimal", "low", "medium", "high", "xhigh", "max"] as const;
export type EffortLevel = (typeof effortLevels)[number];

export function isEffortLevel(value: unknown): value is EffortLevel {
  return typeof value === "string" && effortLevels.some((level) => level === value);
}

// Pi-specific dispatch stays outside this function. Engines remain advisory.
export function chooseNextEffort(
  policy: SensitivePathPolicy,
  signals: RunSignals,
  effort: EffortState,
  tier: "economy" | "higher",
  sensitivePathSeen: boolean,
  context?: DispatchContext,
  engine: typeof recommendRoute = recommendRoute,
) {
  const engineAdvice = engine(signals, effort, policy.escalation.newFailuresBeforeStepUp, policy.cooldown.successfulTurnsBeforeStepDown);
  return applyRouteAdvice(policy, signals, effort, tier, sensitivePathSeen, context, engineAdvice);
}

export function applyRouteAdvice(
  policy: SensitivePathPolicy, signals: RunSignals, effort: EffortState,
  tier: "economy" | "higher", sensitivePathSeen: boolean,
  context: DispatchContext | undefined, engineAdvice: RouteAdvice,
) {
  const policyDecision = evaluatePolicy(policy, engineAdvice, sensitivePathSeen, tier, effort, signals);
  const dispatchLimits = evaluateDispatchLimits(policy, context);
  const advice = policyDecision.advice;
  const target = advice.suggestedEffort ?? effort.current;
  const blocked = !dispatchLimits.allowed || advice.nextStep === "change_model" || advice.nextStep === "await_model" ||
    !isEffortLevel(target) || !effort.supported.includes(target);
  return {
    engineAdvice,
    policyDecision,
    dispatchLimits,
    effort: !blocked && isEffortLevel(target) ? target : undefined,
    reason: blocked
      ? `Request not sent: ${!dispatchLimits.allowed ? dispatchLimits.reason : advice.reason} This single-model adapter cannot resolve another physical model; production switching is handled by model-selection.ts.`
      : advice.reason,
  };
}
