import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "./_collect.mjs";
import { validatePolicy } from "../src/routing/policy.ts";
import { evaluateQuota } from "../src/routing/quota-policy.ts";

const policy = validatePolicy(JSON.parse(readFileSync(new URL("../config/policy.json", import.meta.url), "utf8")));
const now = Date.parse("2026-12-11T00:00:00Z");
const economy = { id: "economy-example", tier: "economy", access: "free", quota: "available" };
const higher = {
  id: "higher-example", tier: "higher", access: "free", quota: "exhausted",
  supportedEfforts: ["low", "medium", "high"], resetAt: "2026-12-12T00:00:00Z",
};

test("sensitive task stays paused despite available economy capacity", () => {
  const result = evaluateQuota(policy, true, [economy, higher], now);
  assert.equal(result.action, "pause");
  assert.deepEqual(result.eligibleModelIds, []);
  assert.equal(result.nextCheckAt, higher.resetAt.replace("Z", ".000Z"));
});

test("sensitive task may continue only after a compliant free model is reported available", () => {
  const result = evaluateQuota(policy, true, [economy, { ...higher, quota: "available" }], now);
  assert.equal(result.action, "continue");
  assert.deepEqual(result.eligibleModelIds, [higher.id]);
});

test("an ordinary task can use available economy capacity", () => {
  assert.deepEqual(evaluateQuota(policy, false, [economy, higher], now).eligibleModelIds, [economy.id]);
});

test("both exhausted providers pause until the earliest eligible reset can be rechecked", () => {
  const candidates = [{ ...economy, quota: "exhausted", resetAt: "2026-12-11T12:00:00Z" }, higher];
  const result = evaluateQuota(policy, false, candidates, now);
  assert.equal(result.action, "pause");
  assert.equal(result.nextCheckAt, "2026-12-11T12:00:00.000Z");
});

test("a reset timestamp alone never grants permission to resume", () => {
  const afterReset = Date.parse("2026-12-12T01:00:00Z");
  const result = evaluateQuota(policy, true, [economy, higher], afterReset);
  assert.equal(result.action, "pause");
  assert.equal(result.nextCheckAt, null);
});

test("paid access, unknown availability, or insufficient effort cannot bypass the floor", () => {
  for (const candidate of [
    { ...higher, quota: "available", access: "paid" },
    { ...higher, quota: "unknown" },
    { ...higher, quota: "available", supportedEfforts: ["off", "low"] },
    { ...higher, quota: "available", supportedEfforts: undefined },
  ]) {
    assert.equal(evaluateQuota(policy, true, [economy, candidate], now).action, "pause");
  }
});

test("missing or invalid reset times remain unknown rather than invented", () => {
  for (const resetAt of [undefined, "not-a-time"]) {
    assert.equal(evaluateQuota(policy, true, [{ ...higher, resetAt }], now).nextCheckAt, null);
  }
});

test("configuration cannot silently enable paid fallback or relaxing the floor", () => {
  for (const quota of [
    { ...policy.quota, allowPaidFallback: true },
    { ...policy.quota, allowBelowFloor: true },
  ]) assert.throws(() => validatePolicy({ ...policy, quota }));
});
