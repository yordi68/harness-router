import assert from "node:assert/strict";
import { test } from "./_collect.mjs";
import { evaluateSettleGuard } from "../src/routing/settle-guard.ts";

const base = { mutationEpoch: 1, latestTestPassed: false, testFailureStreak: 1, decisionId: "decision-1", prior: [] };

test("continues when the latest test failed after an edit", () => {
  const result = evaluateSettleGuard(base);
  assert.equal(result?.action, "continue");
  assert.match(result?.message ?? "", /rerun the relevant test command/);
});

test("does not gate a fresh pass, read-only work, or unknown test state", () => {
  assert.equal(evaluateSettleGuard({ ...base, latestTestPassed: true }), undefined);
  assert.equal(evaluateSettleGuard({ ...base, mutationEpoch: 0 }), undefined);
  assert.equal(evaluateSettleGuard({ ...base, latestTestPassed: undefined, testFailureStreak: 0 }), undefined);
});

test("caps repeated continuations per edit and across the task", () => {
  const one = { action: "continue", mutationEpoch: 1, decisionId: "decision-0" };
  assert.equal(evaluateSettleGuard({ ...base, prior: [one] })?.action, "continue");
  assert.equal(evaluateSettleGuard({ ...base, prior: [one, { ...one, decisionId: "decision-0b" }] }), undefined);
  const prior = Array.from({ length: 4 }, (_, i) => ({ action: "continue", mutationEpoch: i + 1, decisionId: `d-${i}` }));
  assert.equal(evaluateSettleGuard({ ...base, mutationEpoch: 5, prior }), undefined);
});

test("does not repeat a continuation for the same decision", () => {
  assert.equal(evaluateSettleGuard({ ...base, prior: [{ action: "continue", mutationEpoch: 1, decisionId: "decision-1" }] }), undefined);
});
