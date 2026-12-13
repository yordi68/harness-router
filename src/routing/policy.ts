import { posix } from "node:path";
import { maxEarlyEvidenceToolWindow } from "./session-state.ts";
import type { EffortState, RouteAdvice, RunSignals } from "./rules-engine.ts";

const effortOrder = ["off", "minimal", "low", "medium", "high", "xhigh", "max"];

export interface SensitivePathPolicy {
  version: string;
  lifecycle: { signalScope: "all-session-chronology"; preserveFailuresAcrossNavigation: true; freshness: { maxFiles: number; maxBytes: number; ignoredDirectories: string[]; ignoredFiles: string[] } };
  switching: { unknownCacheEconomics: "deny-discretionary"; maxDiscretionaryNextCallCostRatio: number; minimumEstimatedSavingUsd: number; mandatoryEscalation: "allow-only-with-full-capacity-budget"; allowModelDowngrades: false };
  latency: { targetMsPerCall: number; scope: "ordinary-routed-agent-calls"; onMiss: "record-only" };
  retries: { maxProviderAttemptsPerDecision: number; reserveEachAttempt: true; onExhaustion: "abort-run" };
  subtasks: { mode: "read-only"; maxRequests: number; maxOutputTokens: number; timeoutMs: number; maxSpecBytes: number };
  escalation: { newFailuresBeforeStepUp: number; allowEarlyEscalation: boolean; earlyEvidenceToolWindow?: number };
  cooldown: { successfulTurnsBeforeStepDown: number };
  allowedModels: { provider: string; id: string }[];
  allowedDecisionModels: { provider: string; id: string }[];
  budget: { maxEstimatedUsdPerTask: number; basis: "published-catalog-estimate" };
  quota: {
    onExhaustion: "pause";
    allowPaidFallback: false;
    allowBelowFloor: false;
    resumeRequiresAvailabilityAssertion: true;
    honorRetryAfter: true;
  };
  sensitivePaths: {
    directoryNames: string[];
    minimumTier: "higher";
    minimumEffort: "low" | "medium" | "high";
    keepForTask: true;
  };
}

