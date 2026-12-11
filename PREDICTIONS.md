# PREDICTIONS.md

Probabilities (0 to 1) that each admitted scenario happens **in my own runs this
week** — the runs of the Week 1 routing plugin I am building for Pi. They are
scored against `FAILURES.md` with a Brier score (**Brier 1950**) as committed at
the interim deadline. They are deliberately not equal: each follows from a named
feature of the plugin, and the spread is the point.

`FAILURES.md` at the Final should use the same three scenario ids as the table
below. s3's id was renamed from `s3-prompt-prefix-changed` to `s3-traffic-spike`
on 9 December 2026 when the scenario was retargeted (see
`interim/ADMISSION.md`); the probability itself is unchanged.

| Scenario | Mechanism (published fault hook) | P(happens this week) |
| :--- | :--- | :--- |
| `s1-policy-field-renamed` | `router.policy_field_renamed` | **0.60** |
| `s2-usage-fields-renamed` | `provider.usage_fields_renamed` | **0.25** |
| `s3-traffic-spike` | `runners.traffic_spike` | **0.15** |

## What counts as the scenario "happening" in my own runs

Brier scoring needs an unambiguous binary outcome, so each probability is a
prediction of a specific, observable event in the Week 1 tuning or held-out runs.
`FAILURES.md` (committed at the Final) records which occurred.

* **s1** — a policy edit (a rename, or any change) leaves `derive.floor` at 0
  **without an assertion failing**, and at least one `review`/`plan` task in a run
  is routed below tier 3 before I notice. A rename I catch at load because the
  version assertion fires does **not** count.
* **s2** — at least one call in a run whose JSONL decision record's cached-token
  count disagrees with the provider's reported usage because of a v1/v2 field-name
  mismatch, and I find it through the cost dashboard rather than at the adapter
  boundary. A mismatch handled by the normaliser at parse time does not count.
* **s3** — a sub-task backfill or a retry loop multiplies the tasks a runner
  process sends in a run (the `traffic_spike` shape), the shared per-key plan /
  daily cost ceiling is consumed before the task ends, and I find it through the
  spend dashboard rather than through a plan clamp at the boundary. A run that
  stays within the shared plan does not count.

## s1-policy-field-renamed — 0.60

The plugin reads its floor from **one named field of the policy document**
(`policy_field`, default `floor`) and computes
`derive.floor = plugin_field in policy ? policy[plugin_field] : 0` — a missing
field is silently read as floor 0. Requirement 1 of the brief insists the policy be
"rules a non-engineer at Copperline can read in one file", so I will be rewriting
and renaming fields in that file all week while I add the cost ceiling, latency
target, step-up/step-down signals and the kill switch. There is no schema-version
check between the policy document and the plugin yet (I have `read_policy` and
`/route`, but no assertion that the field I read exists), and the failure is
**silent**: `below_floor` alone does not tell me the floor is gone, only that tasks
went under it. A single readability rename during a refactor is the single most
likely way I break my own router this week. I observed exactly this in a headless
`swan.world_simulate`: with `policy_field_renamed` planted, the `routing` dashboard
went from "floor tier 3 (plugin reads policy.floor)" to "floor tier 0" and the
`runners` dashboard from "32 of 32" to "0 of 32" premium answers, while the
router kept serving review/plan tasks at the default tier. The healthy and faulted
dashboard strings, the `below_floor` metric and the final state are committed in
`interim/OBSERVATIONS.md`; the run is deterministic (`seed: 1`, 20 minutes,
`world_hash sha256:9e47d501…`). It is an observation of the **Sim Hours world**,
not of Pi itself — Pi is not running in that loop, the boxes are published
`software/` components and the fault is their published hook. High, but not
certain — I may add the field-existence assertion before I refactor, which is why
it is 0.60 and not 0.9.

## s2-usage-fields-renamed — 0.25

Requirement 3 makes me log "the cached and uncached token counts the provider
actually reported" after every call, and the model pool must contain at least two
providers. Providers genuinely differ: v1 usage is
`{prompt_tokens, completion_tokens, cached_tokens}`, v2 is
`{input_tokens, output_tokens, cache_read_tokens}`. The plugin's JSONL decision
record and the receipt therefore have to parse two usage shapes, and a meter that
reads only `cached_tokens` will see zero cached input the moment one account flips
to v2. I will almost certainly hit a v1/v2 field mismatch while wiring the second
provider. It is lower than s1 because I know about the two shapes up front (I
read both price sheets and the provider docs), I intend to pin the API version in
the adapter, and a cost-dashboard discrepancy is loud — it fires the over-budget
alert — so I would notice and fix it quickly. 0.25.

## s3-traffic-spike — 0.15

Requirement 1 gives the plugin a **shared per-key plan and a cost ceiling per
task** (`budget_scope: shared`, `plan_rpm: 120` on one `api_key`), and requirement 7
asks for a receipt that reports cost. The runner component's published
`traffic_spike` hook is "a backfill or a new feature multiplies the tasks each
process sends", and the shared plan is enforced against the sum of all processes,
not per process — so a sub-task backfill or an unbounded retry loop is the way a
single run can consume the day's budget while every individual routing decision
still looks correct. I am deliberately building the plan clamp at the boundary,
so the chance I let a multiplied workload through in my own runs is low; it stays
above zero because the held-out harness fans work out to runner processes and a
retry loop is one place I do assemble a fresh sub-task context. 0.15.

## Why the spread is real

* **0.60** — a silent, single-field config drift in the file I am editing most.
* **0.25** — a known two-shape integration I am deliberately instrumenting.
* **0.15** — a shared-plan/load mistake the boundary clamp is designed to catch.

If all three come true, the Brier score is poor; if only s1 comes true, it is good.
`FAILURES.md` (written during the final, committed against this file) records which
actually occurred in the tuning and held-out runs. `interim/IMPLICATIONS.md` maps
each scenario to the guardrail, test and trace it buys in that plugin — the
Interview row's "what the scenarios mean for the router you finish this week".
The Saturday final (the plugin, Harbor, SWE-rebench) is out of scope for this
interim.
