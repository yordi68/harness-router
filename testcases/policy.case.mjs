import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "./_collect.mjs";
import { evaluatePolicy, sensitiveDirectory, validatePolicy } from "../src/routing/policy.ts";

const policy = validatePolicy(JSON.parse(readFileSync(new URL("../config/policy.json", import.meta.url), "utf8")));
const stay = { action: "stay", nextStep: "none", reason: "Engine recommends staying." };

test("sensitive matching uses normalized whole path components", () => {
  for (const path of ["payments/a.ts", "/repo/src/auth/session.ts", "src\\auth\\session.ts"]) {
    assert.ok(sensitiveDirectory(path, policy));
  }
  for (const path of ["src/authorization.ts", "repayments/a.ts", "payments/../docs/help.md"]) {
    assert.equal(sensitiveDirectory(path, policy), undefined);
  }
});

test("policy overrides staying on the economy tier after a sensitive path", () => {
  const result = evaluatePolicy(policy, stay, true, "economy");
  assert.equal(result.minimumTier, "higher");
  assert.equal(result.advice.nextStep, "change_model");
  assert.equal(stay.action, "stay");
});

test("sensitive floor overrides effort-first advice when the current model is below it", () => {
  const advice = { action: "step_up", nextStep: "increase_effort", suggestedEffort: "high", reason: "More effort." };
  assert.equal(evaluatePolicy(policy, advice, true, "economy").advice.nextStep, "change_model");
  assert.equal(evaluatePolicy(policy, advice, true, "higher", {
    current: "medium", supported: ["low", "medium", "high"],
  }).advice.nextStep, "increase_effort");
});

test("unknown model tier cannot be treated as meeting the sensitive floor", () => {
  assert.equal(evaluatePolicy(policy, stay, true).advice.nextStep, "await_model");
  assert.equal(evaluatePolicy(policy, stay, false).advice.action, "stay");
});

test("a higher-tier model below medium must raise effort despite stay advice", () => {
  const result = evaluatePolicy(policy, stay, true, "higher", {
    current: "low", supported: ["minimal", "low", "medium", "high"],
  });
  assert.equal(result.minimumEffort, "medium");
  assert.equal(result.advice.nextStep, "increase_effort");
  assert.equal(result.advice.suggestedEffort, "medium");
});

test("cooldown cannot lower sensitive work below medium", () => {
  const lower = { action: "step_down", nextStep: "decrease_effort", suggestedEffort: "low", reason: "Cooldown." };
  for (const [current, action] of [["medium", "stay"], ["high", "step_down"]]) {
    const result = evaluatePolicy(policy, lower, true, "higher", {
      current, supported: ["low", "medium", "high"],
    }, { toolFailureStreak: 0, testFailureStreak: 0, successfulTurns: 3, latestTestPassed: true });
    assert.equal(result.advice.action, action);
    assert.equal(result.advice.suggestedEffort, "medium");
  }
});

test("missing medium uses the next supported level above the floor", () => {
  const result = evaluatePolicy(policy, stay, true, "higher", {
    current: "low", supported: ["low", "high"],
  });
  assert.equal(result.advice.suggestedEffort, "high");
});

test("unknown or insufficient effort capabilities do not satisfy the floor", () => {
  assert.equal(evaluatePolicy(policy, stay, true, "higher").advice.nextStep, "await_model");
  assert.equal(evaluatePolicy(policy, stay, true, "higher", {
    current: "off", supported: ["off"],
  }).advice.nextStep, "change_model");
});

test("effort constraints come from the policy file rather than the engine", () => {
  const stricter = validatePolicy({ ...policy, sensitivePaths: { ...policy.sensitivePaths, minimumEffort: "high" } });
  const result = evaluatePolicy(stricter, stay, true, "higher", {
    current: "medium", supported: ["low", "medium", "high"],
  });
  assert.equal(result.advice.suggestedEffort, "high");
});

test("invalid or nonpersistent floor configuration is rejected", () => {
  for (const input of [null, {}, { ...policy, sensitivePaths: { ...policy.sensitivePaths, keepForTask: false } }]) {
    assert.throws(() => validatePolicy(input));
  }
});

const levels = { current: "low", supported: ["low", "medium", "high"] };
const zero = { toolFailureStreak: 0, testFailureStreak: 0 };

for (const signal of ["toolFailureStreak", "testFailureStreak"]) {
  test(`policy forces escalation despite stay or downgrade advice: ${signal}`, () => {
    for (const advice of [stay, { action: "step_down", nextStep: "decrease_effort", suggestedEffort: "low", reason: "Engine wants cheaper." }]) {
      const result = evaluatePolicy(policy, advice, false, "higher", levels, { ...zero, [signal]: 3 });
      assert.equal(result.rule, "failure_escalation");
      assert.equal(result.advice.nextStep, "increase_effort");
      assert.equal(result.advice.suggestedEffort, "medium");
    }
  });
}

