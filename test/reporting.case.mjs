import assert from "node:assert/strict";
import { test } from "./_collect.mjs";
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildEvidence, exportEvidence, formatReceipt, latestTaskOutcome, validateReportingSettings } from "../src/routing/reporting.ts";

const coding = { provider: "cloudflare-workers-ai", id: "@cf/zai-org/glm-4.7-flash" };
const baseline = { provider: "google", id: "gemini-3.1-flash-lite" };
const options = { taskId: "synthetic-task", baselineModel: baseline, evidenceKind: "scripted-offline", nowMs: 1000 };
const entry = (type, data) => ({ type: "custom", customType: `routed-harness-${type}`, data });
const decision = (id = "d1", extra = {}) => entry("decision", { id, startedAtMs: 100, routedAtMs: 150, blocked: false,
  model: coding, chosenEffort: "off", switched: true, policyVersion: "test", engineAdvice: { action: "stay" },
  policyDecision: { rule: "test_floor" }, baselinePriceSnapshot: { ...baseline, cost: { input: 2, output: 5 } }, ...extra });
const reservation = (id = "d1", usd = 0.1) => entry("budget-reserved", { decisionId: id, purpose: "coding", model: coding, usd });
const response = (id = "d1", extra = {}) => entry("response", { decisionId: id, provider: coding.provider, model: coding.id,
  completedAtMs: 350, stopReason: "stop", usage: { input: 100, cacheRead: 80, cacheWrite: 20, output: 10 }, ...extra });
const settled = (id = "d1", usd = 0.004) => entry("budget-settled", { decisionId: id, usd });
const engine = (id = "d1") => entry("engine", { decisionId: id, selectedEngine: "rules", input: { signals: { successfulTurns: 3 }, taskExcerpt: "Synthetic bounded task." }, result: { confidence: null } });
const fixture = () => [engine(), decision(), reservation(), response(), settled()];

function close(actual, expected) { assert.ok(Math.abs(actual - expected) < 1e-12, `${actual} != ${expected}`); }

test("trace correlates engine, policy, response, costs and explicit outcome in one decision row", () => {
  const result = buildEvidence([...fixture(), entry("outcome", { status: "failed", source: "user-reported", atMs: 500 })], options);
  assert.equal(result.trace.length, 1);
  const row = result.trace[0];
  assert.equal(row.engineCalls[0].input.signals.successfulTurns, 3);
  assert.equal(row.decision.policyDecision.rule, "test_floor");
  assert.equal(row.responses[0].usage.cacheRead, 80);
  assert.equal(row.accounting.codingSettledEstimatedUsd, 0.004);
  assert.equal(row.outcome.status, "failed");
  assert.equal(row.completeness.legacy, false);
});

test("receipt keeps completed responses separate from a passed task", () => {
  const { receipt } = buildEvidence(fixture(), options);
  assert.equal(receipt.outcome.status, "unknown");
  assert.equal(receipt.modelMix[0].successfulResponses, 1);
  assert.equal(receipt.decisions.successfulModelSwitches, 1);
  close(receipt.accounting.ledgerTotalUsd, 0.004);
  close(receipt.usage.cacheHitRate, 0.4);
  close(receipt.pinnedBaseline.estimatedUsd, 0.00045);
  assert.equal(receipt.timing.medianCallLatencyMs, 200);
  assert.equal(receipt.timing.sessionWallClockMs, 900);
  assert.match(formatReceipt(receipt), /outcome unknown/);
  assert.match(formatReceipt(receipt), /same-token estimate/);
});

test("hosted calls share the task ledger and are linked to their coding decision", () => {
  const entries = [...fixture(), entry("budget-reserved", { decisionId: "hosted-1", routingDecisionId: "d1", purpose: "decision-engine", model: { provider: "cloudflare-workers-ai", id: "clef" }, usd: 0.002 }), settled("hosted-1", 0.001)];
  const { trace, receipt } = buildEvidence(entries, options);
  close(receipt.accounting.ledgerTotalUsd, 0.005);
  close(receipt.accounting.codingSettledEstimatedUsd, 0.004);
  close(receipt.accounting.hostedDecisionSettledEstimatedUsd, 0.001);
  assert.equal(trace[0].accounting.hostedDecisionCalls[0].callId, "hosted-1");
  assert.equal(receipt.decisionModelMix[0].calls, 1);
});

test("an aborted zero-usage response retains allowance and cannot become free baseline work", () => {
  const entries = [decision(), reservation(), response("d1", { stopReason: "aborted", usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } })];
  const { receipt } = buildEvidence(entries, options);
  assert.equal(receipt.accounting.retainedAllowanceUsd, 0.1);
  assert.equal(receipt.accounting.ledgerTotalUsd, 0.1);
  assert.equal(receipt.modelMix[0].abortedResponses, 1);
  assert.equal(receipt.decisions.successfulModelSwitches, 0);
  assert.equal(receipt.pinnedBaseline.estimatedUsd, null);
  assert.equal(receipt.usage.cacheHitRate, null);
});

