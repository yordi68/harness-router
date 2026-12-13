import assert from "node:assert/strict";
import { test } from "./_collect.mjs";
import { CacheTracker, estimateCacheCall, loadCacheProfiles, modelKey, unknownCacheProfile } from "../src/routing/cache.ts";

const model = { provider: "synthetic", id: "strong", contextWindow: 100000, maxTokens: 100, cost: { input: 5, output: 0 } };
const profile = { ...unknownCacheProfile(model), support: "supported", readUsdPerMillion: 0.25,
  writeUsdPerMillion: 6.25, lifetimeSeconds: 300, effortChangesPreserveCache: false };
const messages = [{ role: "system", content: "Static tools/prompt." }, { role: "user", content: "Synthetic task." }];
const usage = { input: 40, output: 10, cacheRead: 20, cacheWrite: 0 };
function seeded() {
  const tracker = new CacheTracker();
  const request = tracker.capture(messages, model, "low", 1000);
  assert.equal(tracker.observe(request, usage, true).accepted, true);
  return tracker;
}
function evidence(tracker, { context = messages, physical = model, effort = "low", at = 2000, metadata = profile } = {}) {
  const request = tracker.capture(context, physical, effort, at);
  return tracker.describe(context, request, metadata);
}

test("a known cache starts locally cold and unknown support stays unknown", () => {
  const tracker = new CacheTracker();
  assert.equal(evidence(tracker).state, "cold");
  assert.equal(evidence(tracker, { metadata: unknownCacheProfile(model) }).state, "unknown");
});

test("matching prefixes within TTL are eligible, without claiming an actual hit", () => {
  const result = evidence(seeded(), { context: [...messages, { role: "assistant", content: "New response." }] });
  assert.equal(result.state, "eligible");
  assert.equal(result.matchingPrefix, true);
  assert.equal(result.elapsedMs, 1000);
  assert.ok(result.reusableTokensEstimate <= 60);
  assert.ok(result.reusableTokensEstimate <= result.prefixTokensEstimate);
});

test("different physical models do not share cache evidence", () => {
  const result = evidence(seeded(), { physical: { ...model, id: "cheaper" } });
  assert.equal(result.state, "cold");
  assert.equal(result.reason, "different_physical_model");
  assert.equal(result.reusableTokensEstimate, 0);
});

test("changing system prompt, tools or history invalidates the prefix", () => {
  for (const context of [[...messages].reverse(), [messages[0]], [{ ...messages[0], content: "Changed prompt/tools." }, messages[1]]]) {
    const result = evidence(seeded(), { context });
    assert.equal(result.state, "cold");
    assert.equal(result.reason, "transcript_prefix_changed");
  }
});

test("TTL expiration includes the exact boundary and does not reset at response end", () => {
  assert.equal(evidence(seeded(), { at: 300999 }).state, "eligible");
  const result = evidence(seeded(), { at: 301000 });
  assert.equal(result.state, "cold");
  assert.equal(result.reason, "cache_lifetime_elapsed");
});

test("missing TTL, clock rollback and invalid clocks cannot claim warm eligibility", () => {
  for (const options of [{ metadata: { ...profile, lifetimeSeconds: null } }, { at: 0 }, { at: Infinity }]) {
    assert.equal(evidence(seeded(), options).state, "unknown");
  }
});

test("effort changes require explicit preservation metadata to reuse a cache", () => {
  assert.equal(evidence(seeded(), { effort: "medium" }).state, "unknown");
  assert.equal(evidence(seeded(), { effort: "medium", metadata: { ...profile, effortChangesPreserveCache: true } }).state, "eligible");
});

test("compaction/reload/tree resets cannot be undone by an older in-flight response", () => {
  for (const reason of ["compaction_manual", "session_start_or_reload", "session_tree_navigation", "direct_request_context"]) {
    const tracker = seeded();
    const pending = tracker.capture(messages, model, "low", 2000);
    const reset = tracker.reset(reason);
    assert.equal(reset.generation, 1);
    assert.equal(tracker.observe(pending, usage, true).reason, "stale_cache_generation");
    const result = evidence(tracker, { at: 3000 });
    assert.equal(result.state, "cold");
    assert.equal(result.reason, reason);
  }
});

test("failed calls and invalid normalized usage invalidate prior evidence", () => {
  for (const [successful, reported] of [[false, usage], [true, undefined], [true, { ...usage, cacheRead: NaN }],
    [true, { ...usage, input: -1 }], [true, { ...usage, output: 0.5 }], [true, { input: 0, output: 0 }]]) {
    const tracker = seeded();
    const result = tracker.observe(tracker.capture(messages, model, "low", 2000), reported, successful);
    assert.equal(result.accepted, false);
    assert.equal(evidence(tracker, { at: 3000 }).state, "cold");
  }
});

