import assert from "node:assert/strict";
import { test } from "./_collect.mjs";
import { failureEvidenceEngine, rulesEngine } from "../src/routing/decision-engine.ts";

const input = {
  effort: { current: "minimal", supported: ["minimal", "low", "medium"] },
  currentModel: { provider: "google", id: "gemini-3.1-flash-lite" },
  failureThreshold: 3,
  cooldownThreshold: 3,
  taskExcerpt: "",
  signals: { testFailureStreak: 1, toolFailureStreak: 1 },
};

test("corroborated failures distinguish the local engines", () => {
  assert.equal(rulesEngine.decide(input).advice.action, "stay");
  const verdict = failureEvidenceEngine.decide(input);
  assert.equal(verdict.advice.action, "step_up");
  assert.equal(verdict.advice.suggestedEffort, "low");
  assert.equal(verdict.confidence, null);
});

test("one failure or an old failure outside the effort window does not escalate early", () => {
  const signals = { ...input.signals, testFailuresInWindow: 0, toolFailuresInWindow: 1 };
  assert.equal(failureEvidenceEngine.decide({ ...input, signals }).advice.action, "stay");
});

test("a recognized test failure alone cannot count again as failed work", () => {
  const signals = { ...input.signals, recentFailedTests: 1, recentFailedWork: 0 };
  assert.equal(failureEvidenceEngine.decide({ ...input, signals }).advice.action, "stay");
});
