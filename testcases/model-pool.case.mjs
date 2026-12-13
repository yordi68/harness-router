import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "./_collect.mjs";
import { boundedModel, capResponsesPayload, codingAuthReady, loadModelPool } from "../src/routing/model-pool.ts";
import { modelKey, reportedCacheUsageUsd, reserveCacheCallUsd } from "../src/routing/cache.ts";
import { selectPhysicalModel } from "../src/routing/model-selection.ts";
import { recommendRoute } from "../src/routing/rules-engine.ts";

const read = file => JSON.parse(readFileSync(new URL("../config/" + file, import.meta.url)));
const pool = loadModelPool("google-openai", read, "1");
const google = { provider: "google", id: "gemini-3.1-flash-lite", api: "google-generative-ai",
  contextWindow: 1048576, maxTokens: 65536, cost: { input: 0.25, output: 1.5 } };
const openai = { provider: "openai", id: "gpt-5.4-mini", api: "openai-responses",
  contextWindow: 400000, maxTokens: 128000, cost: { input: 0.75, output: 4.5 } };
const economyOpenAI = { provider: "openai", id: "gpt-4o-mini", api: "openai-responses",
  contextWindow: 128000, maxTokens: 16384, cost: { input: 0.15, output: 0.6 } };

test("defaults do not require the opt-in profile or change the original allowlist", () => {
  const original = loadModelPool(undefined, file => {
    assert.notEqual(file, "google-openai.json");
    return read(file);
  });
  assert.equal(original.routing.provider, "cloudflare-workers-ai");
  assert.deepEqual(original.policy, read("policy.json"));
  assert.deepEqual(original.reporting, read("reporting.json"));
  assert.throws(() => loadModelPool("googl-openai", read), /Unknown ROUTER_MODEL_POOL/);
});

test("opt-in excludes Cloudflare coding and Clef and changes the pinned comparison only for this pool", () => {
  assert.deepEqual(pool.policy.allowedDecisionModels, []);
  assert.deepEqual(pool.policy.allowedModels, [google, openai].map(({provider,id}) => ({provider,id})));
  assert.deepEqual(pool.reporting.baselineModel, {provider: "openai", id: "gpt-5.4-mini"});
  assert.equal(pool.policy.budget.maxEstimatedUsdPerTask, 1);
  assert.equal(pool.policy.quota.allowPaidFallback, false);
  for (const change of [{openaiMaxOutputTokens:128000}, {candidates: [...pool.routing.candidates].reverse()}, {allowedModels: read("policy.json").allowedModels}]) {
    assert.throws(() => loadModelPool("google-openai", file =>
      file === "google-openai.json" ? {...read(file), ...change} : read(file), "1"), /Inconsistent/);
  }
});

test("the API profile requires explicit opt-in and a configured, non-OAuth credential", () => {
  const models = [google, openai];
  for (const flag of [undefined, "0", "true"]) {
    assert.throws(() => loadModelPool("google-openai", read, flag), /ROUTER_ALLOW_OPENAI_API/);
  }
  const optIn = {ROUTER_ALLOW_OPENAI_API:"1"};
  assert.equal(codingAuthReady(google, models, () => false, {}), true);
  assert.equal(codingAuthReady(openai, models, () => false, {}), false);
  assert.equal(codingAuthReady(openai, [], () => false, optIn), false);
  assert.equal(codingAuthReady(openai, models, () => true, optIn), false);
  assert.equal(codingAuthReady(openai, models, () => false, optIn), true);
});

test("Responses cap preserves smaller context and child limits, model registry and tool history", () => {
  const capped = boundedModel(openai, pool.openaiMaxOutputTokens);
  assert.equal(capped.maxTokens, 16384);
  assert.equal(openai.maxTokens, 128000);
  assert.equal(boundedModel(google, pool.openaiMaxOutputTokens), google);
  assert.throws(() => boundedModel({...openai, api:"openai-completions"}, 16384), /Responses/);
  const body = {model:openai.id,input:[{type:"function_call_output",call_id:"call_1",output:"Hello"}]};
  assert.deepEqual(capResponsesPayload(body, 16384), {...body, max_output_tokens:16384});
  assert.deepEqual(capResponsesPayload({...body,max_output_tokens:128000}, 2048), {...body, max_output_tokens:2048});
  assert.deepEqual(capResponsesPayload({...body,max_output_tokens:512}, 16384), {...body, max_output_tokens:512});
  assert.throws(() => capResponsesPayload({...body,max_output_tokens:-1}, 16384), /Invalid/);
});

test("Google starts minimal, sensitive work uses GPT medium or stops at the shared budget", () => {
  const candidates = pool.routing.candidates.map((config,i) => ({
    config, model:boundedModel([google,openai][i],pool.openaiMaxOutputTokens), supported:config.allowedEfforts, ready:true,
  }));
  const reserve = m => reserveCacheCallUsd(m, pool.cacheProfiles.get(modelKey(m)));
  const pick = (sensitive,usedUsd=0) => selectPhysicalModel(pool.policy, {toolFailureStreak:0,testFailureStreak:0},
    candidates[0], {current:"minimal",supported:candidates[0].supported}, sensitive,
    {action:"stay",nextStep:"none",reason:"Stay."},candidates,usedUsd,undefined,1,reserve);
  assert.equal(pick(false).model.id, google.id);
  assert.equal(pick(false).effort, "minimal");
  assert.equal(pick(false).budget.nextCallReservedUsd, 0.360448);
  const choice = pick(true);
  assert.equal(choice.model.id, openai.id);
  assert.equal(choice.effort, "medium");
  assert.equal(choice.budget.nextCallReservedUsd, 0.373728);
  assert.equal(pick(true,0.63).model, undefined);
  candidates[1].ready=false;
  assert.equal(pick(true).model, undefined);
});