export function validatePolicy(value: unknown): SensitivePathPolicy {
  const p = value as SensitivePathPolicy;
  if (
    !p || typeof p.version !== "string" || !p.version ||
    !Array.isArray(p.sensitivePaths?.directoryNames) ||
    p.sensitivePaths.directoryNames.length === 0 ||
    !p.sensitivePaths.directoryNames.every((name) => typeof name === "string" && /^[a-zA-Z0-9_-]+$/.test(name)) ||
    p.sensitivePaths.minimumTier !== "higher" ||
    !["low", "medium", "high"].includes(p.sensitivePaths.minimumEffort) ||
    p.sensitivePaths.keepForTask !== true
  ) throw new Error("Invalid sensitive-path policy; expected directory names and a persistent higher-tier floor.");
  if (
    p.quota?.onExhaustion !== "pause" ||
    p.quota.allowPaidFallback !== false ||
    p.quota.allowBelowFloor !== false || p.quota.resumeRequiresAvailabilityAssertion !== true || p.quota.honorRetryAfter !== true
  ) throw new Error("Quota policy must pause without paid fallback or relaxing the floor.");
  if (!Number.isSafeInteger(p.escalation?.newFailuresBeforeStepUp) ||
      p.escalation.newFailuresBeforeStepUp < 1) {
    throw new Error("Escalation threshold must be a positive safe integer.");
  }
  if (!Number.isSafeInteger(p.cooldown?.successfulTurnsBeforeStepDown) || p.cooldown.successfulTurnsBeforeStepDown < 1) {
    throw new Error("Cooldown threshold must be a positive safe integer.");
  }
  const evidenceWindow = p.escalation.earlyEvidenceToolWindow;
  if (evidenceWindow !== undefined && (!Number.isSafeInteger(evidenceWindow) ||
      evidenceWindow < 2 || evidenceWindow > maxEarlyEvidenceToolWindow)) {
    throw new Error("Early evidence requires a bounded tool window.");
  }
  if (typeof p.escalation.allowEarlyEscalation !== "boolean") throw new Error("Early escalation must be explicitly enabled or disabled.");
  if (!Array.isArray(p.allowedModels) || p.allowedModels.length === 0 ||
      !p.allowedModels.every((m) => m && typeof m.provider === "string" && m.provider.trim() && typeof m.id === "string" && m.id.trim())) {
    throw new Error("Policy requires an explicit allowed-model list.");
  }
  if (!Array.isArray(p.allowedDecisionModels) || !p.allowedDecisionModels.every((m) => m &&
      typeof m.provider === "string" && m.provider.trim() && typeof m.id === "string" && m.id.trim())) {
    throw new Error("Policy requires an explicit decision-model allowlist (which may be empty).");
  }
  if (typeof p.budget?.maxEstimatedUsdPerTask !== "number" || !Number.isFinite(p.budget.maxEstimatedUsdPerTask) ||
      p.budget.maxEstimatedUsdPerTask <= 0 || p.budget.basis !== "published-catalog-estimate") {
    throw new Error("Policy requires a positive finite estimated task budget.");
  }
  if (p.subtasks?.mode !== "read-only" ||
      !Number.isSafeInteger(p.subtasks.maxRequests) || p.subtasks.maxRequests < 1 || p.subtasks.maxRequests > 10 ||
      !Number.isSafeInteger(p.subtasks.maxOutputTokens) || p.subtasks.maxOutputTokens < 128 || p.subtasks.maxOutputTokens > 8192 ||
      !Number.isSafeInteger(p.subtasks.timeoutMs) || p.subtasks.timeoutMs < 1000 || p.subtasks.timeoutMs > 120000 ||
      !Number.isSafeInteger(p.subtasks.maxSpecBytes) || p.subtasks.maxSpecBytes < 256 || p.subtasks.maxSpecBytes > 16384) {
    throw new Error("Sub-tasks require bounded read-only execution and a bounded written specification.");
  }
  if (p.switching?.unknownCacheEconomics !== "deny-discretionary" || p.switching.mandatoryEscalation !== "allow-only-with-full-capacity-budget" || p.switching.allowModelDowngrades !== false ||
      !Number.isFinite(p.switching.maxDiscretionaryNextCallCostRatio) || p.switching.maxDiscretionaryNextCallCostRatio < 0 || p.switching.maxDiscretionaryNextCallCostRatio > 1 ||
      !Number.isFinite(p.switching.minimumEstimatedSavingUsd) || p.switching.minimumEstimatedSavingUsd < 0) throw new Error("Switch policy requires conservative discretionary economics, mandatory budget gates and no model downgrades.");
  if (!Number.isSafeInteger(p.latency?.targetMsPerCall) || p.latency.targetMsPerCall < 1 || p.latency.scope !== "ordinary-routed-agent-calls" || p.latency.onMiss !== "record-only") throw new Error("Latency requires an explicit positive target and record-only scope.");
  if (!Number.isSafeInteger(p.retries?.maxProviderAttemptsPerDecision) || p.retries.maxProviderAttemptsPerDecision < 1 ||
      p.retries.maxProviderAttemptsPerDecision > 5 || p.retries.reserveEachAttempt !== true || p.retries.onExhaustion !== "abort-run") {
    throw new Error("Retries require a bounded attempt count, per-attempt reservation and an explicit run abort.");
  }
  const f = p.lifecycle?.freshness;
  if (p.lifecycle?.signalScope !== "all-session-chronology" || p.lifecycle.preserveFailuresAcrossNavigation !== true || !f ||
      !Number.isSafeInteger(f.maxFiles) || f.maxFiles < 1 || f.maxFiles > 10000 || !Number.isSafeInteger(f.maxBytes) || f.maxBytes < 1 || f.maxBytes > 67108864 ||
      !Array.isArray(f.ignoredDirectories) || !Array.isArray(f.ignoredFiles) || ![...f.ignoredDirectories,...f.ignoredFiles].every(name=>typeof name === "string" && /^[a-zA-Z0-9_.-]+$/.test(name) && name !== "." && name !== "..")) throw new Error("Lifecycle policy must preserve chronology and bound work-tree revision checks.");
  return p;
}

export function sensitiveDirectory(path: string, policy: SensitivePathPolicy): string | undefined {
  const parts = posix.normalize(path.replaceAll("\\", "/")).split("/");
  return parts.find((part) => policy.sensitivePaths.directoryNames.includes(part));
}

