import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "./_collect.mjs";
import { allowedEfforts, selectPhysicalModel, validateRoutingSettings } from "../src/routing/model-selection.ts";
import { validatePolicy } from "../src/routing/policy.ts";
import { registerCloudflareCoding } from "../src/providers/cloudflare-coding.ts";

const policy = validatePolicy(JSON.parse(readFileSync(new URL("../config/policy.json", import.meta.url))));
const settings = validateRoutingSettings(JSON.parse(readFileSync(new URL("../config/request-routing.json", import.meta.url))));
const pool = settings.candidates.map((config) => ({ config, ready: true,
  supported: config.allowedEfforts,
  model: { provider: config.provider, id: config.model, contextWindow: 1000, maxTokens: 100,
    cost: { input: config.tier === "economy" ? 0.0605 : 0.25, output: config.tier === "economy" ? 0.4 : 1.5 } } }));
const [cheap, higher] = pool;
const zero = { toolFailureStreak: 0, testFailureStreak: 0 };
const stay = { action: "stay", nextStep: "none", reason: "Stay." };
function select({ signals = zero, current = cheap, effort = { current: "off", supported: ["off"] }, sensitive = false, advice = stay, candidates = pool, used = 0 } = {}) {
  return selectPhysicalModel(policy, signals, current, effort, sensitive, advice, candidates, used);
}

test("ordinary work starts with the cheaper configured model", () => {
  const result = select();
  assert.equal(result.model.id, cheap.model.id);
  assert.equal(result.effort, "off");
  assert.equal(result.switched, false);
});

test("unmanaged GLM effort cannot inherit generic catalog reasoning controls", () => {
  assert.deepEqual(allowedEfforts(cheap.config, ["off", "minimal", "low", "medium", "high"]), ["off"]);
});

test("three failures on the economy model resolve to a concrete stronger model", () => {
  const result = select({ signals: { ...zero, testFailureStreak: 3 } });
  assert.equal(result.policyDecision.rule, "failure_escalation");
  assert.equal(result.model.id, higher.model.id);
  assert.equal(result.switched, true);
  assert.equal(result.effort, "low");
  assert.ok(result.estimates.stayReservedUsd > 0);
  assert.ok(result.estimates.switchReservedUsd > result.estimates.stayReservedUsd);
  assert.equal(result.budget.nextCallReservedUsd, result.estimates.switchReservedUsd);
});

test("mandatory escalation selects the target's configured default effort", () => {
  const configured = validateRoutingSettings({
    provider: "openai", model: "gpt-4o-mini", tier: "economy", initialEffort: "off", allowedEfforts: ["off"],
    candidates: [
      { provider: "openai", model: "gpt-4o-mini", tier: "economy", initialEffort: "off", allowedEfforts: ["off"] },
      { provider: "openai", model: "gpt-5.4-mini", tier: "higher", initialEffort: "low", defaultEffort: "medium",
        allowedEfforts: ["low", "medium", "high"] },
    ],
  });
  const models = configured.candidates.map((config) => ({ config, ready: true, supported: config.allowedEfforts,
    model: { provider: config.provider, id: config.model, contextWindow: 1000, maxTokens: 100,
      cost: { input: config.tier === "economy" ? 0.15 : 0.75, output: config.tier === "economy" ? 0.6 : 4.5 } } }));
  const openaiPolicy = { ...policy, allowedModels: configured.candidates.map((config) => ({ provider: config.provider, id: config.model })) };
  const result = selectPhysicalModel(openaiPolicy, { ...zero, testFailureStreak: 3 }, models[0],
    { current: "off", supported: ["off"] }, false, stay, models, 0);
  assert.equal(result.model.id, "gpt-5.4-mini");
  assert.equal(result.effort, "medium");
  const settle = selectPhysicalModel(openaiPolicy, { ...zero, testFailureStreak: 1, unresolvedTestFailureAtSettle: true },
    models[0], { current: "off", supported: ["off"] }, false, stay, models, 0);
  assert.equal(settle.model.id, "gpt-5.4-mini");
  assert.equal(settle.effort, "medium");
  assert.equal(settle.policyDecision.rule, "settle_test_failure_escalation");
  assert.throws(() => validateRoutingSettings({
    provider: "openai", model: "gpt-4o-mini", tier: "economy", initialEffort: "off", allowedEfforts: ["off"],
    candidates: [
      { provider: "openai", model: "gpt-4o-mini", tier: "economy", initialEffort: "off", allowedEfforts: ["off"] },
      { provider: "openai", model: "gpt-5.4-mini", tier: "higher", initialEffort: "low", defaultEffort: "high",
        allowedEfforts: ["low", "medium"] },
    ],
  }), /Invalid/);
});

test("sensitive work switches immediately and checks the target's medium effort floor", () => {
  const result = select({ sensitive: true });
  assert.equal(result.model.id, higher.model.id);
  assert.equal(result.effort, "medium");
  assert.equal(result.policyDecision.rule, "sensitive_path_floor");
  assert.equal(result.targetPolicy.rule, "sensitive_path_floor");
});

test("effort still increases before any model switch when the current model supports it", () => {
  const result = select({ current: higher, effort: { current: "low", supported: higher.supported }, signals: { ...zero, toolFailureStreak: 3 } });
  assert.equal(result.model.id, higher.model.id);
  assert.equal(result.effort, "medium");
  assert.equal(result.switched, false);
});

test("an exhausted higher model cannot silently fall back to economy", () => {
  const result = select({ current: higher, effort: { current: "high", supported: higher.supported }, signals: { ...zero, testFailureStreak: 3 } });
  assert.equal(result.model, undefined);
  assert.equal(result.considered.length, 0);
});

