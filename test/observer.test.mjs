import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import register from "../src/index.ts";
import { evaluatePolicy } from "../src/routing/policy.ts";
import { loadModelPool } from "../src/routing/model-pool.ts";
import { SharedBudget } from "../src/routing/shared-budget.ts";

// Node strips the type-only Pi import. These checks do not run Pi on the host.

function observer(googleOpenAI = false) {
  const handlers = new Map();
  const commands = new Map();
  const messages = [];
  const entries = [];
  let toolCallId = 0;
  const ctx = {
    ui: { notify: (message) => messages.push(message), setStatus() {} },
    sessionManager: { getEntries: () => entries, getBranch: () => entries, getSessionId: () => "offline-unit-session" },
  };
  const pool = process.env.ROUTER_MODEL_POOL;
  const allow = process.env.ROUTER_ALLOW_OPENAI_API;
  if (googleOpenAI) {
    process.env.ROUTER_MODEL_POOL = "google-openai";
    process.env.ROUTER_ALLOW_OPENAI_API = "1";
  }
  try {
    register({
      on: (name, handler) => handlers.set(name, handler),
      registerCommand: (name, command) => commands.set(name, command),
      appendEntry: (customType, data) => entries.push({ type: "custom", customType, data }),
      registerVirtualModel() {},
      registerProvider() {},
    });
  } finally {
    if (pool === undefined) delete process.env.ROUTER_MODEL_POOL;
    else process.env.ROUTER_MODEL_POOL = pool;
    if (allow === undefined) delete process.env.ROUTER_ALLOW_OPENAI_API;
    else process.env.ROUTER_ALLOW_OPENAI_API = allow;
  }
  return {
    entries,
    selectEngine: (name) => commands.get("route").handler(`engine ${name}`, ctx),
    route: (args) => commands.get("route").handler(args, ctx),
    settled: () => handlers.get("agent_settled")({ aborted: false }, ctx),
    startAgent: () => handlers.get("agent_start")({}, ctx),
    latestMessage: () => messages.at(-1),
    finish: (toolName, isError, command) => {
      const id = `mock-${++toolCallId}`;
      handlers.get("tool_execution_start")({ toolCallId: id, toolName, args: command === undefined ? {} : { command } }, ctx);
      return handlers.get("tool_execution_end")({ toolCallId: id, toolName, isError, result: {} }, ctx);
    },
    start: () => handlers.get("session_start")({}, ctx),
    touch: (path) => handlers.get("tool_call")({ toolName: "read", input: { path } }, ctx),
    compact: (reason = "manual") => handlers.get("session_compact")({ reason, willRetry: false, fromExtension: false, compactionEntry: { summary: "Synthetic checkpoint", firstKeptEntryId: "fixture", tokensBefore: 200 } }, ctx),
    navigate: () => handlers.get("session_tree")({}, ctx),
    selectModel: (model, source = "user") => handlers.get("model_select")(model ? { model, source } : {}, ctx),
    startTurn: () => handlers.get("turn_start")({}, ctx),
    endTurn: (outcome = "completed") => handlers.get("turn_end")({ outcome }, ctx),
    changeEffort: (previousLevel, level) => handlers.get("thinking_level_select")(
      { previousLevel, level }, ctx,
    ),
    async status() {
      await commands.get("route").handler("", ctx);
      return messages.at(-1);
    },
  };
}

test("a successful read between two failures preserves both failures", async () => {
  const plugin = observer();
  plugin.start();
  plugin.finish("bash", true);
  plugin.finish("read", false);
  plugin.finish("edit", true);
  const status = await plugin.status();
  assert.match(status, /Completed tool calls: 3\./);
  assert.match(status, /Tool failure streak: 2 /);
});

test("a successful non-read resets the streak before the next failure", async () => {
  const plugin = observer();
  plugin.finish("read", true);
  plugin.finish("bash", true);
  plugin.finish("edit", false);
  assert.match(await plugin.status(), /Tool failure streak: 0 /);
  plugin.finish("write", true);
  assert.match(await plugin.status(), /Tool failure streak: 1 /);
});

test("reloading the same session preserves failure counters", async () => {
  const plugin = observer();
  plugin.finish("read", true);
  plugin.finish("bash", true, "npm test");
  plugin.start();
  const status = await plugin.status();
  assert.match(status, /Completed tool calls: 2\./);
  assert.match(status, /Tool failure streak: 2 /);
  assert.match(status, /Test-command failure streak: 1\./);
  assert.match(status, /New test failures in effort window: 1\./);
});

