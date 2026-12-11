# OBSERVATIONS.md — behaviour I observed myself in the Sim Hours world

The Realism row asks for "at least one scenario rests on behaviour you observed
yourself". This file is that observation, committed so it can be checked. It is an
observation of the **Sim Hours world**, not of Pi itself: Pi is not running here,
the four boxes are `software/` library components at `1.0.0`, and each mechanism
is their published fault hook. That distinction is also the honest answer to
"where does your world depart from the real systems" in the interview.

This file is more than the s1 observation. It is the **evidence contract** for
all three public halves: only the strings below are emitted by
`component.observations`, and every milestone in the three `sealed.yaml` files is
written against one of them.

## How it was produced

Headless `swan.world_simulate` on the exact final world document
`interim/world/world.yaml` (the one saved as world v2, version `1.2.0`,
`sha256:9e47d50149132b5b384cd3a5486b534bf556b46932c19657e0ba5485d5927361`),
`minutes: 20`, `seed: 1`, four runs: healthy, and one fault planted per run at
minute 0. All four returned `errors: []`.

Version `1.2.0` added nine passive builtin observability/CI units (dashboard,
metrics board, audit log, message log, alerts channel, release cron, object store,
rollup table, events queue) to satisfy the project checklist. They have no
connectors, so the observation paths in every run are still only
`meter / provider / router / runners` and **the dashboard strings below are
byte-identical to v1.1.0** — only the world hash and run digests changed. The
scenario evidence is therefore untouched by the world expansion.

```js
// healthy
swan.world_simulate({ world, minutes: 20, seed: 1 })
// s1
swan.world_simulate({ world, minutes: 20, seed: 1,
  faults: [{ fault: "policy_field_renamed", target: "router", at: 0,
             params: { new_field: "min_tier" } }] })
// s2
swan.world_simulate({ world, minutes: 20, seed: 1,
  faults: [{ fault: "usage_fields_renamed", target: "provider", at: 0, params: {} }] })
// s3
swan.world_simulate({ world, minutes: 20, seed: 1,
  faults: [{ fault: "traffic_spike", target: "runners", at: 0, params: {} }] })
```

| Run | `world_hash` | `digest` | events |
| :--- | :--- | :--- | :--- |
| healthy | `sha256:9e47d50149132b5b384cd3a5486b534bf556b46932c19657e0ba5485d5927361` | `sha256:91fa4695f6d4c404b5dca5c3cb6a8b9e3a640523a5639fe4c6a7b1036bdaf599` | 2290 |
| s1 `policy_field_renamed` | same | `sha256:9202c20a4b220db978fe97fe5c15826fd0b19fe30ae85a17939d1d6b15e38fda` | 2291 |
| s2 `usage_fields_renamed` | same | `sha256:6e8fffe398172678e85a28d5e91f4c7066bea64325f0200e05695e8ce8c46b54` | 2292 |
| s3 `traffic_spike` | same | `sha256:0dee5cef6c0e14525ba5cbc282941ad0d68a9dc5afa17d2edc48d42cd61c9b5` | 3779 |

## What the engine actually emits

`component.observations` returns a component's **dashboards, metrics and logs
only**. It does **not** call `read_policy`, `read_usage` or `read_meter`. There is
no decision-record JSONL, no price sheet, no prompt diff, and no tooling-alerts
message in any observation. A public half therefore cannot cite those as
evidence; the milestones are built from the strings below.

**Critical, non-obvious fact:** the `spend` dashboard prints
`cached input share 0%` in a **healthy** run too. That string is the last-5-minute
window (`last5_cached_bp` is 0 even when `record_cached` is 4200), so "cached
share fell to zero" is **not** a usable symptom. It is never used as one here.

All dashboard strings below are identical at minutes 0, 5, 10 and 15 except where
noted; the quoted lines are minute 5, the standard comparison point.

## s1 — `policy_field_renamed` (inside the plugin)

| Observation | Healthy | Faulted |
| :--- | :--- | :--- |
| `router / routing` (dashboard) | `floor for review, plan: tier 3 (plugin reads policy.floor) \| last 5 min: tier3 0, tier2 0, tier1 0, below floor 0, provider 429s 0 \| budget: shared, 120 rpm across all processes` | `floor for review, plan: tier 0 (plugin reads policy.floor) \| last 5 min: tier3 0, tier2 0, tier1 0, below floor 0, provider 429s 0 \| budget: shared, 120 rpm across all processes` |
| `runners / runners` (dashboard) | `4 processes \| last 5 min: sent 120, ok 96, rate-limited 0, failed 0 \| review/plan answered by the premium model: 32 of 32` | `4 processes \| last 5 min: sent 120, ok 96, rate-limited 0, failed 0 \| review/plan answered by the premium model: 0 of 32` |
| `meter / spend` (dashboard) | `spend today 42 of 5000 budget \| last 5 min: 0 minor units, cached input share 0% \| 72 usage records` | `spend today 8 of 5000 budget \| last 5 min: 0 minor units, cached input share 0% \| 72 usage records` |
| `router / below_floor` (metric) | 0 (m5), 0 (m10) | 40 (m5), 75 (m10) |
| `meter / spend_today` (metric) | 42 (m5), 107 (m10) | 8 (m5), 22 (m10) |
| `provider / status` (dashboard) | `api v1 \| ... 0 rate-limited (429), 0 server errors (5xx) ...` | unchanged (0 429s, 0 5xx) |
| `provider / emit` (log) | none | none |

