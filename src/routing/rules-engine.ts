export interface RunSignals {
  toolFailureStreak: number;
  testFailureStreak: number;
  // If omitted, use the full streak (before any confirmed effort increase).
  testFailuresInWindow?: number;
  toolFailuresInWindow?: number;
  successfulTurns?: number;
  // True only while the most recent recognized test pass is still fresh.
  latestTestPassed?: boolean;
  earlyEscalationAvailable?: boolean;
  // Distinct observations from a bounded recent tool window.
  recentFailedTests?: number;
  recentFailedWork?: number;
  noWorkspaceActionAfterReminder?: boolean;
  unresolvedTestFailureAtSettle?: boolean;
  testFailureAfterEdit?: boolean;
}

export interface RouteAdvice {
  action: "stay" | "step_up" | "step_down";
  nextStep: "none" | "increase_effort" | "decrease_effort" | "change_model" | "await_model";
  suggestedEffort?: string;
  reason: string;
}

export interface EffortState {
  current: string;
  // The Pi adapter supplies supported levels in increasing order.
  supported: readonly string[];
}

// This draft engine gives advice only. It cannot change Pi's model.
export function recommendRoute(signals: RunSignals, effort?: EffortState, failureThreshold = 3, cooldownThreshold = 3): RouteAdvice {
  const failures = signals.testFailuresInWindow ?? signals.testFailureStreak;
  const toolFailures = signals.toolFailuresInWindow ?? signals.toolFailureStreak;
  if (failures >= failureThreshold || toolFailures >= failureThreshold) {
    const reasons: string[] = [];
    if (failures >= failureThreshold) reasons.push(`${failures} recognized test commands have failed in the current effort window without a recognized test command succeeding.`);
    if (toolFailures >= failureThreshold) reasons.push(`${toolFailures} tool failures occurred in the current effort window without a successful non-read tool. Successful reads are neutral.`);
    const reason = reasons.join(" ");
    const currentIndex = effort ? effort.supported.indexOf(effort.current) : -1;
    if (!effort || currentIndex < 0) {
      return {
        action: "step_up",
        nextStep: "await_model",
        reason: `${reason} Current effort or supported levels are unknown; no concrete change can be recommended yet.`,
      };
    }
    const nextEffort = effort.supported[currentIndex + 1];
    if (nextEffort !== undefined) {
      return {
        action: "step_up",
        nextStep: "increase_effort",
        suggestedEffort: nextEffort,
        reason: `${reason} Recommend increasing effort from ${effort.current} to ${nextEffort} on the same model.`,
      };
    }
    return {
      action: "step_up",
      nextStep: "change_model",
      reason: `${reason} Effort is already at this model's maximum (${effort.current}); recommend considering a more capable model.`,
    };
  }

  if ((signals.successfulTurns ?? 0) >= cooldownThreshold) {
    const currentIndex = effort ? effort.supported.indexOf(effort.current) : -1;
    if (!effort || currentIndex < 0) {
      return {
        action: "step_down",
        nextStep: "await_model",
        reason: `${cooldownThreshold} successful turns reached, but current effort or supported levels are unknown.`,
      };
    }
    if (currentIndex > 0) {
      return {
        action: "step_down",
        nextStep: "decrease_effort",
        suggestedEffort: effort.supported[currentIndex - 1],
        reason: `At least ${cooldownThreshold} consecutive turns completed without tool errors while the latest recognized test run passed. Recommend one lower supported effort level.`,
      };
    }
    return {
      action: "stay",
      nextStep: "none",
      reason: "Successful-turn threshold reached, but effort is already at this model's minimum. No model downgrade is recommended.",
    };
  }

  return {
    action: "stay",
    nextStep: "none",
    reason: `Neither failure signal has reached ${failureThreshold} new failures, and fewer than ${cooldownThreshold} consecutive successful turns have completed. Recommend keeping the current setting.`,
  };
}