test("test failures survive successful reads, edits, and unrelated commands", async () => {
  const plugin = observer();
  plugin.finish("bash", true, "npm test");
  plugin.finish("read", false);
  plugin.finish("edit", false);
  plugin.finish("bash", false, "ls");
  assert.match(await plugin.status(), /Test-command failure streak: 1\./);
  plugin.finish("bash", true, "npm test");
  assert.match(await plugin.status(), /Test-command failure streak: 2\./);
  plugin.finish("bash", false, "npm test");
  assert.match(await plugin.status(), /Test-command failure streak: 0\./);
});

test("test arguments are recognized while compound commands cannot clear failures", async () => {
  const plugin = observer();
  plugin.finish("bash", true, "pytest");
  plugin.finish("bash", true, "python3 -m unittest discover tests");
  plugin.finish("bash", false, "npm test && echo done");
  plugin.finish("read", false, "pytest");
  assert.match(await plugin.status(), /Test-command failure streak: 2\./);
  plugin.finish("bash", false, "  pytest -q tests/  ");
  assert.match(await plugin.status(), /Test-command failure streak: 0\./);
});

function previewEarlyPolicy(plugin) {
  const { policy } = loadModelPool("google-openai",
    file => JSON.parse(readFileSync(new URL(`../config/${file}`, import.meta.url), "utf8")), "1");
  const { state } = plugin.entries.findLast(entry => entry.customType === "routed-harness-signals").data;
  return evaluatePolicy(policy, { action: "stay", nextStep: "none", reason: "fixture advice" },
    false, "economy", { current: "minimal", supported: ["minimal", "low"] }, {
      ...state,
      recentFailedTests: state.recentEarlyEvidence.filter(e => e === "test_failure").length,
      recentFailedWork: state.recentEarlyEvidence.filter(e => e === "work_failure").length,
    });
}

test("one test failure and a distinct work failure trigger a single early policy step", async () => {
  const plugin = observer(true);
  plugin.finish("bash", true, "python3 -m unittest discover tests");
  plugin.finish("bash", true, "grep -n pattern file");
  assert.equal(previewEarlyPolicy(plugin).advice.action, "stay");

  plugin.finish("edit", true);
  plugin.finish("bash", false, "ls");
  plugin.start();
  assert.equal(previewEarlyPolicy(plugin).advice.suggestedEffort, "low");
  assert.match(previewEarlyPolicy(plugin).advice.reason, /corroborated failures \(tests: 1, other work: 1\)/);

  plugin.changeEffort("minimal", "low");
  plugin.finish("bash", true, "pytest -q");
  plugin.finish("write", true);
  assert.equal(previewEarlyPolicy(plugin).advice.action, "stay");
});

test("a fresh passing test or expiring the tool window clears early evidence", async () => {
  const plugin = observer(true);
  plugin.finish("bash", true, "pytest tests/");
  for (let i = 0; i < 8; i++) plugin.finish("read", false);
  plugin.finish("bash", true, "python3 -m unittest discover tests");
  assert.equal(previewEarlyPolicy(plugin).advice.action, "stay");

  plugin.finish("bash", true, "pytest tests/");
  assert.equal(previewEarlyPolicy(plugin).advice.suggestedEffort, "low");
  plugin.finish("bash", false, "pytest tests/");
  assert.equal(previewEarlyPolicy(plugin).advice.action, "stay");
});

test("route advice sees test failures across edits and clears after tests pass", async () => {
  const plugin = observer();
  for (let attempt = 0; attempt < 3; attempt += 1) {
    plugin.finish("bash", true, "npm test");
    plugin.finish("edit", false);
  }
  const status = await plugin.status();
  assert.match(status, /Tool failure streak: 0 /);
  assert.match(status, /Advice: step_up\./);
  assert.match(status, /Physical-model pool: 2;/);
  plugin.finish("bash", false, "npm test");
  assert.match(await plugin.status(), /Advice: stay\./);
});