function applySensitiveFloor(
  policy: SensitivePathPolicy,
  advice: RouteAdvice,
  sensitivePathSeen: boolean,
  currentTier?: "economy" | "higher",
  effort?: EffortState,
) {
  if (!sensitivePathSeen) {
    return { rule: "default_floor", minimumTier: "economy", minimumEffort: undefined, advice } as const;
  }
  const floor = {
    rule: "sensitive_path_floor",
    minimumTier: policy.sensitivePaths.minimumTier,
    minimumEffort: policy.sensitivePaths.minimumEffort,
  } as const;
  if (currentTier !== "higher") {
    return {
      ...floor,
      advice: {
        action: "step_up",
        nextStep: currentTier === "economy" ? "change_model" : "await_model",
        reason: `This task touched a sensitive path. Policy requires the higher tier and at least ${floor.minimumEffort} effort for the rest of the task.`,
      } satisfies RouteAdvice,
    } as const;
  }
  if (!effort || !effort.supported.includes(effort.current)) {
    return {
      ...floor,
      advice: {
        action: "step_up", nextStep: "await_model",
        reason: "Cannot verify the sensitive-work effort floor without current effort and model capabilities.",
      } satisfies RouteAdvice,
    } as const;
  }
  const minimumIndex = effortOrder.indexOf(floor.minimumEffort);
  const supportedFloor = effort.supported
    .filter((level) => effortOrder.indexOf(level) >= minimumIndex)
    .sort((a, b) => effortOrder.indexOf(a) - effortOrder.indexOf(b))[0];
  if (!supportedFloor) {
    return {
      ...floor,
      advice: {
        action: "step_up", nextStep: "change_model",
        reason: "This model has no supported effort level that meets the sensitive-work floor.",
      } satisfies RouteAdvice,
    } as const;
  }
  if (effortOrder.indexOf(effort.current) < minimumIndex) {
    return {
      ...floor,
      advice: {
        action: "step_up", nextStep: "increase_effort", suggestedEffort: supportedFloor,
        reason: `Sensitive work requires at least ${floor.minimumEffort} effort. Use supported level ${supportedFloor}.`,
      } satisfies RouteAdvice,
    } as const;
  }
  if (advice.nextStep === "increase_effort" || advice.nextStep === "decrease_effort") {
    if (!advice.suggestedEffort || !effort.supported.includes(advice.suggestedEffort)) {
      return {
        ...floor,
        advice: {
          action: "stay", nextStep: "await_model",
          reason: "The engine suggested an unsupported effort; resolve model capabilities before changing effort.",
        } satisfies RouteAdvice,
      } as const;
    }
    if (effortOrder.indexOf(advice.suggestedEffort) < minimumIndex) {
      const atFloor = effort.current === supportedFloor;
      return {
        ...floor,
        advice: {
          action: atFloor ? "stay" : "step_down",
          nextStep: atFloor ? "none" : "decrease_effort",
          suggestedEffort: supportedFloor,
          reason: `Policy limits this decrease to ${supportedFloor}; sensitive work must not go below ${floor.minimumEffort}.`,
        } satisfies RouteAdvice,
      } as const;
    }
  }
  return { ...floor, advice } as const;
}

// Engines may request a decrease, but policy owns its evidence and size.
function applyCooldown(policy: SensitivePathPolicy, advice: RouteAdvice, effort?: EffortState, signals?: RunSignals) {
  const currentIndex = effort ? effort.supported.indexOf(effort.current) : -1;
  const lowerTarget = effort && advice.suggestedEffort !== undefined &&
    effortOrder.indexOf(advice.suggestedEffort) >= 0 &&
    effortOrder.indexOf(advice.suggestedEffort) < effortOrder.indexOf(effort.current);
  if (advice.action !== "step_down" && advice.nextStep !== "decrease_effort" && !lowerTarget) return undefined;
  const threshold = policy.cooldown.successfulTurnsBeforeStepDown;
  const turns = signals?.successfulTurns;
  const ready = typeof turns === "number" && Number.isSafeInteger(turns) && turns >= threshold && signals?.latestTestPassed === true &&
    (signals.testFailuresInWindow ?? signals.testFailureStreak) === 0 &&
    (signals.toolFailuresInWindow ?? signals.toolFailureStreak) === 0;
  if (!ready) return {
    rule: "cooldown_not_ready",
    advice: { action: "stay", nextStep: "none",
      reason: `Policy requires ${threshold} consecutive successful turns, fresh passing recognized tests and no outstanding failures before decreasing effort.` } satisfies RouteAdvice,
  };
  if (!effort || currentIndex < 0) return {
    rule: "cooldown_unresolved",
    advice: { action: "stay", nextStep: "await_model",
      reason: "Resolve current effort and supported levels before a policy-approved decrease." } satisfies RouteAdvice,
  };
  if (advice.nextStep === "change_model") return {
    rule: "cooldown_model_change_denied",
    advice: { action: "stay", nextStep: "none",
      reason: "Cooldown permits one lower supported effort on the current model; model downgrades are not permitted." } satisfies RouteAdvice,
  };
  if (currentIndex === 0) return {
    rule: "cooldown_minimum_effort",
    advice: { action: "stay", nextStep: "none",
      reason: "Current effort is already at the model's minimum; cooldown cannot lower it further." } satisfies RouteAdvice,
  };
  return {
    rule: "cooldown_step_down",
    advice: { action: "step_down", nextStep: "decrease_effort", suggestedEffort: effort.supported[currentIndex - 1],
      reason: `Policy permits one lower supported effort after ${threshold} consecutive successful turns with fresh passing recognized tests.` } satisfies RouteAdvice,
  };
}

