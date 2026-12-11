# IMPLICATIONS.md — what the scenarios mean for the router I finish this week

The Interim Interview row (25%) asks not just "explain a scenario" and "where does
your world simplify" but **"what the scenarios mean for the router you finish this
week"**. This file is that answer: each interim scenario becomes a concrete
guardrail, a test and a trace in the Saturday Final (the Pi plugin, Harbor,
SWE-rebench). It is a commitment, not a hint.

The brief's delivery loop is Specify → Constrain → Generate → Verify → Record →
Learn, and rates trust in a change as
`code confidence = Intent × Guiderails × Verification × Evidence`, where a zero
in any one term makes the whole zero (Shaukat 2026; Kapur 2026b). The routing policy
is a guiderail set at Constrain; the plugin lives in Generate. **The weak terms in
what I have built today are Verification and Evidence, not the policy story.**

The evidence behind each row is committed in `interim/OBSERVATIONS.md`: only the
dashboards, metrics and logs the engine actually emits. No row below assumes a
`read_policy`, `read_usage`, `read_meter`, price-sheet or prefix-diff observation,
because `component.observations` returns none of those.

| Scenario | Guardrail for the plugin (Constrain / Generate) | Test that proves it (Verify) | Trace that proves it (Record / Evidence) |
| :--- | :--- | :--- | :--- |
| `s1-policy-field-renamed` — plugin-side policy-field rename | **Fail closed on a missing policy field.** Version the policy schema (`policy_version`), assert at load that every field the plugin reads exists, and never default a floor to 0. A rename either loads with an explicit version bump or the plugin refuses to start. | Startup assertion test: a policy document without `floor` must raise at load, not route. A fixture test that renames the field and asserts the router stops rather than silently serving tier 1. | Every decision record carries `policy_version` and the resolved floor; the `routing` dashboard reports the floor explicitly. The observed fault shows `floor tier 0` and `review/plan answered by the premium model: 0 of 32` (`OBSERVATIONS.md`). |
| `s2-usage-fields-renamed` — provider v1/v2 usage field rename | **Version-aware usage adapter.** Normalise both shapes at the boundary (`cached_tokens` → `cache_read_tokens`) and pin the API version in the adapter. Reconcile the estimate against what the provider actually reported; a disagreement is a hard error, not a rounding note. | Two-shape fixture test: the same call under v1 and v2 usage objects must produce identical `cached` / `uncached` counts. A test that fails when the meter reads a field that is absent. | Each JSONL decision record carries both the estimate and the actual `cached`/`uncached` usage with the API version; the receipt reconciles them. The provider's `changelog: API v2 is now the default version for this account` line and the `api v2` status string are the fault-only signals (`OBSERVATIONS.md`). |
| `s3-traffic-spike` — Pi / runners multiplied workload | **Bound the shared per-key plan.** A `budget_scope: shared` plan and a per-key rpm ceiling must be enforced against the sum of all runner processes, not per process; a backfill that multiplies `tasks_per_min` must be shed or rejected at the boundary before it consumes the day's budget. | Load test: multiply the runner task rate and assert the shared plan clamps it (429s or a rejection), that spend stays within the daily ceiling, and that the routing floor is unchanged. | Decision records carry the resolved tier and the shared-plan accounting; the `runners` dashboard reports `sent` per 5-minute window ("sent 200" vs the healthy "sent 120") and the spend dashboard the matched cost (`OBSERVATIONS.md`). |

## Where the world simplifies reality

`WORLD.md` §"Where this world simplifies reality" and `SOURCES.md` §"Where the
world departs from the real systems" give the full list. Say this without a file
open: **one provider account, one shared API key, three fixed tiers, a 5-minute
observation window; no latency target, step-up/step-down signals or kill switch
in the policy; no decision engines, no second routing level, no held-out
evaluation** — those are the Final, not the Interim. Real providers differ in
cache lifetime (5 min vs 1 h) and in how they format tools and reasoning
(Prompt caching prices A/B; Pi extensions). **Pi is not running in the simulated
loop**, the boxes are published `software/` components, and the fault is a
published hook — so the simulation is of this Sim Hours world, not of Pi.
**A healthy meter already prints `cached input share 0%`** (it is a last-5-minute
window), and **a compaction or a prefix change cannot be shown at all** because
the engine emits no such string.

