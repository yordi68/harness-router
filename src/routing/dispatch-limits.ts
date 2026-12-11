import { validUsd } from "./budget.ts";
import type { SensitivePathPolicy } from "./policy.ts";

export interface DispatchContext {
  model: { provider: string; id: string };
  budget: { usedUsd: number | undefined; nextCallReservedUsd: number | undefined };
}

// All request choices, including mandatory escalation, pass this final gate.
export function evaluateDispatchLimits(policy: SensitivePathPolicy, context?: DispatchContext) {
  if (!context || !policy.allowedModels.some((model) =>
    model.provider === context.model.provider && model.id === context.model.id)) {
    return { allowed: false, rule: "model_not_allowed", reason: "The physical model is missing or not in policy's allowed-model list." };
  }
  const { usedUsd, nextCallReservedUsd } = context.budget;
  if (!validUsd(usedUsd) || !validUsd(nextCallReservedUsd)) {
    return { allowed: false, rule: "budget_unknown", reason: "Cannot verify the remaining task budget; resolve usage and price information before dispatch." };
  }
  if (usedUsd + nextCallReservedUsd > policy.budget.maxEstimatedUsdPerTask) {
    return { allowed: false, rule: "task_budget_limit", reason: `Pause: estimated spending/reservations ${usedUsd} USD plus next-call allowance ${nextCallReservedUsd} USD exceeds the ${policy.budget.maxEstimatedUsdPerTask} USD task ceiling. Escalation cannot waive this limit.` };
  }
  return { allowed: true, rule: "dispatch_limits_passed", reason: "The model is allowed and the next-call allowance fits within the task budget." };
}
