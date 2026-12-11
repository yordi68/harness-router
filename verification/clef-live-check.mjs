// One explicit Clef-only request. Never run as part of ordinary offline tests.
import { readFileSync } from "node:fs";
import { validatePolicy } from "../src/routing/policy.ts";
import { validateEngineSettings, ClefError } from "../src/routing/clef-engine.ts";
import { runDecisionEngine } from "../src/routing/run-engine.ts";
import { taskBudgetUsed } from "../src/routing/budget.ts";

const load = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8"));
const policy = validatePolicy(load("../config/policy.json"));
const settings = validateEngineSettings(load("../config/decision-engine.json"));
const routing = load("../config/request-routing.json");
const entries = [];
try {
  const result = await runDecisionEngine({
    signals: { toolFailureStreak: 0, testFailureStreak: 0, earlyEscalationAvailable: true },
    effort: { current: "low", supported: ["minimal", "low", "medium", "high"] },
    currentModel: { provider: routing.provider, id: routing.model },
    failureThreshold: policy.escalation.newFailuresBeforeStepUp,
    taskExcerpt: "Diagnose an intermittent lost-update bug involving concurrent transactions, retries and several interacting state transitions. Determine the ordering invariant before proposing a fix.",
  }, { ...settings, selected: "clef-flash" }, policy, {
    entries: () => entries,
    append: (customType, data) => entries.push({ type: "custom", customType, data }),
  }, 0, { accountId: process.env.CLOUDFLARE_ACCOUNT_ID, apiToken: process.env.CLOUDFLARE_API_TOKEN });
  console.log(JSON.stringify({
    kind: "clef-live-check", responseValidated: true, engineId: result.engineId,
    advice: result.advice, escalationProbability: result.escalationProbability,
    confidence: result.confidence, inputTokens: result.inputTokens,
    estimatedDecisionUsd: taskBudgetUsed(entries), costBasis: "published rate estimate, not a bill",
    codingRequests: 0, automaticRetries: 0,
  }));
} catch (error) {
  console.log(JSON.stringify({ kind: "clef-live-check", responseValidated: false,
    errorCode: error instanceof ClefError ? error.code : "check_failed",
    reservedUsd: taskBudgetUsed(entries), codingRequests: 0, automaticRetries: 0 }));
  process.exitCode = 1;
}
