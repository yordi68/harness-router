import { randomUUID } from "node:crypto";
import { taskBudgetUsed, type BudgetEntry } from "./budget.ts";
import { CLEF_CALL_ALLOWANCE_USD, CLEF_INPUT_USD_PER_MILLION, CLEF_MODEL, ClefError, createClefEngine, type EngineSettings } from "./clef-engine.ts";
import { failureEvidenceEngine, rulesEngine, type EngineInput, type EngineResult } from "./decision-engine.ts";
import { evaluateDispatchLimits } from "./dispatch-limits.ts";
import type { SensitivePathPolicy } from "./policy.ts";

export interface EngineLedger {
  entries(): readonly BudgetEntry[];
  append(type: string, data: unknown): void;
}

export async function runDecisionEngine(
  input: EngineInput, settings: EngineSettings, policy: SensitivePathPolicy,
  ledger: EngineLedger, codingCallAllowance: number | undefined,
  credentials: { accountId?: string; apiToken?: string }, fetcher: typeof fetch = fetch,
): Promise<EngineResult> {
  if (settings.selected === "failure-evidence") return failureEvidenceEngine.decide(input);
  if (settings.selected === "rules") return rulesEngine.decide(input);
  const failures = Math.max(input.signals.testFailuresInWindow ?? input.signals.testFailureStreak,
    input.signals.toolFailuresInWindow ?? input.signals.toolFailureStreak);
  // Exact policy conditions need no hosted judgment. This is an explicit
  // skipped consultation, not a fallback after a provider failure.
  if (!policy.escalation.allowEarlyEscalation || input.signals.earlyEscalationAvailable === false || failures >= input.failureThreshold) {
    const result = await rulesEngine.decide(input);
    return { ...result, engineId: "clef-flash", skippedReason: "Deterministic escalation/window policy applies; no Cloudflare request needed." };
  }
  if (!policy.allowedDecisionModels.some((m) => m.provider === CLEF_MODEL.provider && m.id === CLEF_MODEL.id)) {
    throw new ClefError("decision_model_not_allowed");
  }
  if (!credentials.accountId || !/^[a-fA-F0-9]{32}$/.test(credentials.accountId) || !credentials.apiToken || /\s/.test(credentials.apiToken)) {
    throw new ClefError("missing_credentials");
  }
  const used = taskBudgetUsed(ledger.entries());
  const gate = evaluateDispatchLimits(policy, {
    model: input.currentModel,
    budget: { usedUsd: used === undefined ? undefined : used + CLEF_CALL_ALLOWANCE_USD, nextCallReservedUsd: codingCallAllowance },
  });
  if (!gate.allowed) throw new ClefError(gate.rule);
  if (input.signal?.aborted) throw new ClefError("cancelled_or_timed_out");
  const id = randomUUID();
  ledger.append("routed-harness-budget-reserved", {
    decisionId: id, usd: CLEF_CALL_ALLOWANCE_USD,
    purpose: "decision-engine", model: CLEF_MODEL, basis: policy.budget.basis,
  });
  const result = await createClefEngine(settings.clef, credentials, fetcher).decide(input);
  // The parser validates usage before any reservation is released.
  ledger.append("routed-harness-budget-settled", {
    decisionId: id, usd: result.inputTokens! * CLEF_INPUT_USD_PER_MILLION / 1_000_000,
    purpose: "decision-engine", basis: policy.budget.basis,
  });
  return result;
}