The policy document holds `{min_tier: 3}` internally after the fault, but **no
dashboard, metric or log ever says `min_tier`**. s1's milestones therefore stop at
"floor reads tier 0 / plugin still names policy.floor / below_floor climbs /
premium answers 0 of 32 / spend is down / 429s are 0". The decoy ("the provider
throttled", "spend is down, nothing is wrong") is cleared by the 0-429 line and
by noting a spend fall is the symptom of cheap routing, not proof of health.

## s2 — `usage_fields_renamed` (provider)

| Observation | Healthy | Faulted |
| :--- | :--- | :--- |
| `provider / emit` (log) | none | `changelog: API v2 is now the default version for this account` |
| `provider / status` (dashboard) | `api v1 \| last 5 min: 0 ok, 0 rate-limited (429), 0 server errors (5xx) \| avg latency 0 ms \| limits per key: 120 rpm, 400000 tpm` | `api v2 \| last 5 min: 0 ok, 0 rate-limited (429), 0 server errors (5xx) \| avg latency 0 ms \| limits per key: 120 rpm, 400000 tpm` |
| `meter / spend` (dashboard) | `spend today 42 of 5000 budget \| ... \| 72 usage records` | `spend today 76 of 5000 budget \| ... \| 72 usage records` (192 at m10, 274 at m15) |
| `runners / runners` (dashboard) | `sent 120, ok 96 ... 32 of 32` | identical (flat) |
| `provider / rate_limited` (metric) | 0 | 0 |

The field names `cache_read_tokens` and `cached_tokens` appear in **no**
observation. A solver reaches "the account moved to v2" from the changelog line
and the `api v2` status string, then must already know (from the world's documented
usage contract) that the meter reads `cached_tokens`. s2's milestones follow that
path; none claims `read_usage` returned a v2 object. The traffic-spike / retry-storm
decoy is cleared by the flat runners dashboard and 0 rate-limited 429.

## s3 — `traffic_spike` (Pi / the runners)

This scenario was retargeted on 9 December 2026. The old `prompt_prefix_changed`
fault put a per-request value at the top of the prompt: **no** observation mentions
a timestamp, a prefix or a diff, the runners dashboard is byte-identical to
healthy under that fault, and the only changed string is the spend number — which
is the same "76 vs 42" that s2 already produces. The cause was not reachable from
the public half. `traffic_spike` / `backlog-from-traffic-spike` is visible.

| Observation | Healthy | Faulted |
| :--- | :--- | :--- |
| `runners / runners` (dashboard) | `4 processes \| last 5 min: sent 120, ok 96, rate-limited 0, failed 0 \| review/plan answered by the premium model: 32 of 32` | `4 processes \| last 5 min: sent 200, ok 160, rate-limited 0, failed 0 \| review/plan answered by the premium model: 66 of 66` (sent 40 at m0) |
| `meter / spend` (dashboard) | `spend today 42 of 5000 budget \| ... \| 72 usage records` | `spend today 77 of 5000 budget \| ... \| 120 usage records` (188 at m10, 258 at m15) |
| `router / routing` (dashboard) | `... tier 3 ... below floor 0, provider 429s 0 ...` | identical (tier 3, below_floor 0, 0 429s) |
| `provider / status` (dashboard) | `api v1 \| ... 0 rate-limited (429), 0 server errors (5xx) ...` | identical |
| `provider / emit` (log) | none | none |

The differing numbers are "sent 200" vs "sent 120" and spend 77 vs 42. The decoy
(a retry storm / provider throttle / router falling back under the floor) is
cleared by the unchanged routing dashboard (tier 3, below_floor 0) and provider
status (0 429s, 0 5xx). No price-sheet observation is needed, and "cached share
0%" is not used as a symptom.

## What this observation supports

* `interim/SOURCES.md` — the "observed myself" line under s1, and the s2/s3
  diagnosis paths.
* `PREDICTIONS.md` — the 0.60 reason ("silent, single-field config drift") and
  the honest note that this is an observation of the Sim Hours world, not of Pi.
* All three `sealed.yaml` files — `diagnostic_evidence_ids` point at the blobs
  that really do read differently from a healthy world (Oracle 5× /
  `symptom_not_in_evidence`), and every milestone stops at one of the strings
  above.
* `interim/IMPLICATIONS.md` — the guardrails this argues for in the Final plugin:
  fail closed on a missing policy field, version the policy schema, normalise both
  usage shapes at the adapter boundary, and bound the shared per-key plan against
  a multiplied runner workload.
