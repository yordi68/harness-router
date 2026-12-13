# To Copperline’s VP of Engineering

**Recommendation: use pinned GPT-5.4 mini as the default for this task class,
and keep the router opt-in for supervised or cost-sensitive work.** The frozen
$1 comparison supports that recommendation: pinned GPT-5.4 mini passed 3/5,
while the Rules router and pinned Gemini each passed 1/5. The router did not
demonstrate a quality or dollar advantage on these tasks. Its complete catalog
estimate was $0.112 across five trials; pinned GPT’s complete catalog estimate
was $0.224 per successful task. Paid provider cost is not available: the saved
usage does not include a billed amount. Those are catalog estimates, not bills. The quality gap, not the estimate, is the decisive result.

## Five Best decisions

These are the first Best decision on each frozen held-out task. All 94 Best
decisions stayed on Gemini 3.1 Flash-Lite at minimal effort; these five show
why. `Stay reserve` is the full-capacity catalog allowance, not a bill.
`Actual` is the settled catalog estimate for the correlated response. `GPT same
tokens` prices the same reported tokens at GPT-5.4 mini rates.

| Task | Decision | Model / effort | Rule | Stay reserve | Actual | GPT same tokens | Outcome |
|---|---|---|---:|---:|---:|---:|---|
| copier-org__copier-2646 | `4a112d7b` | Gemini 3.1 Flash-Lite / minimal | default_floor | 0.360448 | 0.00047850 | 0.00143550 | failed |
| nesquena__hermes-webui-330_interface | `f98341f5` | Gemini 3.1 Flash-Lite / minimal | default_floor | 0.360448 | 0.00046175 | 0.00138525 | failed |
| olofk__fusesoc-776_interface | `2c253874` | Gemini 3.1 Flash-Lite / minimal | default_floor | 0.360448 | 0.00051925 | 0.00155775 | passed |
| pyinfra-dev__pyinfra-1679_interface | `8ad74f81` | Gemini 3.1 Flash-Lite / minimal | default_floor | 0.360448 | 0.00064125 | 0.00192375 | failed |
| sigma67__ytmusicapi-909_interface | `1968224d` | Gemini 3.1 Flash-Lite / minimal | default_floor | 0.360448 | 0.00055875 | 0.00167625 | failed |

**Why the router stayed.** Each first request had no failed test, no failed
tool streak, and no sensitive-path marker, so the policy returned
`default_floor`. The cache was cold at session start and the next-call
cache-aware estimate was null because reuse and retention could not be bounded.
An optional switch would have been denied with `cache_lifetime_unknown`.

**What staying cost, and what a switch would have cost.** The full-capacity
reserve was $0.360448 for Gemini at minimal effort and $0.373728 for GPT-5.4
mini at medium effort, a **+$0.013280** difference. The same first-call tokens
cost about **three times more** at GPT rates. A switch pays only if it avoids
enough extra turns or a failed pass to recover that per-call premium. The A run
shows the quality side: GPT passed pyinfra and copier, which Best missed. The
router could not see that at the first decision because there was no failure
signal yet; by the time failures appeared, it had already spent most of the
task on Gemini.

**Result alignment.** Copier and pyinfra are the two tasks where pinned GPT
passed and Best failed. Nesquena and sigma failed under both. Olofk passed under
both. The five decisions therefore line up with the table: the router’s default
choice was cheap per call but did not produce the stronger model’s passes.

**Policy controls.** The $1.00 estimated ceiling is a hard dispatch gate: a
call that does not fit the full-capacity allowance is blocked before the
provider. The 30,000 ms latency target is recorded for every ordinary routed
call; the configured `onMiss` mode is `record-only`, so a miss does not change
the model, floor or budget. The policy-to-code map is
[`verification/POLICY_CODE_MAP.md`](verification/POLICY_CODE_MAP.md).

## What engineers see

Rules starts on Gemini at minimal effort. A tool access to a recognized auth or
payments path raises the minimum tier. A live read-tool check confirmed GPT-5.4
mini can continue on the next call at medium effort. Use `/route receipt` to
review model mix, usage, estimates and allowances. The per-decision cost stream
is in [`verification/traces/decision-economics.jsonl`](verification/traces/decision-economics.jsonl);
the explanatory table is [`verification/DECISION_ECONOMICS.md`](verification/DECISION_ECONOMICS.md).

## How to opt out

Use `/route off` to keep the most recent model and effort, subject to the
sensitive-work floor. Ordinary physical selection bypasses the plugin’s ledger.
The Harbor launcher independently enforces a request limit and estimated budget
for all three evaluated configurations.

The frozen held-out runs did not exercise sub-task routing or compaction; the
offline/development evidence for both is linked from
[`RESULTS.md`](RESULTS.md#context-integrity) and is not presented as a held-out
result. The original forecasts score **Brier 0.148333**; all three events were
absent and the misses are explained in
[`verification/PREDICTION_SCORE.md`](verification/PREDICTION_SCORE.md).
