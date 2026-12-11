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
  engineId: "rules" | "clef-flash";
  advice: RouteAdvice;
  confidence: number | null;
  confidenceBasis: "uncalibrated-rules" | "provider-distribution";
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