test("Google and OpenAI cached usage uses the configured catalog rates", () => {
  const usage = {input:100,cacheRead:100,cacheWrite:0,output:10};
  const estimate = m => reportedCacheUsageUsd(usage, m, pool.cacheProfiles.get(modelKey(m)));
  assert.equal(estimate(google), (25 + 2.5 + 15)/1e6);
  assert.equal(estimate(openai), (75 + 7.5 + 45)/1e6);
});

test("OpenAI-only pool starts with effort off and switches on mandatory failures", () => {
  assert.throws(() => loadModelPool("openai-mini", read), /ROUTER_ALLOW_OPENAI_API/);
  const profile = loadModelPool("openai-mini", read, "1");
  assert.deepEqual(profile.policy.allowedModels, [economyOpenAI, openai].map(({ provider, id }) => ({ provider, id })));
  assert.deepEqual(profile.policy.allowedDecisionModels, []);
  const candidates = profile.routing.candidates.map((config, index) => ({
    config, model: boundedModel([economyOpenAI, openai][index], profile.openaiMaxOutputTokens),
    supported: index === 0 ? ["off"] : ["off", "low", "medium", "high", "xhigh"], ready: true,
  }));
  const [source, target] = candidates;
  const reserve = model => reserveCacheCallUsd(model, profile.cacheProfiles.get(modelKey(model)));
  const pick = (toolFailureStreak, sensitive = false, usedUsd = 0, recentFailedTests = 0, noWorkspaceActionAfterReminder = false) => {
    const signals = { toolFailureStreak, testFailureStreak: 0, recentFailedTests, noWorkspaceActionAfterReminder };
    const effort = { current: source.config.initialEffort, supported: source.supported };
    return selectPhysicalModel(profile.policy, signals, source, effort, sensitive,
      recommendRoute(signals, effort), candidates, usedUsd, undefined, 1, reserve);
  };
  assert.equal(pick(0).model.id, economyOpenAI.id);
  assert.equal(pick(0).effort, "off");
  assert.equal(pick(2, false, 0, 2).model.id, economyOpenAI.id);
  assert.equal(pick(3).model.id, openai.id);
  assert.equal(pick(3).effort, "medium");
  assert.equal(pick(0, true).effort, "medium");
  const noWork = pick(0, false, 0, 0, true);
  assert.equal(noWork.model.id, openai.id);
  assert.equal(noWork.effort, "medium");
  assert.equal(noWork.policyDecision.rule, "workspace_action_escalation");
  assert.equal(pick(0, false, 0.65, 0, true).model, undefined);
  assert.equal(pick(3, false, 0.65).model, undefined);
  target.ready = false;
  assert.equal(pick(3).model, undefined);
});

test("extension applies the Responses wire limit and refuses Clef even if Cloudflare credentials exist", async () => {
  const {default: register} = await import("../src/index.ts");
  const saved = {...process.env};
  const handlers = new Map();
  const commands = new Map();
  try {
    Object.assign(process.env, { ROUTER_MODEL_POOL:"google-openai", ROUTER_ALLOW_OPENAI_API:"1",
      CLOUDFLARE_ACCOUNT_ID:"0".repeat(32), CLOUDFLARE_API_TOKEN:"placeholder" });
    register({
      registerCommand: (name, command) => commands.set(name, command),
      registerProvider: () => assert.fail("Cloudflare must not be registered"),
      registerVirtualModel() {},
      on: (name, handler) => handlers.set(name, handler),
    });
    const hook = handlers.get("before_provider_request");
    const openaiBody = {model:openai.id, max_output_tokens:128000, input:[{role:"user",content:"Hello"}]};
    assert.deepEqual(hook({payload:openaiBody}), {...openaiBody, max_output_tokens:16384});
    assert.equal(hook({payload:{model:google.id}}), undefined);
    assert.equal(hook({payload:{model:economyOpenAI.id}}), undefined);
    await assert.rejects(commands.get("route").handler("engine clef-flash", {}), /Clef is disabled/);
    process.env.ROUTER_MODEL_POOL = "openai-mini";
    register({
      registerCommand() {},
      registerProvider: () => assert.fail("Cloudflare must not be registered"),
      registerVirtualModel() {},
      on: (name, handler) => handlers.set(name, handler),
    });
    const miniHook = handlers.get("before_provider_request");
    assert.deepEqual(miniHook({payload:{model:economyOpenAI.id}}),
      {model:economyOpenAI.id, max_output_tokens:16384});
    assert.deepEqual(miniHook({payload:openaiBody}), {...openaiBody, max_output_tokens:16384});
  } finally {
    for (const key of ["ROUTER_MODEL_POOL","ROUTER_ALLOW_OPENAI_API","CLOUDFLARE_ACCOUNT_ID","CLOUDFLARE_API_TOKEN"]) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
  }
});