test("blocked engine failures remain traceable and retain hosted allowances", () => {
  const entries = [engine("blocked"), decision("blocked", { blocked: true, model: null, phase: "engine", errorCode: "http_429" }),
    entry("budget-reserved", { decisionId: "hosted", routingDecisionId: "blocked", purpose: "decision-engine", usd: 0.002 })];
  const { trace, receipt } = buildEvidence(entries, options);
  assert.equal(trace.length, 1);
  assert.equal(receipt.decisions.dispatched, 0);
  assert.equal(receipt.decisions.blocked, 1);
  assert.equal(receipt.accounting.ledgerTotalUsd, 0.002);
  assert.equal(trace[0].accounting.hostedDecisionCalls[0].settledEstimatedUsd, null);
});

test("unmatched direct calls, duplicate responses and identity mismatch remain incomplete", () => {
  for (const entries of [[decision("d1", { reason: "direct" }), reservation()],
    [decision(), reservation(), response(), response()],
    [decision(), reservation(), response("d1", { provider: "other" })]]) {
    const { receipt } = buildEvidence(entries, options);
    assert.equal(receipt.usage.missingOrUntrustedCalls, 1);
    assert.equal(receipt.pinnedBaseline.estimatedUsd, null);
    assert.equal(receipt.modelMix[0].missingOrAmbiguousResponses, 1);
  }
});

test("invalid usage or missing baseline price metadata cannot silently become a zero estimate", () => {
  for (const entries of [[decision(), reservation(), response("d1", { usage: { input: 1, output: 1 } }), settled()],
    [decision("d1", { baselinePriceSnapshot: null }), reservation(), response(), settled()],
    [decision("d1", { baselinePriceSnapshot: { ...baseline, id: "changed-baseline", cost: { input: 1, output: 1 } } }), reservation(), response(), settled()]]) {
    assert.equal(buildEvidence(entries, options).receipt.pinnedBaseline.estimatedUsd, null);
  }
});

test("receipt includes all session branches and the ledger's maximum duplicate amounts", () => {
  const entries = [...fixture(), decision("branch-two", { chosenEffort: "medium", switched: false }), reservation("branch-two", 0.2),
    reservation("branch-two", 0.1), response("branch-two"), settled("branch-two", 0.01), settled("branch-two", 0.001)];
  const { receipt } = buildEvidence(entries, options);
  assert.equal(receipt.decisions.dispatched, 2);
  assert.equal(receipt.modelMix[0].requests, 2);
  assert.deepEqual({ ...receipt.modelMix[0].efforts }, { off: 1, medium: 1 });
  close(receipt.accounting.ledgerTotalUsd, 0.014);
});

test("legacy ledger gaps remain unknown, and old unlinked engine records stay in events", () => {
  const entries = [decision("old", { startedAtMs: undefined, routedAtMs: undefined, baselinePriceSnapshot: undefined }), response("old"),
    entry("engine", { input: { signals: {} } })];
  const result = buildEvidence(entries, options);
  assert.equal(result.receipt.accounting.ledgerTotalUsd, null);
  assert.equal(result.receipt.pinnedBaseline.estimatedUsd, null);
  assert.equal(result.receipt.timing.sessionWallClockMs, null);
  assert.equal(result.receipt.coverage.orphanEngineRecords, 1);
  assert.equal(result.events.length, 3);
});

test("exports include only routing evidence, not assistant/tool contents or arbitrary extension entries", () => {
  const entries = [...fixture(), { type: "message", message: { role: "assistant", content: "PRIVATE_RAW_RESPONSE" } },
    { type: "message", message: { role: "toolResult", content: "PRIVATE_FILE" } },
    entry("unknown-extension-data", { password: "PRIVATE_SECRET" })];
  const result = buildEvidence(entries, options);
  const serialized = JSON.stringify(result);
  assert.equal(serialized.includes("PRIVATE_"), false);
  assert.equal(result.events.length, fixture().length);
});

test("outcome is explicit, survives snapshots, and can be reopened without resetting accounting", () => {
  const final = entry("outcome", { status: "passed", source: "user-reported", atMs: 600 });
  const entries = [...fixture(), final];
  assert.equal(buildEvidence(entries, options).receipt.timing.sessionWallClockMs, 500);
  assert.equal(latestTaskOutcome(entries).status, "passed");
  const resumed = [...entries, entry("outcome", { status: "unknown", source: "routing_resumed", atMs: 700 })];
  assert.equal(buildEvidence(resumed, options).receipt.outcome.status, "unknown");
  close(buildEvidence(resumed, options).receipt.accounting.ledgerTotalUsd, 0.004);
});

test("empty sessions and zero token counts retain meaningful unknown values", () => {
  const empty = buildEvidence([], options).receipt;
  assert.equal(empty.usage.cacheHitRate, null);
  assert.equal(empty.pinnedBaseline.estimatedUsd, null);
  assert.equal(empty.timing.medianCallLatencyMs, null);
  const zero = buildEvidence([decision(), reservation(), response("d1", { usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } }), settled("d1", 0)], options).receipt;
  assert.equal(zero.pinnedBaseline.estimatedUsd, 0);
  assert.equal(zero.usage.cacheHitRate, null);
});

