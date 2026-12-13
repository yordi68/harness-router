import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "./_collect.mjs";
import { rulesEngine, taskExcerpt } from "../src/routing/decision-engine.ts";
import { createClefEngine, clefRequest, parseClefResult, validateEngineSettings, CLEF_CALL_ALLOWANCE_USD } from "../src/routing/clef-engine.ts";
import { runDecisionEngine } from "../src/routing/run-engine.ts";
import { applyRouteAdvice } from "../src/routing/request-boundary.ts";
import { taskBudgetUsed } from "../src/routing/budget.ts";
import { validatePolicy } from "../src/routing/policy.ts";

const policy = validatePolicy(JSON.parse(readFileSync(new URL("../config/policy.json", import.meta.url))));
const settings = validateEngineSettings(JSON.parse(readFileSync(new URL("../config/decision-engine.json", import.meta.url))));
const selected = { ...settings, selected: "clef-flash" };
const credentials = { accountId: "0".repeat(32), apiToken: "dummy-secret-for-offline-tests" };
const input = { signals: { toolFailureStreak: 0, testFailureStreak: 0, earlyEscalationAvailable: true },
  effort: { current: "low", supported: ["low", "medium", "high"] },
  currentModel: { provider: "google", id: "gemini-3.1-flash-lite" }, failureThreshold: 3,
  taskExcerpt: "Debug a concurrent update with several interacting state transitions." };
const reply = (p = 0.9) => ({ success: true, result: { model: "clef-flash", answers: {
  routing: { type: "choice", choice: p >= 0.5 ? "escalate" : "stay", probabilities: { stay: 1 - p, escalate: p }, confidence: 0.7 },
}, usage: { input_tokens: 100, output_tokens: 8 } } });
function ledger() {
  const entries = [];
  return { entries: () => entries, append: (customType, data) => entries.push({ type: "custom", customType, data }) };
}

test("task excerpt excludes system, assistant and tool content and stays bounded", () => {
  const excerpt = taskExcerpt([
    { role: "system", content: "SYSTEM-PRIVATE" }, { role: "user", content: "a".repeat(100) },
    { role: "toolResult", content: "FILE-PRIVATE" }, { role: "assistant", content: "ASSISTANT-PRIVATE" },
    { role: "user", content: [{ type: "text", text: "b".repeat(100) }, { type: "image", data: "IMAGE-PRIVATE" }] },
  ], 41);
  assert.equal(excerpt, "a".repeat(20) + "\n" + "b".repeat(20));
  const request = clefRequest({ ...input, taskExcerpt: "x".repeat(9000) }, settings.clef);
  assert.equal(request.state.taskExcerpt.length, settings.clef.maxTaskExcerptChars);
  assert.deepEqual(Object.keys(request.questions.routing.criteria), ["stay", "escalate"]);
});

test("both engines produce results usable by the same policy boundary", async () => {
  const local = await rulesEngine.decide(input);
  assert.equal(local.engineId, "rules");
  assert.equal(local.confidence, null);
  const hosted = parseClefResult(reply(), input, settings.clef);
  assert.equal(hosted.confidence, 0.7); // Confidence is not the escalation probability.
  assert.equal(hosted.escalationProbability, 0.9);
  assert.equal(hosted.advice.suggestedEffort, "medium");
  const context = { model: input.currentModel, budget: { usedUsd: 0, nextCallReservedUsd: 0.1 } };
  assert.equal(applyRouteAdvice(policy, input.signals, input.effort, "higher", false, context, local.advice).effort, "low");
  assert.equal(applyRouteAdvice(policy, input.signals, input.effort, "higher", false, context, hosted.advice).effort, "medium");
  assert.equal(applyRouteAdvice(policy, input.signals, input.effort, "economy", true, context, hosted.advice).effort, undefined);
});

test("probability below the threshold does not escalate; maximum effort requires model resolution", () => {
  assert.equal(parseClefResult(reply(0.79), input, settings.clef).advice.action, "stay");
  const max = parseClefResult(reply(), { ...input, effort: { ...input.effort, current: "high" } }, settings.clef);
  assert.equal(max.advice.nextStep, "change_model");
  assert.equal(max.recommendedModel, null);
});

test("malformed provider results never become routing advice", () => {
  for (const mutate of [
    (r) => { r.result.answers.routing.probabilities.escalate = 7; },
    (r) => { r.result.answers.routing.probabilities.stay = 0.7; },
    (r) => { r.result.answers.routing.choice = "stay"; },
    (r) => { r.result.answers.routing.confidence = "0.99"; },
    (r) => { r.result.usage.input_tokens = -1; },
    (r) => { r.result.usage.input_tokens = 999999; },
    (r) => { r.result.model = "other-provider"; },
  ]) {
    const r = reply(); mutate(r);
    assert.throws(() => parseClefResult(r, input, settings.clef), /invalid_response/);
  }
});