// Mandatory escalation is independent of engine advice. Floors apply last.
export function evaluatePolicy(
  policy: SensitivePathPolicy,
  advice: RouteAdvice,
  sensitivePathSeen: boolean,
  currentTier?: "economy" | "higher",
  effort?: EffortState,
  signals?: RunSignals,
) {
  const threshold = policy.escalation.newFailuresBeforeStepUp;
  const testFailures = signals?.testFailuresInWindow ?? signals?.testFailureStreak ?? 0;
  const toolFailures = signals?.toolFailuresInWindow ?? signals?.toolFailureStreak ?? 0;
  const escalationRequired = testFailures >= threshold || toolFailures >= threshold;
  const workspaceEscalation = currentTier === "economy" && signals?.noWorkspaceActionAfterReminder === true;
  const settleEscalation = currentTier === "economy" && signals?.unresolvedTestFailureAtSettle === true;
  const postEditTestEscalation = currentTier === "economy" && signals?.testFailureAfterEdit === true;
  const forcedEscalation = settleEscalation ? "settle_test_failure_escalation"
    : postEditTestEscalation ? "test_failure_after_edit_escalation"
    : workspaceEscalation ? "workspace_action_escalation" : undefined;
  const recentTests = signals?.recentFailedTests ?? 0;
  const recentWork = signals?.recentFailedWork ?? 0;
  const effortIndex = effort?.supported.indexOf(effort.current) ?? -1;
  // This local evidence can request a single same-model step. It does not
  // manufacture a model switch when the current model is already at its max.
  const corroborated = policy.escalation.earlyEvidenceToolWindow !== undefined &&
    effortIndex >= 0 && effort?.supported[effortIndex + 1] !== undefined &&
    (recentTests >= 2 || (recentTests >= 1 && recentWork >= 1));
  const earlyRequested = !escalationRequired && (advice.action === "step_up" || corroborated);
  const earlyAllowed = earlyRequested && policy.escalation.allowEarlyEscalation && signals?.earlyEscalationAvailable !== false;
  let enforced = advice;
  if (earlyRequested && !earlyAllowed) {
    enforced = { action: "stay", nextStep: "none", reason: signals?.earlyEscalationAvailable === false
        ? `Effort already increased: require ${threshold} new failures before another escalation. Sensitive-work floors still apply.`
        : "Policy disables early escalation; the mandatory failure threshold has not been reached." };
  }
  if (forcedEscalation) {
    enforced = { action: "step_up", nextStep: "change_model",
      reason: forcedEscalation === "settle_test_failure_escalation"
        ? "A final answer was blocked because the latest recognized test failed on the current worktree."
        : forcedEscalation === "test_failure_after_edit_escalation"
        ? "The economy model has a recognized test failure after editing the workspace."
        : "The economy model ended twice without using a tool on a task that requires workspace action." };
  } else if (escalationRequired || earlyAllowed) {
    const reason = escalationRequired
      ? `Policy requires escalation after ${threshold} new failures (tests: ${testFailures}, tools: ${toolFailures}).`
      : corroborated
      ? `Policy permits one early effort increase after corroborated failures (tests: ${recentTests}, other work: ${recentWork}).`
      : `Policy permits early escalation on engine advice: ${advice.reason}`;
    const index = effort ? effort.supported.indexOf(effort.current) : -1;
    if (!effort || index < 0) {
      enforced = { action: "step_up", nextStep: "await_model", reason: `${reason} Resolve current effort and supported levels first.` };
    } else {
      const next = effort.supported[index + 1];
      enforced = next === undefined
        ? { action: "step_up", nextStep: "change_model", reason: `${reason} Effort is at this model's maximum; a more capable model is required.` }
        : { action: "step_up", nextStep: "increase_effort", suggestedEffort: next, reason: `${reason} Increase effort from ${effort.current} to ${next} before changing model.` };
    }
  }
  // Escalation wins over cooldown, including contradictory engine advice.
  const cooldown = forcedEscalation || escalationRequired || earlyAllowed ? undefined : applyCooldown(policy, enforced, effort, signals);
  if (cooldown) enforced = cooldown.advice;
  const decision = applySensitiveFloor(policy, enforced, sensitivePathSeen, currentTier, effort);
  return {
    ...decision,
    // Preserve all fired rules, including cooldown followed by a sensitive floor.
    rules: [...(forcedEscalation ? [forcedEscalation] : escalationRequired ? ["failure_escalation"] : earlyRequested ? [earlyAllowed ? "early_escalation" : "early_escalation_disabled"] : []), ...(cooldown ? [cooldown.rule] : []), decision.rule],
    rule: decision.rule === "default_floor" && forcedEscalation ? forcedEscalation
      : decision.rule === "default_floor" && (escalationRequired || earlyRequested)
      ? escalationRequired ? "failure_escalation" : earlyAllowed ? "early_escalation" : "early_escalation_disabled"
      : decision.rule === "default_floor" && cooldown ? cooldown.rule : decision.rule,
  };
}
