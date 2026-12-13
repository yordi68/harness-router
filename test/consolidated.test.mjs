import test from "node:test";
import { cases, selectGroup } from "./_collect.mjs";

// One top-level case per domain. Every legacy case still runs; a failure is
// collected and the remaining cases in the group still execute.
const groups = [
  {
    name: "policy",
    title: "policy: dispatch, floors, cooldown and sensitive work",
    files: ["./policy.case.mjs"],
  },
  {
    name: "routing",
    title: "routing: rules, switch policy and failure evidence",
    files: ["./rules-engine.case.mjs", "./switch-policy.case.mjs", "./failure-evidence.case.mjs"],
  },
  {
    name: "models",
    title: "models: pool profiles, allowlists and physical selection",
    files: ["./model-pool.case.mjs", "./model-selection.case.mjs"],
  },
  {
    name: "budget",
    title: "budget: task ledger, quota policy and shared spending",
    files: ["./budget.case.mjs", "./quota-policy.case.mjs", "./shared-budget.case.mjs"],
  },
  {
    name: "cache",
    title: "cache: tracking, eligibility and switch economics",
    files: ["./cache.case.mjs"],
  },
  {
    name: "sessions",
    title: "sessions: state, observers, tools and escalation signals",
    files: ["./session-state.case.mjs", "./observer.case.mjs"],
  },
  {
    name: "reporting",
    title: "reporting: receipts, outcomes and exported sessions",
    files: ["./reporting.case.mjs"],
  },
  {
    name: "transport",
    title: "transport: HTTP guard, evaluation boundary and credentials",
    files: ["./evaluation-transport.case.mjs", "./request-boundary.case.mjs",
      "./google-tool-continuation.case.mjs", "./harbor-credentials.case.mjs"],
  },
  {
    name: "clef",
    title: "clef: hosted engine advice and fallback",
    files: ["./clef-engine.case.mjs"],
  },
  {
    name: "subtasks",
    title: "subtasks: child lifecycle and recognized test commands",
    files: ["./subtask.case.mjs", "./test-command.case.mjs"],
  },
  {
    name: "guard",
    title: "guard: pool-live transport bounds",
    files: ["../verification/pool-live-guard.case.mjs"],
  },
];

for (const group of groups) {
  selectGroup(group.name);
  for (const file of group.files) await import(file);
}

for (const group of groups) {
  test(group.title, async (t) => {
    const failures = [];
    const entries = cases(group.name);
    for (const entry of entries) {
      const savedEnv = { ...process.env };
      const savedFetch = globalThis.fetch;
      try {
        await entry.fn(t);
      } catch (error) {
        failures.push({ name: entry.name, error });
      } finally {
        t.mock.restoreAll();
        globalThis.fetch = savedFetch;
        for (const key of Object.keys(process.env)) {
          if (!(key in savedEnv)) delete process.env[key];
        }
        for (const [key, value] of Object.entries(savedEnv)) process.env[key] = value;
      }
    }
    if (failures.length) {
      const detail = failures.map(({ name, error }) =>
        `  - ${name}: ${error?.stack ?? error}`).join("\n");
      throw new AggregateError(failures.map(({ error }) => error),
        `${failures.length} of ${entries.length} cases failed in "${group.title}":\n${detail}`);
    }
  });
}
