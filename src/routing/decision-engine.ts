import { recommendRoute, type EffortState, type RouteAdvice, type RunSignals } from "./rules-engine.ts";

export interface ModelRef { provider: string; id: string }
export interface EngineInput {
  signals: RunSignals;
  effort: EffortState;
  currentModel: ModelRef;
  failureThreshold: number;
  cooldownThreshold?: number;
  taskExcerpt: string;
  signal?: AbortSignal;
}
export interface EngineResult {
  engineId: "rules" | "clef-flash" | "failure-evidence";
  advice: RouteAdvice;
  confidence: number | null;
  confidenceBasis: "uncalibrated-rules" | "provider-distribution" | "uncalibrated-failure-evidence";
  recommendedModel: ModelRef | null;
  escalationProbability?: number;
  probabilities?: { stay: number; escalate: number };
  inputTokens?: number;
  skippedReason?: string;
}
export interface DecisionEngine {
  readonly id: EngineResult["engineId"];
  decide(input: EngineInput): EngineResult | Promise<EngineResult>;
}
export const rulesEngine: DecisionEngine = {
  id: "rules",
  decide(input) {
    const advice = recommendRoute(input.signals, input.effort, input.failureThreshold, input.cooldownThreshold);
    return {
      engineId: "rules", advice, confidence: null, confidenceBasis: "uncalibrated-rules",
      recommendedModel: advice.nextStep === "change_model" || advice.nextStep === "await_model" ? null : input.currentModel,
    };
  },
};

// Corroborate independent failures to suggest an early step-up. The policy
// still owns the early-step allowance, sensitive floor and dispatch limits.
export const failureEvidenceEngine: DecisionEngine = {
  id: "failure-evidence",
  decide(input) {
    const { signals } = input;
    const tests = signals.testFailuresInWindow ?? signals.testFailureStreak;
    const tools = signals.toolFailuresInWindow ?? signals.toolFailureStreak;
    const hasDistinctEvidence = signals.recentFailedTests !== undefined && signals.recentFailedWork !== undefined;
    const evidencedTests = signals.recentFailedTests ?? tests;
    const evidencedWork = signals.recentFailedWork ?? tools;
    const effortIndex = input.effort.supported.indexOf(input.effort.current);
    const canRaiseEffort = effortIndex >= 0 && input.effort.supported[effortIndex + 1] !== undefined;
    const corroborated = (!hasDistinctEvidence || canRaiseEffort) &&
      (evidencedTests >= 2 || (evidencedTests >= 1 && evidencedWork >= 1));
    const observedThreshold = Math.max(1, tests, tools);
    const advice = recommendRoute(signals, input.effort,
      corroborated ? Math.min(input.failureThreshold, observedThreshold) : input.failureThreshold,
      input.cooldownThreshold);
    return {
      engineId: "failure-evidence",
      advice: corroborated && advice.action === "step_up"
        ? { ...advice, reason: `Failure evidence in this effort window: ${evidencedTests} failed test commands and ${evidencedWork} other failed tools. ${advice.nextStep === "increase_effort" ? "Recommend one higher effort level." : "Recommend considering a stronger model if available."}` }
        : advice,
      confidence: null,
      confidenceBasis: "uncalibrated-failure-evidence",
      recommendedModel: advice.nextStep === "change_model" || advice.nextStep === "await_model" ? null : input.currentModel,
    };
  },
};

// Only user text is sent: no system prompt, file contents, tool arguments,
// tool output, images or credentials. The excerpt is not a generated summary.
export function taskExcerpt(messages: readonly unknown[], maxChars: number): string {
  const texts: string[] = [];
  for (const value of messages) {
    const message = value as { role?: string; content?: unknown };
    if (message?.role !== "user") continue;
    const text = typeof message.content === "string" ? message.content : Array.isArray(message.content)
      ? message.content.filter((b): b is { type: string; text: string } => b?.type === "text" && typeof b.text === "string").map((b) => b.text).join("\n") : "";
    if (text) texts.push(text.slice(0, maxChars));
  }
  if (texts.length < 2) return (texts[0] ?? "").slice(0, maxChars);
  const half = Math.floor((maxChars - 1) / 2);
  return `${texts[0].slice(0, half)}\n${texts.at(-1)!.slice(0, half)}`;
}