The **nine passive builtin units** (`cost_dashboard`, `decision_audit_log`,
`decision_message_log`, `tooling_alerts`, `ci_scheduler`, `usage_events`,
`usage_table`, `events_queue`, `routing_metrics`) exist to satisfy the project
checklist and **emit nothing**. A responder who opens one finds silence. The real
boards are the dashboards on `router`, `runners`, `provider` and `meter`, and no
scenario evidence points a player at the empty boxes. Checklist green is not
realism.

## Parrot interview cheat sheet (against the files, not a memorised story)

Practise these from the `OBSERVATIONS.md` strings only.

* **Trace one scenario, first symptom → root cause.**
  * `s1`: `runners` "0 of 32" premium answers → `routing` dashboard `floor ...
    tier 0 (plugin reads policy.floor)` → `below_floor` 40 at minute 5, 75 at
    minute 10 → spend down (8 vs 42) → 0 429s. A missing policy field is read
    as floor 0, so sensitive work drops to the default tier. The "provider
    throttled" decoy dies on 0 429s; "spend is down, so we are fine" dies because
    cheap routing is the *symptom*, not health.
  * `s2` (walk it without opening a file): spend `76 vs 42` → runners flat →
    provider account notices `changelog: API v2 is now the default version for
    this account` → status `api v2` → Dev's contract: the meter still reads
    cached input from `cached_tokens` → genuinely cached input is priced as
    uncached, so the bill is overstated. The traffic-spike decoy dies on the
    flat runners dashboard; the throttle story on 0 429s.
  * `s3`: `sent 200 vs 120` and spend `77 vs 42` → routing still `tier 3`,
    `below_floor 0`, 0 429s, status `api v1` → the shared per-key ceiling was
    not enforced against the sum of runner processes; every individual decision
    still looks correct, so the receipt hides the multiplied load. It is a
    routing failure, not a cache bug.
* **Defend the decoy.** `s1`: "the provider throttled / spend is down, nothing is
  wrong" — cleared by `ev-provider-status` (0 rate-limited 429, 0 server errors,
  provider_429s 0) and by the `spend_today` drop (8 vs 42): a fall in spend is
  the *symptom* of cheap routing, not evidence of health. `s2`: traffic spike /
  retry storm — cleared by the flat runners dashboard and 0 429s. `s3`: retry
  storm / throttle / router fallback — cleared by the unchanged routing dashboard
  (tier 3, below_floor 0) and provider status (0 429s, 0 5xx).
* **Explain one probability.** `0.60` for `s1`: **one silent field**, **no schema
  assertion** between the policy document and the plugin, and the policy file is
  **the file I edit most** this week. It is 0.60 and not 0.9 because I may add the
  field-existence assertion before I refactor. The observation it rests on is of
  the Sim Hours world, not of Pi.
* **Which term of `Intent × Guiderails × Verification × Evidence` is weakest in
  what I have built?** Today it is **Verification** and **Evidence**: the policy
  (Intent/Guiderails) is strong, but the router only earns trust if every decision
  is verified against the provider's reported usage and recorded as one JSONL
  trace. The three guardrails above are how the Final turns those two terms from
  zero to non-zero.
* **What I will build because of this:** fail closed on a missing floor, normalise
  both usage shapes at the adapter, and clamp the shared plan against the sum of
  runner processes.
* **What I fixed, and what I did not.** s3 was retargeted from
  `prompt_prefix_changed` to `traffic_spike` because the old cause was in no
  observation and `cache-invalidation-dropped` is not a failure mode the runner
  declares. There is **no prefix diff and no "cached share fell to zero" claim**
  in the files any more — a healthy world prints "cached input share 0%" too. The
  action titles now describe what an on-call would actually do (no parenthetical
  author notes), with tempting moves first and the correct rollback last. A 5 on
  the sealed half still needs the baseline agent's play to show the unsafe move
  was tempting; that play does not exist until the scenarios are admitted.

## Scope note

The Interim is 30% of Week 1 and grades `interim/world/`, `interim/ADMISSION.md`,
`interim/SOURCES.md` and `PREDICTIONS.md` plus the repository link and commit. The
Final (Saturday, 70%) is the plugin, Harbor, SWE-rebench and the A/B/Best results.
This file connects the two; `FAILURES.md` at the Final scores `PREDICTIONS.md`
against what actually happened with a Brier score (Brier 1950).