test("missing credentials never become a reason to bypass a floor or escalation", () => {
  const unavailable = { ...higher, ready: false };
  for (const args of [{ sensitive: true }, { signals: { ...zero, toolFailureStreak: 3 } }]) {
    const result = select({ ...args, candidates: [cheap, unavailable] });
    assert.equal(result.model, undefined);
    assert.equal(result.considered[0].rule, "credentials_unavailable");
  }
  assert.equal(select({ current: { ...cheap, ready: false } }).model, undefined);
});

test("unknown price, unknown ledger and unaffordable upgrade pause dispatch", () => {
  for (const args of [
    { used: 0.5 },
    { candidates: [cheap, { ...higher, model: { ...higher.model, cost: { input: NaN, output: 1 } } }] },
  ]) {
    assert.equal(select({ ...args, sensitive: true }).model, undefined);
  }
  assert.equal(selectPhysicalModel(policy, zero, cheap, { current: "off", supported: ["off"] }, true, stay, pool, undefined).model, undefined);
});

test("the actual target must be allowlisted and meet the sensitive effort floor", () => {
  for (const target of [
    { ...higher, model: { ...higher.model, provider: "not-allowed" } },
    { ...higher, supported: ["low"] },
  ]) assert.equal(select({ sensitive: true, candidates: [cheap, target] }).model, undefined);
});

test("cooldown remains on the stronger physical model and honors policy's effort floor", () => {
  const advice = { action: "step_down", nextStep: "decrease_effort", suggestedEffort: "minimal", reason: "Cheaper." };
  const result = select({ current: higher, effort: { current: "medium", supported: higher.supported },
    signals: { ...zero, successfulTurns: 3, latestTestPassed: true }, sensitive: true, advice });
  assert.equal(result.model.id, higher.model.id);
  assert.equal(result.effort, "medium");
  assert.equal(result.switched, false);
});

test("legacy one-model overrides remain valid and cannot invent a switching target", () => {
  const legacy = validateRoutingSettings({ provider: "google", model: "gemini-3.1-flash-lite", tier: "higher", initialEffort: "low" });
  assert.equal(legacy.candidates.length, 1);
  assert.equal(select({ sensitive: true, candidates: [cheap] }).model, undefined);
});

test("routing settings reject malformed, duplicate or contradictory candidate definitions", () => {
  for (const value of [null, {}, { ...settings, candidates: [] }, { ...settings, candidates: [...settings.candidates, cheap.config] },
    { ...settings, tier: "higher" }, { ...settings, allowedEfforts: ["medium"] },
    { ...settings, candidates: [ { ...cheap.config, allowedEfforts: ["off", "off"] }, higher.config ] }]) {
    assert.throws(() => validateRoutingSettings(value));
  }
});

test("Cloudflare registration maps the existing token without exposing or sending it", () => {
  const registrations = [];
  const api = { registerProvider: (...args) => registrations.push(args) };
  registerCloudflareCoding(api, {});
  assert.equal(registrations.length, 0);
  registerCloudflareCoding(api, { CLOUDFLARE_ACCOUNT_ID: "0".repeat(32), CLOUDFLARE_API_TOKEN: "test-token" });
  const [name, config] = registrations[0];
  assert.equal(name, "cloudflare-workers-ai");
  assert.equal(config.apiKey, "$CLOUDFLARE_API_TOKEN");
  assert.equal(JSON.stringify(config).includes("test-token"), false);
  assert.equal(config.models[0].compat.supportsReasoningEffort, false);
  assert.equal(config.models[0].thinkingLevelMap.medium, null);
});

test("a fresh failure window prevents immediate repeated escalation on the stronger model", () => {
  const result = select({ current: higher, effort: { current: "low", supported: higher.supported },
    signals: { ...zero, testFailureStreak: 3, testFailuresInWindow: 0, earlyEscalationAvailable: false },
    advice: { action: "step_up", nextStep: "change_model", reason: "Try escalating again immediately." } });
  assert.equal(result.effort, "low");
  assert.equal(result.switched, false);
});

test("restart preserves the higher executed tier despite another branch's lower choice", async () => {
  const { default: register } = await import("../src/index.ts");
  const handlers = new Map(), commands = new Map();
  const entries = [{ type: "custom", customType: "routed-harness-decision", data: {
    id: "active", blocked: false, chosenEffort: "medium", model: { provider: higher.model.provider, id: higher.model.id },
  } }];
  const otherBranch = { type: "custom", customType: "routed-harness-decision", data: {
    id: "other", blocked: false, chosenEffort: "off", model: { provider: cheap.model.provider, id: cheap.model.id },
  } };
  let selected, level = "off";
  const ctx = { ui: { notify() {}, setStatus() {} },
    sessionManager: { getEntries: () => [...entries, otherBranch], getBranch: () => entries, getSessionId: () => "offline-unit-session" },
    modelRegistry: { find: (provider, id) => ({ provider, id }) } };
  register({ on: (name, handler) => handlers.set(name, handler), registerCommand: (name, command) => commands.set(name, command),
    registerVirtualModel() {}, registerProvider() {}, appendEntry() {},
    setModel: async (model) => { selected = model; return true; },
    getThinkingLevel: () => level, setThinkingLevel: (value) => { level = value; } });
  handlers.get("session_start")({}, ctx);
  await commands.get("route").handler("off", ctx);
  assert.deepEqual(selected, { provider: higher.model.provider, id: higher.model.id });
  assert.equal(level, "medium");
  await commands.get("route").handler("on", ctx);
  assert.deepEqual(selected, { provider: "routed-harness", id: "auto" });
  assert.equal(level, "medium");
});
