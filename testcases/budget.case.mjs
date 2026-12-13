import assert from "node:assert/strict";
import { test } from "./_collect.mjs";
import { readFileSync } from "node:fs";
import { reserveCallUsd, reportedUsageUsd, taskBudgetUsed } from "../src/routing/budget.ts";
import { evaluateDispatchLimits } from "../src/routing/dispatch-limits.ts";
import { validatePolicy } from "../src/routing/policy.ts";

const model = { provider: "google", id: "gemini-3.1-flash-lite", contextWindow: 1_000_000, maxTokens: 100_000, cost: { input: 0.25, output: 1.5 } };
const policy = validatePolicy(JSON.parse(readFileSync(new URL("../config/policy.json", import.meta.url), "utf8")));
const entry = (type, decisionId, usd) => ({ type: "custom", customType: `routed-harness-budget-${type}`, data: { decisionId, usd } });

test("allowance covers full catalog input and output capacity without assuming cache reuse", () => {
  assert.equal(reserveCallUsd(model), 0.4);
  assert.equal(reserveCallUsd({ ...model, contextWindow: 0 }), undefined);
  assert.equal(reserveCallUsd({ ...model, cost: { input: NaN, output: 1 } }), undefined);
  assert.equal(reportedUsageUsd({ input: 1000, output: 100, cacheRead: 200, cacheWrite: 0 }, model), 0.00045);
  assert.equal(reportedUsageUsd({}, model), undefined);
});

test("task ledger retains unresolved calls and restores settled spending across reloads", () => {
  const entries = [entry("reserved", "a", 0.4), entry("settled", "a", 0.01), entry("reserved", "b", 0.4)];
  assert.equal(taskBudgetUsed(entries), 0.41000000000000003);
  assert.equal(taskBudgetUsed(JSON.parse(JSON.stringify(entries))), taskBudgetUsed(entries));
  assert.equal(taskBudgetUsed([...entries, entry("settled", "b", 0.03)]), 0.04);
  assert.equal(taskBudgetUsed([entry("reserved", "a", 0.4), entry("reserved", "a", 0.2)]), 0.4);
});

test("corrupt or orphan ledger entries fail closed", () => {
  assert.equal(taskBudgetUsed([{ type: "custom", customType: "routed-harness-decision", data: { id: "legacy", blocked: false } }]), undefined);
  assert.equal(taskBudgetUsed([{ type: "custom", customType: "routed-harness-decision", data: { id: "blocked", blocked: true } }]), 0);
  assert.equal(taskBudgetUsed([entry("reserved", "a", -1)]), undefined);
  assert.equal(taskBudgetUsed([entry("settled", "missing", 0)]), undefined);
  assert.equal(taskBudgetUsed([entry("reserved", "a", Infinity)]), undefined);
});

test("dispatch allows an exact fit and blocks overspending, invalid amounts and other models", () => {
  const context = { model, budget: { usedUsd: 0.1, nextCallReservedUsd: 0.4 } };
  assert.equal(evaluateDispatchLimits(policy, context).allowed, true);
  for (const value of [NaN, Infinity, -1, undefined]) {
    assert.equal(evaluateDispatchLimits(policy, { ...context, budget: { usedUsd: value, nextCallReservedUsd: 0 } }).allowed, false);
  }
  assert.equal(evaluateDispatchLimits(policy, { ...context, budget: { usedUsd: 0.2, nextCallReservedUsd: 0.4 } }).rule, "task_budget_limit");
  assert.equal(evaluateDispatchLimits(policy, { ...context, model: { ...model, id: "unlisted" } }).rule, "model_not_allowed");
});

test("policy rejects invalid budget, model lists and missing early-escalation configuration", () => {
  for (const amount of [0, -1, NaN, Infinity, "0.5"]) {
    assert.throws(() => validatePolicy({ ...policy, budget: { ...policy.budget, maxEstimatedUsdPerTask: amount } }));
  }
  for (const allowedModels of [[], null, [{ provider: "", id: "x" }]]) {
    assert.throws(() => validatePolicy({ ...policy, allowedModels }));
  }
  assert.throws(() => validatePolicy({ ...policy, escalation: { newFailuresBeforeStepUp: 3 } }));
});