test("normalized zero usage is not advertised as proof of provider cache behavior", () => {
  const tracker = new CacheTracker();
  const result = tracker.observe(tracker.capture(messages, model, "low", 1000), { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, true);
  assert.match(result.source, /omission is not distinguishable/);
  assert.equal(evidence(tracker).reusableTokensEstimate, 0);
});

test("capture retains digests/counts and no transcript text", () => {
  const snapshot = new CacheTracker().capture(messages, model, "low", 1000);
  assert.equal(snapshot.transcriptDigest.length, 64);
  assert.equal(JSON.stringify(snapshot).includes("Synthetic task."), false);
  assert.equal(snapshot.messageCount, 2);
});

const warm = { state: "eligible", reason: "synthetic", generation: 0, lastReset: "none", elapsedMs: 1000,
  matchingPrefix: true, prefixTokensEstimate: 60000, reusableTokensEstimate: 60000,
  tokenBasis: "serialized-transcript-utf8-bytes-divided-by-four; uncalibrated" };

test("a warm strong model can cost less than a cold model with cheaper base tokens", () => {
  const cheap = { ...model, id: "cheap", cost: { input: 1, output: 0 } };
  const stay = estimateCacheCall(model, warm, profile);
  const change = estimateCacheCall(cheap, { ...warm, state: "cold", reusableTokensEstimate: 0 }, { ...profile, id: cheap.id, readUsdPerMillion: 0.05, writeUsdPerMillion: 1.25 });
  assert.equal(stay.cacheAwareInputUsd, 0.015);
  assert.equal(change.cacheAwareInputUsd, 0.075);
  assert.equal(change.cacheAwareInputUsd / stay.cacheAwareInputUsd, 5);
});

test("eligible reads and new suffix writes use separate rates, including the write premium", () => {
  const result = estimateCacheCall(model, { ...warm, prefixTokensEstimate: 61000 }, profile);
  assert.equal(result.readTokensEstimate, 60000);
  assert.equal(result.writeTokensEstimate, 1000);
  assert.equal(result.cacheAwareInputUsd, (60000 * 0.25 + 1000 * 6.25) / 1e6);
});

test("missing prices or uncertain cache state return null rather than invented savings", () => {
  for (const [cache, metadata] of [[warm, { ...profile, writeUsdPerMillion: null }],
    [{ ...warm, state: "unknown" }, profile], [warm, unknownCacheProfile(model)]]) {
    const result = estimateCacheCall(model, cache, metadata);
    assert.equal(result.cacheAwareInputUsd, null);
    assert.equal(result.totalWithOutputCapacityUsd, null);
    assert.equal(result.ordinaryInputUsd, 0.3);
  }
});

test("configured unavailable caches use ordinary input prices without cache discounts", () => {
  const result = estimateCacheCall(model, { ...warm, state: "unavailable" }, { ...profile, support: "unavailable" });
  assert.equal(result.cacheAwareInputUsd, 0.3);
  assert.equal(result.readTokensEstimate, 0);
});

test("cache metadata validates unknown fields, rates, lifetimes and duplicate models", () => {
  const row = { provider: model.provider, id: model.id };
  assert.equal(loadCacheProfiles({ models: [row] }).get(modelKey(model)).readUsdPerMillion, null);
  for (const value of [null, {}, { models: [row, row] }, { models: [{ ...row, cacheSupport: "warm" }] },
    { models: [{ ...row, cacheLifetimeSeconds: 0 }] }, { models: [{ ...row, cacheLifetimeSeconds: -1 }] },
    { models: [{ ...row, cacheReadUsdPerMillionTokensForOurAccess: "0" }] },
    { models: [{ ...row, cacheWriteUsdPerMillionTokensForOurAccess: NaN }] },
    { models: [{ ...row, effortChangesPreserveCache: "yes" }] }]) assert.throws(() => loadCacheProfiles(value));
});

test("overflowing cost arithmetic stays unknown instead of emitting infinity", () => {
  const result = estimateCacheCall({ ...model, cost: { input: 1e308, output: 1e308 } }, warm,
    { ...profile, readUsdPerMillion: 1e308, writeUsdPerMillion: 1e308 });
  assert.equal(result.ordinaryInputUsd, null);
  assert.equal(result.cacheAwareInputUsd, null);
  assert.equal(result.outputCapacityUsd, null);
  assert.equal(result.totalWithOutputCapacityUsd, null);
});

test("known cache write premiums enter capacity allowances and reported read/write settlement", async () => {
  const {reserveCacheCallUsd,reportedCacheUsageUsd}=await import('../src/routing/cache.ts');
  const priced={...model,maxTokens:100,cost:{input:5,output:2}};
  assert.equal(reserveCacheCallUsd(priced,profile),(100000*6.25+100*2)/1e6);
  assert.equal(reportedCacheUsageUsd({input:10,output:3,cacheRead:20,cacheWrite:30},priced,profile),(10*5+3*2+20*0.25+30*6.25)/1e6);
  assert.equal(reportedCacheUsageUsd({input:10,output:3,cacheRead:20,cacheWrite:0},priced,unknownCacheProfile(priced)),undefined);
  assert.equal(reportedCacheUsageUsd({input:10,output:3,cacheRead:0,cacheWrite:0},priced,unknownCacheProfile(priced)),(10*5+3*2)/1e6);
});