test("confirmed effort increase requires three fresh failures and preserves the full streak", async () => {
  const plugin = observer();
  for (let i = 0; i < 3; i += 1) plugin.finish("bash", true, "npm test");
  assert.match(await plugin.status(), /Advice: step_up\./);
  // Merely displaying advice must not consume the evidence.
  assert.match(await plugin.status(), /Advice: step_up\./);
  plugin.changeEffort("low", "medium");
  let status = await plugin.status();
  assert.match(status, /Test-command failure streak: 3\./);
  assert.match(status, /New test failures in effort window: 0\./);
  assert.match(status, /Advice: stay\./);
  for (let i = 0; i < 2; i += 1) plugin.finish("bash", true, "npm test");
  plugin.finish("edit", false);
  assert.match(await plugin.status(), /Advice: stay\./);
  plugin.finish("bash", true, "npm test");
  status = await plugin.status();
  assert.match(status, /Test-command failure streak: 6\./);
  assert.match(status, /New test failures in effort window: 3\./);
  assert.match(status, /Advice: step_up\./);
});

test("a test pass resets both test counters after an effort increase", async () => {
  const plugin = observer();
  plugin.finish("bash", true, "pytest");
  plugin.changeEffort("low", "high");
  plugin.finish("bash", true, "pytest");
  plugin.finish("bash", false, "pytest");
  const status = await plugin.status();
  assert.match(status, /Test-command failure streak: 0\./);
  assert.match(status, /New test failures in effort window: 0\./);
});

test("unchanged or decreased effort does not clear new failure evidence", async () => {
  const plugin = observer();
  for (let i = 0; i < 3; i += 1) plugin.finish("bash", true, "npm test");
  plugin.changeEffort("high", "high");
  plugin.changeEffort("high", "low");
  assert.match(await plugin.status(), /New test failures in effort window: 3\./);
});

test("step-down advice requires three completed clean turns with passing tests", async () => {
  const plugin = observer();
  for (let turn = 0; turn < 3; turn += 1) {
    plugin.startTurn();
    plugin.finish("read", false);
    plugin.endTurn();
  }
  assert.match(await plugin.status(), /Consecutive successful turns: 0\./);
  for (let turn = 1; turn <= 3; turn += 1) {
    plugin.startTurn();
    if (turn === 1) plugin.finish("bash", false, "npm test");
    else plugin.finish("read", false);
    plugin.endTurn();
    const status = await plugin.status();
    assert.match(status, new RegExp(`Consecutive successful turns: ${turn}\\.`));
    assert.match(status, turn === 3 ? /Advice: step_down\./ : /Advice: stay\./);
  }
});

test("a tool error interrupts clean turns even if tests pass later in that turn", async () => {
  const plugin = observer();
  plugin.startTurn();
  plugin.finish("bash", false, "npm test");
  plugin.endTurn();
  plugin.startTurn();
  plugin.finish("read", true);
  plugin.finish("bash", false, "npm test");
  plugin.endTurn();
  assert.match(await plugin.status(), /Consecutive successful turns: 0\./);
  plugin.startTurn();
  plugin.finish("read", false);
  plugin.endTurn();
  assert.match(await plugin.status(), /Consecutive successful turns: 1\./);
});

test("failed tests and incomplete turns prevent clean-turn accumulation", async () => {
  const plugin = observer();
  plugin.startTurn();
  plugin.finish("bash", true, "npm test");
  plugin.endTurn();
  plugin.startTurn();
  plugin.finish("read", false);
  plugin.endTurn();
  assert.match(await plugin.status(), /Consecutive successful turns: 0\./);
  plugin.startTurn();
  plugin.finish("bash", false, "npm test");
  plugin.endTurn("aborted");
  assert.match(await plugin.status(), /Consecutive successful turns: 0\./);
});

test("a confirmed effort change requires fresh clean turns before another step-down", async () => {
  const plugin = observer();
  plugin.finish("bash", false, "npm test");
  for (let turn = 0; turn < 3; turn += 1) {
    plugin.startTurn();
    plugin.endTurn();
  }
  assert.match(await plugin.status(), /Advice: step_down\./);
  plugin.changeEffort("high", "medium");
  assert.match(await plugin.status(), /Consecutive successful turns: 0\./);
  assert.match(await plugin.status(), /Advice: stay\./);
});

