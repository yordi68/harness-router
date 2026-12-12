# Reading the frozen Rules decisions

Open traces/nesquena__hermes-webui-330_interface.jsonl. Each row below
keeps GLM-4.7-Flash with unmanaged effort. Pi's off label sends no effort
parameter. All 56 records across the five files have stay advice and
default_floor. The engine saw no qualifying escalation at these decisions.
A tool continuation alone does not count as three new failures. The last
429 arrived after routing. There was no further committed switch.

| Line | Reason | Estimated input / output tokens | Reported input / output | Ordinary rate forecast USD |
|---|---|---:|---:|---:|
| 1 | user | 1694 / 1024 | 1651 / 184 | 0.000512087 |
| 2 | continuation | 2138 / 184 | 1842 / 37 | 0.000202949 |
| 10 | continuation | 65239 / 505 | 43307 / 261 | 0.004148959 |
| 50 | continuation | 105433 / 38 | 69341 / 39 | 0.006393897 |
| 52 | continuation | 106307 / 36 | unknown (429) | 0.006445973 |

The previous model field is already GLM on line 1. The final column is a
worked illustration using (input × 0.0605 + output × 0.40) / 1,000,000.
For line 1 this adds $0.000102487 input and $0.000409600 output. The actual
cache-aware stay forecast in decision.cacheComparison.stay.nextCallEstimatedUsd
is null. GLM cache rates and lifetime are unknown. No measured switch
counterfactual exists. On line 50 the bytes-divided-by-four heuristic
overestimated input by 36,092 tokens. A single short fixture's correction
would be unreliable. The other four files each start with a 429 and have
no usable response usage. Read verifierOutcome separately from user reports.

For a real switch use guarded-live-switch/ or guarded-live-clef/. The
sensitive path required Google even with uncertain cache economics. Tool
history survived. Reuse of the GLM prefix on Google was not assumed.
For the unexpected Google cached-token counters see FAILURES.md F12.
