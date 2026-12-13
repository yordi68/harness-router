import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "./_collect.mjs";
import { validatePolicy } from "../src/routing/policy.ts";
import { chooseNextEffort as choose } from "../src/routing/request-boundary.ts";

const policy = validatePolicy(JSON.parse(readFileSync(new URL("../config/policy.json", import.meta.url), "utf8")));
const dispatch = { model: { provider: "google", id: "gemini-3.1-flash-lite" }, budget: { usedUsd: 0, nextCallReservedUsd: 0 } };
const chooseNextEffort = (...args) => choose(...args, dispatch);
const supported = ["minimal", "low", "medium", "high"];
const zero = { toolFailureStreak: 0, testFailureStreak: 0 };

test("request effort rises after failures and stays unchanged before the threshold", () => {
  assert.equal(chooseNextEffort(policy, zero, { current: "low", supported }, "higher", false).effort, "low");
  assert.equal(chooseNextEffort(policy, { ...zero, testFailureStreak: 3 }, { current: "low", supported }, "higher", false).effort, "medium");
});

test("policy changes the engine's low suggestion to medium for sensitive work", () => {
  const result = chooseNextEffort(policy, { ...zero, successfulTurns: 3, latestTestPassed: true }, { current: "medium", supported }, "higher", true);
  assert.equal(result.engineAdvice.suggestedEffort, "low");
  assert.equal(result.effort, "medium");
});

test("a required model change blocks dispatch instead of silently ignoring the rule", () => {
  const result = chooseNextEffort(policy, { ...zero, testFailureStreak: 3 }, { current: "high", supported }, "higher", false);
  assert.equal(result.effort, undefined);
  assert.match(result.reason, /Request not sent/);
  assert.equal(chooseNextEffort(policy, zero, { current: "low", supported }, "economy", true).effort, undefined);
});

test("configured failure threshold reaches both the engine and boundary policy", () => {
  const custom = validatePolicy({ ...policy, escalation: { ...policy.escalation, newFailuresBeforeStepUp: 2 } });
  const result = chooseNextEffort(custom, { ...zero, toolFailureStreak: 2 }, { current: "low", supported }, "higher", false);
  assert.equal(result.engineAdvice.nextStep, "increase_effort");
  assert.equal(result.policyDecision.rule, "failure_escalation");
  assert.equal(result.effort, "medium");
});

const earlyEngine = () => ({ action: "step_up", nextStep: "change_model", reason: "Engine sees difficult work before failures." });

test("early advice raises effort first and preserves original engine advice", () => {
  const result = choose(policy, zero, { current: "low", supported }, "higher", false, dispatch, earlyEngine);
  assert.equal(result.engineAdvice.nextStep, "change_model");
  assert.equal(result.policyDecision.rule, "early_escalation");
  assert.equal(result.policyDecision.advice.nextStep, "increase_effort");
  assert.equal(result.effort, "medium");
});

test("early escalation cannot exceed the task budget or use an unlisted model", () => {
  for (const context of [
    { ...dispatch, budget: { usedUsd: 0.49, nextCallReservedUsd: 0.02 } },
    { ...dispatch, model: { provider: "untrusted", id: "cheap" } },
    { ...dispatch, budget: { usedUsd: 0, nextCallReservedUsd: undefined } },
    undefined,
  ]) {
    const result = choose(policy, zero, { current: "low", supported }, "higher", false, context, earlyEngine);
    assert.equal(result.effort, undefined);
    assert.equal(result.dispatchLimits.allowed, false);
  }
});

test("three failures still force escalation when early escalation is disabled", () => {
  const disabled = validatePolicy({ ...policy, escalation: { ...policy.escalation, allowEarlyEscalation: false } });
  const stayEngine = () => ({ action: "stay", nextStep: "none", reason: "Stay." });
  assert.equal(choose(disabled, zero, { current: "low", supported }, "higher", false, dispatch, earlyEngine).effort, "low");
  const forced = choose(disabled, { ...zero, testFailureStreak: 3 }, { current: "low", supported }, "higher", false, dispatch, stayEngine);
  assert.equal(forced.effort, "medium");
  assert.equal(forced.policyDecision.rule, "failure_escalation");
});

test("mandatory escalation pauses at budget limit rather than silently staying lower", () => {
  const result = choose(policy, { ...zero, toolFailureStreak: 3 }, { current: "low", supported }, "higher", false,
    { ...dispatch, budget: { usedUsd: 0.5, nextCallReservedUsd: 0.01 } });
  assert.equal(result.policyDecision.advice.nextStep, "increase_effort");
  assert.equal(result.dispatchLimits.rule, "task_budget_limit");
  assert.equal(result.effort, undefined);
});

test("early escalation cannot replace an unmet sensitive tier floor", () => {
  const result = choose(policy, zero, { current: "low", supported }, "economy", true, dispatch, earlyEngine);
  assert.equal(result.policyDecision.advice.nextStep, "change_model");
  assert.equal(result.effort, undefined);
});

test("an overeager engine cannot dispatch a decrease before recovery is verified", () => {
  const engine = () => ({ action: "step_down", nextStep: "decrease_effort", suggestedEffort: "minimal", reason: "Cheaper now." });
  for (const signals of [{ ...zero, successfulTurns: 2, latestTestPassed: true }, { ...zero, successfulTurns: 3 }]) {
    const result = choose(policy, signals, { current: "high", supported }, "higher", false, dispatch, engine);
    assert.equal(result.engineAdvice.suggestedEffort, "minimal");
    assert.equal(result.policyDecision.rule, "cooldown_not_ready");
    assert.equal(result.effort, "high");
  }
  const ready = choose(policy, { ...zero, successfulTurns: 3, latestTestPassed: true }, { current: "high", supported }, "higher", false, dispatch, engine);
  assert.equal(ready.effort, "medium");
});

test("configured cooldown threshold reaches the engine and boundary policy", () => {
  const custom = validatePolicy({ ...policy, cooldown: { successfulTurnsBeforeStepDown: 5 } });
  for (const successfulTurns of [3, 4, 5]) {
    const result = chooseNextEffort(custom, { ...zero, successfulTurns, latestTestPassed: true }, { current: "high", supported }, "higher", false);
    assert.equal(result.engineAdvice.action, successfulTurns === 5 ? "step_down" : "stay");
    assert.equal(result.effort, successfulTurns === 5 ? "medium" : "high");
  }
});