for (const tool of ["edit", "write"]) {
  test(`${tool} invalidates a passing test result until a fresh pass`, async () => {
    const plugin = observer();
    plugin.finish("bash", false, "npm test");
    for (let turn = 0; turn < 3; turn += 1) {
      plugin.startTurn();
      plugin.endTurn();
    }
    assert.match(await plugin.status(), /Advice: step_down\./);
    plugin.startTurn();
    plugin.finish(tool, false);
    plugin.endTurn();
    for (let turn = 0; turn < 3; turn += 1) {
      plugin.startTurn();
      plugin.finish("read", false);
      plugin.endTurn();
    }
    let status = await plugin.status();
    assert.match(status, /Latest recognized test result: unknown or stale\./);
    assert.match(status, /Consecutive successful turns: 0\./);
    assert.match(status, /Advice: stay\./);
    for (let turn = 0; turn < 3; turn += 1) {
      plugin.startTurn();
      if (turn === 0) plugin.finish("bash", false, "npm test");
      plugin.endTurn();
    }
    status = await plugin.status();
    assert.match(status, /Latest recognized test result: passed\./);
    assert.match(status, /Advice: step_down\./);
  });
}

test("an edit does not erase earlier test failures, even if the edit fails", async () => {
  const plugin = observer();
  plugin.finish("bash", true, "npm test");
  plugin.finish("edit", true);
  const status = await plugin.status();
  assert.match(status, /Test-command failure streak: 1\./);
  assert.match(status, /New test failures in effort window: 1\./);
  assert.match(status, /Latest recognized test result: unknown or stale\./);
});

test("a sensitive path keeps the floor through later ordinary work and session reload", async () => {
  const plugin = observer();
  plugin.start();
  plugin.touch("src/payments/charge.ts");
  plugin.touch("src/docs/help.md");
  assert.match(await plugin.status(), /minimum tier: higher/);
  plugin.start();
  assert.match(await plugin.status(), /minimum tier: higher/);
});

test("ordinary paths do not raise the policy floor", async () => {
  const plugin = observer();
  plugin.start();
  plugin.touch("src/authorization.ts");
  assert.match(await plugin.status(), /minimum tier: economy/);
});

test("general tool errors with neutral reads can escalate without any test command", async () => {
  const plugin = observer();
  plugin.finish("read", true);
  plugin.finish("read", false);
  plugin.finish("edit", true);
  plugin.finish("read", false);
  assert.match(await plugin.status(), /Advice: stay\./);
  plugin.finish("write", true);
  let status = await plugin.status();
  assert.match(status, /Test-command failure streak: 0\./);
  assert.match(status, /Advice: step_up\./);
  plugin.changeEffort("low", "medium");
  assert.match(await plugin.status(), /Advice: stay\./);
  plugin.finish("read", true);
  plugin.finish("read", true);
  assert.match(await plugin.status(), /Advice: stay\./);
  plugin.finish("write", true);
  assert.match(await plugin.status(), /Advice: step_up\./);
  plugin.finish("edit", false);
  status = await plugin.status();
  assert.match(status, /Advice: stay\./);
});


test("engine selection is local, persists, and does not make provider requests", async () => {
  const previousId = process.env.CLOUDFLARE_ACCOUNT_ID;
  const previousToken = process.env.CLOUDFLARE_API_TOKEN;
  const originalFetch = globalThis.fetch;
  process.env.CLOUDFLARE_ACCOUNT_ID = "0".repeat(32);
  process.env.CLOUDFLARE_API_TOKEN = "offline-selection-fixture";
  globalThis.fetch = () => { throw new Error("Selection must not call a provider"); };
  try {
    const plugin = observer();
    await plugin.selectEngine("clef-flash");
    plugin.start();
    assert.match(await plugin.status(), /Engine: clef-flash/);
    plugin.entries.push({ type: "custom", customType: "routed-harness-engine-pause", data: { code: "http_403" } });
    plugin.start();
    assert.match(await plugin.status(), /Engine: clef-flash \(paused: http_403\)/);
    await plugin.selectEngine("rules");
    plugin.start();
    assert.match(await plugin.status(), /Engine: rules/);
    await assert.rejects(plugin.selectEngine("untrusted-engine"));
  } finally {
    globalThis.fetch = originalFetch;
    if (previousId === undefined) delete process.env.CLOUDFLARE_ACCOUNT_ID; else process.env.CLOUDFLARE_ACCOUNT_ID = previousId;
    if (previousToken === undefined) delete process.env.CLOUDFLARE_API_TOKEN; else process.env.CLOUDFLARE_API_TOKEN = previousToken;
  }
});

test("an effort increase locks early escalation across session reload", async () => {
  const plugin = observer();
  plugin.start();
  assert.match(await plugin.status(), /Early escalation available: yes/);
  plugin.changeEffort("low", "medium");
  plugin.start();
  assert.match(await plugin.status(), /Early escalation available: no; 3 new failures required/);
});

