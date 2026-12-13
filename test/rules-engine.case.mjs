import assert from "node:assert/strict";
import { test } from "./_collect.mjs";
import { recommendRoute } from "../src/routing/rules-engine.ts";

test("step-up advice starts at the chosen threshold and remains above it", () => {
  const actions = [0, 1, 2, 3, 4].map((testFailureStreak) =>
    recommendRoute({ toolFailureStreak: 0, testFailureStreak }).action,
  );
  assert.deepEqual(actions, ["stay", "stay", "stay", "step_up", "step_up"]);
});

test("three general tool failures independently trigger step-up advice", () => {
  for (const toolFailureStreak of [0, 1, 2, 3, 4]) {
    const advice = recommendRoute({ toolFailureStreak, testFailureStreak: 0 });
    assert.equal(advice.action, toolFailureStreak >= 3 ? "step_up" : "stay");
    if (toolFailureStreak >= 3) assert.match(advice.reason, /tool failures/);
  }
});

test("a fresh tool-failure window prevents repeated escalation on old failures", () => {
  const effort = { current: "high", supported: ["low", "high"] };
  for (const toolFailuresInWindow of [0, 1, 2, 3]) {
    const advice = recommendRoute({
      toolFailureStreak: 8, toolFailuresInWindow, testFailureStreak: 0,
    }, effort);
    assert.equal(advice.action, toolFailuresInWindow === 3 ? "step_up" : "stay");
  }
});

const failures = { toolFailureStreak: 0, testFailureStreak: 3 };

test("increase effort on the same model before recommending a model change", () => {
  const advice = recommendRoute(failures, {
    current: "low", supported: ["off", "low", "high"],
  });
  assert.equal(advice.nextStep, "increase_effort");
  assert.equal(advice.suggestedEffort, "high");
});

test("consider changing models at the maximum supported effort", () => {
  const advice = recommendRoute(failures, {
    current: "high", supported: ["off", "low", "high"],
  });
  assert.equal(advice.nextStep, "change_model");
  assert.equal(advice.suggestedEffort, undefined);
});

test("a model without adjustable effort has no effort step available", () => {
  assert.equal(recommendRoute(failures, {
    current: "off", supported: ["off"],
  }).nextStep, "change_model");
});

test("unknown capabilities or an unrecognized current effort cannot invent a level", () => {
  assert.equal(recommendRoute(failures).nextStep, "await_model");
  assert.equal(recommendRoute(failures, {
    current: "medium", supported: ["low", "high"],
  }).nextStep, "await_model");
});

test("old failures cannot trigger another escalation in a fresh effort window", () => {
  const effort = { current: "high", supported: ["low", "high"] };
  for (const testFailuresInWindow of [0, 1, 2]) {
    assert.equal(recommendRoute({
      ...failures, testFailureStreak: 6, testFailuresInWindow,
    }, effort).action, "stay");
  }
  assert.equal(recommendRoute({
    ...failures, testFailureStreak: 6, testFailuresInWindow: 3,
  }, effort).nextStep, "change_model");
});

test("three clean turns recommend just one lower supported effort", () => {
  const effort = { current: "high", supported: ["off", "low", "high"] };
  const signals = { toolFailureStreak: 0, testFailureStreak: 0 };
  assert.equal(recommendRoute({ ...signals, successfulTurns: 2 }, effort).action, "stay");
  const advice = recommendRoute({ ...signals, successfulTurns: 3 }, effort);
  assert.equal(advice.action, "step_down");
  assert.equal(advice.nextStep, "decrease_effort");
  assert.equal(advice.suggestedEffort, "low");
  assert.equal(recommendRoute({ ...signals, successfulTurns: 4 }, {
    current: "off", supported: ["off", "low", "high"],
  }).action, "stay");
});