test("policy counts fresh windows rather than reusing failures before an increase", () => {
  for (const count of [0, 1, 2, 3]) {
    const result = evaluatePolicy(policy, stay, false, "higher", levels, {
      toolFailureStreak: 9, testFailureStreak: 9,
      testFailuresInWindow: count, toolFailuresInWindow: count,
    });
    assert.equal(result.advice.nextStep, count === 3 ? "increase_effort" : "none");
  }
});

test("policy requires model change at maximum effort and resolution for unknown effort", () => {
  const failures = { ...zero, testFailureStreak: 3 };
  assert.equal(evaluatePolicy(policy, stay, false, "higher", { ...levels, current: "high" }, failures).advice.nextStep, "change_model");
  assert.equal(evaluatePolicy(policy, stay, false, "higher", undefined, failures).advice.nextStep, "await_model");
  assert.equal(evaluatePolicy(policy, stay, false, "higher", { ...levels, current: "unknown" }, failures).advice.nextStep, "await_model");
});

test("sensitive tier floor takes priority over mandatory effort-first escalation", () => {
  const result = evaluatePolicy(policy, stay, true, "economy", levels, { ...zero, testFailureStreak: 3 });
  assert.equal(result.advice.nextStep, "change_model");
  assert.deepEqual(result.rules, ["failure_escalation", "sensitive_path_floor"]);
  const raised = evaluatePolicy(policy, stay, true, "higher", { current: "minimal", supported: ["minimal", "low", "medium", "high"] }, { ...zero, toolFailureStreak: 3 });
  assert.equal(raised.advice.suggestedEffort, "medium");
});

test("mandatory escalation threshold is configurable and validated", () => {
  const custom = validatePolicy({ ...policy, escalation: { ...policy.escalation, newFailuresBeforeStepUp: 2 } });
  assert.equal(evaluatePolicy(custom, stay, false, "higher", levels, { ...zero, toolFailureStreak: 2 }).advice.nextStep, "increase_effort");
  for (const value of [0, -1, 1.5, "3", null, Infinity]) {
    assert.throws(() => validatePolicy({ ...policy, escalation: { ...policy.escalation, newFailuresBeforeStepUp: value } }));
  }
  assert.throws(() => validatePolicy({ ...policy, escalation: undefined }));
});

test("provider attempt limits are bounded, reserved per attempt and fail closed", () => {
  assert.equal(validatePolicy({ ...policy, retries: { ...policy.retries, maxProviderAttemptsPerDecision: 2 } }).retries.maxProviderAttemptsPerDecision, 2);
  for (const value of [0, -1, 1.5, "3", null, 6]) {
    assert.throws(() => validatePolicy({ ...policy, retries: { ...policy.retries, maxProviderAttemptsPerDecision: value } }));
  }
  assert.throws(() => validatePolicy({ ...policy, retries: { ...policy.retries, reserveEachAttempt: false } }));
  assert.throws(() => validatePolicy({ ...policy, retries: { ...policy.retries, onExhaustion: "fallback" } }));
  assert.throws(() => validatePolicy({ ...policy, retries: undefined }));
});

const lower = { action: "step_down", nextStep: "decrease_effort", suggestedEffort: "minimal", reason: "Engine asks for a large decrease." };
const high = { current: "high", supported: ["minimal", "low", "medium", "high"] };
const recovered = { ...zero, successfulTurns: 3, latestTestPassed: true };

test("policy vetoes early decreases even when the engine asks for one", () => {
  for (const successfulTurns of [undefined, 0, 1, 2, -1, 3.5, NaN, Infinity]) {
    const result = evaluatePolicy(policy, lower, false, "higher", high, { ...recovered, successfulTurns });
    assert.equal(result.rule, "cooldown_not_ready");
    assert.equal(result.advice.nextStep, "none");
    assert.equal(result.advice.suggestedEffort, undefined);
  }
});

test("policy needs explicitly fresh passing tests even if the turn count is sufficient", () => {
  for (const latestTestPassed of [undefined, false]) {
    const result = evaluatePolicy(policy, lower, false, "higher", high, { ...recovered, latestTestPassed });
    assert.equal(result.rule, "cooldown_not_ready");
    assert.equal(result.advice.action, "stay");
  }
  assert.equal(evaluatePolicy(policy, lower, false, "higher", high).advice.action, "stay");
});

test("policy chooses exactly one lower supported effort and leaves engine advice intact", () => {
  const result = evaluatePolicy(policy, lower, false, "higher", high, recovered);
  assert.equal(result.rule, "cooldown_step_down");
  assert.equal(result.advice.suggestedEffort, "medium");
  assert.equal(lower.suggestedEffort, "minimal");
  assert.equal(evaluatePolicy(policy, lower, false, "higher", { current: "high", supported: ["low", "high"] }, recovered).advice.suggestedEffort, "low");
});