test("compaction, branch navigation and manual selection record cache resets without erasing task limits", () => {
  const plugin = observer();
  plugin.start();
  plugin.touch("auth/session.ts");
  plugin.entries.push({ type: "custom", customType: "routed-harness-budget-reserved", data: { decisionId: "existing", usd: 0.1 } });
  plugin.compact();
  plugin.navigate();
  plugin.selectModel();
  const resets = plugin.entries.filter((e) => e.customType === "routed-harness-cache-reset");
  assert.deepEqual(resets.map((e) => e.data.reason), ["session_start_or_reload", "compaction_manual", "session_tree_navigation", "manual_model_selection"]);
  assert.deepEqual(resets.map((e) => e.data.generation), [1, 2, 3, 4]);
  assert.ok(plugin.entries.some((e) => e.customType === "routed-harness-sensitive-floor"));
  assert.ok(plugin.entries.some((e) => e.customType === "routed-harness-budget-reserved"));
});

test("manual physical selection warns when the shared task is paused or over budget", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "router-physical-select-"));
  const previous = { task: process.env.ROUTER_TASK_ID, directory: process.env.ROUTER_BUDGET_DIR };
  t.after(() => {
    for (const [key, value] of [["ROUTER_TASK_ID", previous.task], ["ROUTER_BUDGET_DIR", previous.directory]]) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
    rmSync(dir, { recursive: true, force: true });
  });
  process.env.ROUTER_TASK_ID = "physical-selection-paused";
  process.env.ROUTER_BUDGET_DIR = dir;
  const ledger = new SharedBudget(dir, "physical-selection-paused", 0.5);
  ledger.pauseForQuota("cloudflare-workers-ai", "@cf/zai-org/glm-4.7-flash", null, 1000);
  const paused = observer();
  paused.start();
  paused.selectModel({ provider: "google", id: "gemini-3.1-flash-lite" });
  const warning = paused.entries.find((e) => e.customType === "routed-harness-physical-selection");
  assert.equal(warning.data.sharedPaused, true);
  assert.equal(warning.data.overBudget, false);
  assert.match(warning.data.enforcement, /bypasses routed accounting/);
  // Selecting the virtual model itself is not a manual physical selection.
  paused.selectModel({ provider: "routed-harness", id: "auto" });
  assert.equal(paused.entries.filter((e) => e.customType === "routed-harness-physical-selection").length, 1);

  process.env.ROUTER_TASK_ID = "physical-selection-over";
  const spent = new SharedBudget(dir, "physical-selection-over", 0.5);
  spent.reserve("existing", 0.5, "session-a");
  const over = observer();
  over.start();
  over.selectModel({ provider: "cloudflare-workers-ai", id: "@cf/zai-org/glm-4.7-flash" });
  const budgetWarning = over.entries.find((e) => e.customType === "routed-harness-physical-selection");
  assert.equal(budgetWarning.data.sharedPaused, false);
  assert.equal(budgetWarning.data.overBudget, true);
  assert.equal(budgetWarning.data.usedUsd, 0.5);
});

test("receipt and outcome commands are local, preserve the ledger and retain user-reported status across reload", async () => {
  const plugin = observer();
  const originalFetch = globalThis.fetch;
  globalThis.fetch = () => { throw new Error("Receipt commands must not call providers"); };
  try {
    plugin.start();
    plugin.entries.push({ type: "custom", customType: "routed-harness-budget-reserved", data: { decisionId: "unresolved", usd: 0.1 } });
    await plugin.route("receipt");
    assert.match(plugin.latestMessage(), /outcome unknown/);
    await plugin.route("outcome passed");
    assert.match(plugin.latestMessage(), /outcome passed \(user-reported\)/);
    plugin.start();
    await plugin.route("receipt");
    assert.match(plugin.latestMessage(), /outcome passed \(user-reported\)/);
    assert.match(plugin.latestMessage(), /retained allowances \$0.100000/);
    await assert.rejects(plugin.route("outcome verified"));
    assert.equal(plugin.entries.filter((e) => e.customType === "routed-harness-outcome").length, 1);
  } finally { globalThis.fetch = originalFetch; }
});

test("new agent work reopens a reported outcome even with physical routing selected", async () => {
  const plugin = observer();
  plugin.start();
  await plugin.route("outcome passed");
  plugin.startAgent();
  await plugin.route("receipt");
  assert.match(plugin.latestMessage(), /outcome unknown \(agent_work_resumed\)/);
});