test("HTTP errors make one request and do not echo credentials or response bodies", async () => {
  let calls = 0;
  const engine = createClefEngine(settings.clef, credentials, async (url, init) => {
    calls++;
    assert.equal(new URL(url).hostname, "api.cloudflare.com");
    assert.equal(init.redirect, "error");
    assert.equal(init.headers.Authorization, `Bearer ${credentials.apiToken}`);
    assert.equal(init.body.includes(credentials.apiToken), false);
    return new Response("secret provider diagnostic: " + credentials.apiToken, { status: 403 });
  });
  await assert.rejects(engine.decide(input), (e) => e.code === "http_403" && !e.message.includes(credentials.apiToken));
  assert.equal(calls, 1);
});

test("successful hosted decisions reserve and settle against the shared task budget", async () => {
  const l = ledger();
  const result = await runDecisionEngine(input, selected, policy, l, 0.1, credentials, async () => {
    assert.equal(taskBudgetUsed(l.entries()), CLEF_CALL_ALLOWANCE_USD);
    return Response.json(reply());
  });
  assert.equal(result.engineId, "clef-flash");
  assert.equal(taskBudgetUsed(l.entries()), 100 * 0.038 / 1_000_000);
});

test("insufficient combined budget, missing credentials or denied model prevents any hosted call", async () => {
  const noFetch = async () => { throw new Error("Unexpected network attempt"); };
  for (const [p, reserve, creds, code] of [
    [policy, 0.5, credentials, "task_budget_limit"],
    [policy, 0.1, {}, "missing_credentials"],
    [{ ...policy, allowedDecisionModels: [] }, 0.1, credentials, "decision_model_not_allowed"],
  ]) {
    const l = ledger();
    await assert.rejects(runDecisionEngine(input, selected, p, l, reserve, creds, noFetch), (e) => e.code === code);
    assert.equal(l.entries().length, 0);
  }
});

test("rate/quota rejection retains its allowance and never falls back to local advice", async () => {
  let calls = 0; const l = ledger();
  await assert.rejects(runDecisionEngine(input, selected, policy, l, 0.1, credentials, async () => {
    calls++; return new Response("quota", { status: 429 });
  }), (e) => e.code === "quota_or_rate_limit");
  assert.equal(calls, 1);
  assert.equal(taskBudgetUsed(l.entries()), CLEF_CALL_ALLOWANCE_USD);
});

test("mandatory failure escalation and locked windows skip unnecessary hosted consultation", async () => {
  for (const signals of [{ ...input.signals, testFailuresInWindow: 3 }, { ...input.signals, earlyEscalationAvailable: false }]) {
    const l = ledger();
    const result = await runDecisionEngine({ ...input, signals }, selected, policy, l, 0.1, {}, async () => { throw new Error("Unexpected call"); });
    assert.equal(result.engineId, "clef-flash");
    assert.ok(result.skippedReason);
    assert.equal(l.entries().length, 0);
  }
});

test("early advice cannot repeatedly raise effort inside the fresh failure window", () => {
  const advice = parseClefResult(reply(), input, settings.clef).advice;
  const signals = { ...input.signals, earlyEscalationAvailable: false };
  const context = { model: input.currentModel, budget: { usedUsd: 0, nextCallReservedUsd: 0.1 } };
  assert.equal(applyRouteAdvice(policy, signals, input.effort, "higher", false, context, advice).effort, "low");
  assert.equal(applyRouteAdvice(policy, { ...signals, toolFailuresInWindow: 3 }, input.effort, "higher", false, context,
    { action: "stay", nextStep: "none", reason: "Clef says stay" }).effort, "medium");
});

test("cancellation aborts a hosted decision and settings reject unsafe values", async () => {
  const controller = new AbortController(); controller.abort();
  const l = ledger();
  await assert.rejects(runDecisionEngine({ ...input, signal: controller.signal }, selected, policy, l, 0.1, credentials), /cancelled/);
  assert.equal(l.entries().length, 0);
  for (const clef of [{ ...settings.clef, timeoutMs: 0 }, { ...settings.clef, escalationProbabilityThreshold: NaN }, { ...settings.clef, maxTaskExcerptChars: 99999 }]) {
    assert.throws(() => validateEngineSettings({ ...settings, clef }));
  }
});

test("both engine adapters use the configured cooldown threshold", async () => {
  for (const successfulTurns of [3, 5]) {
    const configured = { ...input, cooldownThreshold: 5,
      effort: { ...input.effort, current: "high" },
      signals: { ...input.signals, successfulTurns, latestTestPassed: true } };
    const local = await rulesEngine.decide(configured);
    const hosted = parseClefResult(reply(0.1), configured, settings.clef);
    for (const result of [local, hosted]) {
      assert.equal(result.advice.action, successfulTurns === 5 ? "step_down" : "stay");
      if (successfulTurns === 5) assert.equal(result.advice.suggestedEffort, "medium");
    }
  }
});