test("each export is a private new bundle, preserving previous exports and unrelated files", () => {
  const directory = mkdtempSync(join(tmpdir(), "router-reporting-"));
  try {
    writeFileSync(join(directory, "keep.txt"), "existing");
    const bundle = buildEvidence(fixture(), options);
    const first = exportEvidence(directory, bundle), second = exportEvidence(directory, bundle);
    assert.notEqual(first.directory, second.directory);
    assert.equal(readFileSync(join(directory, "keep.txt"), "utf8"), "existing");
    assert.equal(readFileSync(first.decisions, "utf8").trim().split("\n").length, 1);
    assert.equal(JSON.parse(readFileSync(first.receipt, "utf8")).taskId, options.taskId);
    assert.equal(statSync(first.receipt).mode & 0o777, 0o600);
    assert.equal(readdirSync(directory).length, 3);
    assert.equal(readFileSync(first.events, "utf8").trim().split("\n").length, fixture().length);
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

test("reporting configuration and evidence identity reject invalid values", () => {
  assert.equal(validateReportingSettings({ baselineModel: baseline, receiptOnAgentSettled: true }).baselineModel.id, baseline.id);
  for (const value of [null, {}, { baselineModel: { provider: "", id: "x" }, receiptOnAgentSettled: true },
    { baselineModel: baseline, receiptOnAgentSettled: "true" }]) assert.throws(() => validateReportingSettings(value));
  assert.throws(() => buildEvidence([], { ...options, taskId: "" }));
  assert.throws(() => buildEvidence([], { ...options, nowMs: NaN }));
});

test("a resumed routing attempt reopens the reported outcome and records preflight failures", async (t) => {
  const directory = mkdtempSync(join(tmpdir(), "router-reporting-shared-"));
  const previous = { task: process.env.ROUTER_TASK_ID, directory: process.env.ROUTER_BUDGET_DIR };
  process.env.ROUTER_TASK_ID = "reporting-preflight"; process.env.ROUTER_BUDGET_DIR = directory;
  t.after(() => {
    for (const [key,value] of [["ROUTER_TASK_ID",previous.task],["ROUTER_BUDGET_DIR",previous.directory]]) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
    rmSync(directory,{recursive:true,force:true});
  });
  const { default: register } = await import("../src/index.ts");
  const entries = [entry("outcome", { status: "passed", source: "user-reported", atMs: 1 }), reservation("older", 0.1)];
  let router;
  register({ on() {}, registerCommand() {}, registerProvider() {}, registerVirtualModel: (model) => { router = model; },
    appendEntry: (customType, data) => entries.push({ type: "custom", customType, data }) });
  const ctx = { sessionManager: { getEntries: () => entries, getSessionId: () => "reporting-preflight-session" }, modelRegistry: { find: () => undefined } };
  await assert.rejects(router.route({ reason: "user", thinkingLevel: "off" }, ctx), /not in Pi's catalog/);
  const result = buildEvidence(entries, { ...options, nowMs: Date.now() });
  assert.equal(result.receipt.outcome.status, "unknown");
  assert.equal(result.receipt.outcome.source, "routing_resumed");
  assert.equal(result.trace[0].decision.phase, "preflight");
  assert.equal(result.trace[0].decision.blocked, true);
  assert.equal(result.receipt.accounting.ledgerTotalUsd, 0.1);
});

test("an invalid ledger makes headline accounting unknown while preserving labelled known subtotals", () => {
  const { receipt } = buildEvidence([...fixture(), entry("budget-settled", { decisionId: "missing-reservation", usd: 0.03 })], options);
  assert.equal(receipt.accounting.ledgerValid, false);
  assert.equal(receipt.accounting.routedLedgerReconciled, false);
  assert.equal(receipt.accounting.ledgerTotalUsd, null);
  assert.equal(receipt.accounting.settledEstimatedUsd, null);
  assert.equal(receipt.accounting.retainedAllowanceUsd, null);
  assert.equal(receipt.accounting.knownSettledSubtotalUsd, 0.004);
});

test("latency target totals are recomputed from correlated timestamps and preserve unknown calls", () => {
  const entries = [decision("d1", { startedAtMs: 100, latencyTargetMs: 300 }), reservation(), response("d1", { completedAtMs: 400 }), settled(),
    decision("d2", { startedAtMs: 100, latencyTargetMs: 300 }), reservation("d2"), response("d2", { completedAtMs: 401 }), settled("d2"),
    decision("legacy", {}), reservation("legacy")];
  const target = buildEvidence(entries, options).receipt.latencyTarget;
  assert.equal(target.targetMs, 300); assert.equal(target.metCalls, 1); assert.equal(target.missedCalls, 1); assert.equal(target.unknownCalls, 1);
});
