> Historical report for policy 0.8.0. Current switch policy, pricing, latency
> and compaction behavior are documented in [CACHE_SWITCH_POLICY.md](CACHE_SWITCH_POLICY.md).
> Named development fixtures are regenerated for current policy; old counts
> below are historical and do not certify the current fixture files.

# Cache evidence and request forecasts

Checked 11 December 2026, Pi 1.8.0, policy 0.8.0. 124 unit tests, strict Pi
type checking and all eight network-disabled Pi scenarios passed. The summary
is cache-tracking-checks.json. This change made no real provider requests,
Harbor runs or image builds.

## What is implemented

src/routing/cache.ts captures a request's model, effort, request-start time,
message count, SHA-256 transcript digest and rough prefix token estimate.
It retains no transcript text. The digest checks the entire previous request
as a prefix of the next; a changed system prompt, tool declaration or earlier
message prevents reuse eligibility. This is a proxy for the wire prefix,
which Pi's provider serializer can transform.

The token heuristic is ceil(serialized transcript UTF-8 bytes / 4), including
JSON overhead. It is uncalibrated, especially for images, tools and non-English
text. It is not a tokenizer, provider payload measurement or guaranteed upper
bound. Reusable token estimates are capped at current estimated tokens and
previous Pi-normalized input counts. No raw prompt/tool/file text is copied
into routing records or sent to the decision engine by this module.

A known supported cache becomes eligible only when the physical model and
prefix match and request-start elapsed time remains within a configured TTL.
TTL means cache lifetime. A clock rollback, missing TTL or unverified effect
of an effort change gives unknown. A different model, changed prefix or expired
TTL gives cold. Eligible does not promise an actual cache hit: provider instance
affinity, cache block sizes and eviction can still prevent reuse.

For a supported profile with known rates, the forecast charges reusable input
at the read rate and the remainder at the full cache-write rate, including any
premium. It adds full model output capacity as an allowance, not an expected
output forecast. It also records an ordinary-input baseline. Missing metadata
or nonfinite arithmetic returns null, not zero or an invented cache discount.
An explicitly unavailable cache uses ordinary input pricing.

The synthetic example in testcases/cache.case.mjs uses 60,000 tokens: staying with
a read price of 0.25 per million costs 0.015 USD; switching to a cheaper-base
model with a cold write price of 1.25 costs 0.075 USD. The fivefold ratio is
arithmetic from a fictional profile, not either production provider's price.

Production metadata in config/models.json remains unknown for cache support,
prices, TTL and effort-change preservation. This is deliberately separate
from any generic paid-cache prices or zero cache fields in Pi's catalog.
Production cache-adjusted costs are therefore null. These forecasts do not
change dispatch: cacheComparison.affectsDispatch is false, while the existing
full-capacity budget gate, policy floors and escalation remain authoritative.
Cache-economic no-switch policy and production cache calibration remain work.

## Invalidation and actual usage

src/index.ts records a routed-harness-cache-reset entry after successful
compaction, reload, tree navigation, manual model selection, and before a
direct-context request. It includes an affected pending decision ID when one
exists, so an estimate computed before compaction can be identified as stale.
A reset increments the local cache generation and clears pending cache
snapshots. An older in-flight response cannot restore the invalidated prefix.
Failed compaction alone does not assert a successful context rewrite; a direct
summary request may already have conservatively invalidated local evidence.

Normal correlated responses record cacheObservation with uncached input,
cache-read, cache-write and output counts from Pi-normalized usage. Normalized
zero may mean a provider omitted a field; it is not proof of absent caching.
Errors, aborts, identity mismatch, missing/invalid usage or an invalid clock
invalidate evidence. Direct-call usage correlation remains incomplete.
Cache resets never clear the sticky sensitive floor or spending ledger.

## Evidence and reproduction

Unit cases cover matching and changed prefixes, model changes, TTL boundaries,
clock rollback, effort changes, unknown metadata, explicit unsupported caches,
read/write arithmetic, write premiums, overflow, bad usage and stale in-flight
responses after reset. A mocked event-hook test verifies compaction/tree/manual
selection reset entries while floor and budget entries remain present. A real
Pi compaction cycle and actual provider cache behavior have not been tested.

The eight real-Pi fixtures assert that every decision records a positive
prefix estimate, ordinary-input baseline and explicit unknown production cache
cost. They also correlate response records and normalized synthetic usage.
All model/effort sequences remain unchanged, including the eighth request
after /route off then /route on. Fixture usage is scripted, not provider billing.

```sh
node --experimental-strip-types --test test/consolidated.test.mjs
python3 verification/offline-boundary-check.py
python3 verification/offline-boundary-check.py --clef-fixture
python3 verification/offline-boundary-check.py --switching-fixture
python3 verification/offline-boundary-check.py --switching-fixture --clef-fixture
```

The strict type-check command is recorded in MODEL_SWITCHING.md. Pi's installed
1.8.0 event definitions were checked for session_compact, session_tree and
model_select before wiring the hooks. The plugin leaves Pi's context assembly
and provider serializers untouched.

Sources checked 11 December 2026:

- [Cloudflare cache matching and model-specific support](https://developers.cloudflare.com/workers-ai/features/prompt-caching/)
- [Google access-tier pricing and caching](https://ai.google.dev/gemini-api/docs/pricing)
- [Pi 1.8.0 virtual-model dispatch and compaction](https://github.com/earendil-works/pi/blob/v1.8.0/packages/coding-agent/docs/virtual-models.md)