test("missing capabilities block an eligible decrease and minimum effort stays put", () => {
  for (const effort of [undefined, { ...high, current: "unknown" }]) {
    assert.equal(evaluatePolicy(policy, lower, false, "higher", effort, recovered).advice.nextStep, "await_model");
  }
  const minimum = evaluatePolicy(policy, lower, false, "higher", { ...high, current: "minimal" }, recovered);
  assert.equal(minimum.rule, "cooldown_minimum_effort");
  assert.equal(minimum.advice.nextStep, "none");
});

test("cooldown never authorizes a model downgrade", () => {
  const result = evaluatePolicy(policy, { ...lower, nextStep: "change_model" }, false, "higher", high, recovered);
  assert.equal(result.rule, "cooldown_model_change_denied");
  assert.equal(result.advice.action, "stay");
});

test("policy checks hidden effort decreases as well as step_down action", () => {
  for (const advice of [{ ...lower, action: "stay" }, { ...lower, action: "stay", nextStep: "none" }]) {
    assert.equal(evaluatePolicy(policy, advice, false, "higher", high, { ...recovered, successfulTurns: 2 }).advice.suggestedEffort, undefined);
    assert.equal(evaluatePolicy(policy, advice, false, "higher", high, recovered).advice.suggestedEffort, "medium");
  }
});

test("outstanding failures prevent cooldown and mandatory escalation wins", () => {
  for (const key of ["toolFailureStreak", "testFailureStreak", "toolFailuresInWindow", "testFailuresInWindow"]) {
    assert.equal(evaluatePolicy(policy, lower, false, "higher", high, { ...recovered, [key]: 1 }).rule, "cooldown_not_ready");
    const mandatory = evaluatePolicy(policy, lower, false, "higher", { ...high, current: "low" }, { ...recovered, [key]: 3 });
    assert.equal(mandatory.rule, "failure_escalation");
    assert.equal(mandatory.advice.suggestedEffort, "medium");
  }
});

test("eligible cooldown still applies sensitive floors last and records both rules", () => {
  const result = evaluatePolicy(policy, lower, true, "higher", { ...high, current: "medium" }, recovered);
  assert.equal(result.advice.suggestedEffort, "medium");
  assert.equal(result.advice.action, "stay");
  assert.deepEqual(result.rules, ["cooldown_step_down", "sensitive_path_floor"]);
  assert.equal(evaluatePolicy(policy, lower, true, "economy", high, recovered).advice.nextStep, "change_model");
});

test("cooldown threshold comes from validated policy configuration", () => {
  const custom = validatePolicy({ ...policy, cooldown: { successfulTurnsBeforeStepDown: 5 } });
  assert.equal(evaluatePolicy(custom, lower, false, "higher", high, recovered).rule, "cooldown_not_ready");
  assert.equal(evaluatePolicy(custom, lower, false, "higher", high, { ...recovered, successfulTurns: 5 }).rule, "cooldown_step_down");
  for (const value of [0, -1, 1.5, "3", null, Infinity]) {
    assert.throws(() => validatePolicy({ ...policy, cooldown: { successfulTurnsBeforeStepDown: value } }));
  }
  assert.throws(() => validatePolicy({ ...policy, cooldown: undefined }));
});

test("corroborated evidence advances effort once and cannot trigger a model switch at max effort", () => {
  const updated = { ...policy, escalation: { ...policy.escalation, earlyEvidenceToolWindow: 8 } };
  const signals = { ...zero, recentFailedTests: 1, recentFailedWork: 1, earlyEscalationAvailable: true };
  const decide = (effort, state = signals) => evaluatePolicy(updated, stay, false, "economy", effort, state);
  assert.equal(decide(levels).advice.suggestedEffort, "medium");
  assert.equal(decide({ ...levels, current: "high" }).advice.nextStep, "none");
  assert.equal(decide(levels, { ...signals, earlyEscalationAvailable: false }).advice.nextStep, "none");
});

test("a failed test at settle or after an edit forces a model change at economy", () => {
  const economy = { current: "off", supported: ["off"] };
  for (const [key, rule] of [["unresolvedTestFailureAtSettle", "settle_test_failure_escalation"],
    ["testFailureAfterEdit", "test_failure_after_edit_escalation"]]) {
    const result = evaluatePolicy(policy, stay, false, "economy", economy, { ...zero, [key]: true });
    assert.equal(result.advice.nextStep, "change_model");
    assert.ok(result.rules.includes(rule), result.rules);
  }
  assert.equal(evaluatePolicy(policy, stay, false, "higher", { current: "medium", supported: ["low", "medium", "high"] },
    { ...zero, unresolvedTestFailureAtSettle: true }).advice.nextStep, "none");
});
