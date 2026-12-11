# Cache-switch policy, latency target and real compaction

11 December 2026. Pi 1.8.0; these checks ran under policy 0.10.0, and current
policy 0.12.0 retains the switch, latency and compaction rules. All new
provider tests ran with Docker networking disabled and dummy credentials. No
live inference, SWE rebench task, Harbor job or image build was run.

## Optional versus required switches

src/routing/switch-policy.ts applies independent no-switch rules after engine
advice. An optional model switch needs known stay and switch next-call costs,
a cost ratio at most 1.0 and a minimum estimated saving of $0. Unknown support,
rates, TTL or eligible-state behavior cannot justify an optional switch.
The selector stays on the current model if it still passes all controls,
credentials, allowlist and budget gates. Engine advice remains in the trace,
with the separate switch-policy result and considered candidate forecasts.

Sensitive floors and three new test/tool failures can require escalation.
Those requirements may override optional economics but never the full-capacity
shared budget. An unaffordable required escalation pauses; it cannot fall back
to staying below the floor. Model downgrades remain prohibited.

The unit counterexample prices a fictional 60,000-token warm prefix at $0.003
to stay and $0.015 to switch: five times dearer, so the optional switch fails.
With the same fictional prefix cold, staying costs $0.075 and switching
$0.015, so it passes. Output is zero in this arithmetic example. These rates
are not claims about the production model pool.

Production GLM cache metadata is unknown. Google Free Tier caching is
documented unavailable (CACHE_PROVIDER_REVIEW.md). An optional Clef-requested
GLM-to-Google upgrade therefore stays on GLM now. In the ordinary scripted
fixture, three failed tests then require the switch. In the sensitive fixture,
the first auth/ read requires it. Clef may be consulted again while optional
switches are denied, and all those synthetic hosted costs are included.

## Forecasts and conservative accounting

The next-call forecast uses estimated prefix tokens, local prefix matching,
request-start elapsed time versus configured lifetime, and read/write rates.
A cold write uses the full write price, including a premium. Output is based
on the previous successful normalized output count or 1,024 initial tokens,
capped by the target model's output capacity. The full output capacity remains
a separately labelled allowance. Eligibility is not a guaranteed cache hit.

Known write/read premiums also enter full-capacity budget reservations, using
the largest known input rate. Reported uncached input, cached reads/writes
and output settle at known rates. Cached tokens with unknown or contradictory
prices retain the allowance instead of silently assuming base input rates.
Unknown prices remain an estimate limitation; no fictional rate is inserted.

Each correlated ordinary response records tokenCalibration: predicted prefix,
reported normalized input and signed token error. scripts/report-token-calibration.mjs
checks saved successful traces without making requests. The two preserved live
GLM samples both estimated 281 and reported 333 input tokens: -52 tokens,
15.6% undercount relative to reported input. token-calibration.json records
this calculation and source files. Repeating one small public fixture is not
enough to fit a general correction, especially after adding a new tool schema.
No correction was silently applied; full-capacity budgets do not use this
heuristic. Provider payload token calibration remains limited by the live pause.

## Latency target

The policy target is 30,000 ms for ordinary routed agent calls. A response
records routing-start-to-message-end elapsed time and whether it met the target.
The receipt recomputes met/missed/unknown counts from correlated timestamps
and the decision's target. A boundary value exactly equal to the target meets
it; invalid/rollback clocks stay unknown. This includes engine work and provider
preparation. It is a record-only target, not pure HTTP timing, a deadline or
an SLA. A miss never lowers a floor or overrides budget. The prior median
routing-choice-to-response metric remains separately labelled.

## Pi's real compaction

compaction-offline-check.py uses actual Pi RPC compact, its default summarizer,
its saved compaction entry and rebuilt context. Only provider HTTP responses
and cache metadata are synthetic; no extension supplies the summary via a
custom-compaction handler. The fixture shows local eligibility before compact,
a real compaction event, the summary in the next provider request, and a new
cold generation with zero reusable tokens after compact.

Inspection and the fixture show two separate boundaries: Pi resolves a direct
model once for a summary operation; its summary HTTP does not pass the ordinary
provider-payload hook. Default compaction can produce history and turn-prefix
summaries, so the router reserves two full-capacity requests per attempt before
returning a model. On default-compaction completion it settles Pi's aggregate
usage against that known physical model and records an aggregate response.
The summary text is not copied into routing exports; its digest and kept-entry
metadata are recorded. A failed or custom/uncorrelated compaction keeps its
allowance. Aggregate timing is not called one measured provider-call latency.
Cache evidence resets at start, direct context, and successful/failed compact.

The new fixture makes four synthetic HTTP calls: two ordinary calls, one
summary, then a post-compaction call. The reserved second summary allowance
is released only after valid aggregate usage arrives. The direct decision
and aggregate response remain joined in decisions.jsonl. Its receipt has
three observed latency-target calls; the summary is outside that target.

This is a per-attempt compaction allowance. Pi-level retries are now bounded
by the three-attempt policy; provider/SDK-internal retries and physical-
selection budget enforcement remain open and are disclosed in KNOWN_GAPS.md.
The two-summary bound does not claim to cover unbounded SDK retries. The
fixture disables automatic retry and compaction before invoking manual
compact. No live provider cache, effort-retention or server eviction behavior
has been inferred from it.

## Evidence

179 unit checks plus the HTTP-guard test pass, with strict pinned-Pi type
checks. New tests cover warm/cold economics, unknown prices, output
forecasts, TTL/reset effects, mandatory floors and budget precedence, ratio
validation, latency boundaries, known write premiums, unknown-price retention,
and doubled compaction reservation. Actual offline Pi scenarios cover:

- compaction-fixture/: rebuilt context, reset, aggregate usage and latency;
- reporting-fixtures/offline-clef-switching-{ordinary,sensitive}/: both engines
  through the policy path, optional switch denial and required escalation;
- shared-budget-offline-check.json: independent-session accounting and real
  loopback HTTP cap remain intact;
- subtask-offline-check.json: all four parent/child scenarios still pass.

```sh
node --experimental-strip-types --test test/*.test.mjs verification/pool-live-guard.test.mjs
python3 verification/compaction-offline-check.py
python3 verification/offline-boundary-check.py --switching-fixture --clef-fixture --reporting-fixture
python3 verification/shared-budget-offline-check.py
python3 verification/subtask-offline-check.py
```
