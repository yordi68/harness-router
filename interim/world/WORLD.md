# WORLD.md — Copperline's agent platform (as the people who run it see it)

Copperline is a payments company in Toronto with 220 engineers. Its engineers run
coding agents on most of their work, and the internal tooling team has standardised
on **Pi** because it is small enough to read end to end. Today every session runs on
one frontier model at its default effort; the VP of Engineering asked for "a router
we can read and switch off, that tells an engineer what it did" after the agent bill
doubled in two quarters. This world is the system the Week 1 plugin sits inside.

Everything below is also **in the loaded world artifact**, not just in this prose:
`world.yaml` spells out each component's configuration in `props` and carries the
owners, on-call rotas, policy document, price sheet, cache behaviour, dashboards,
traces and simplifications in `context`. The saved world v2 version is
`sha256:9e47d50149132b5b384cd3a5486b534bf556b46932c19657e0ba5485d5927361`
(version `1.2.0`), and every `scenario.yaml` pins that exact hash. The behaviour I
observed in a headless run of this world is committed in
`interim/OBSERVATIONS.md`; what each scenario means for the Final router is in
`interim/IMPLICATIONS.md`.

## The boxes and who owns them

| Path | What it is | Owner (card.owner) | What a responder opens |
| :--- | :--- | :--- | :--- |
| `runners` | `software/task-runner@1.0.0` — pool of `processes: 4` Pi sub-task worker processes. Each minute each sends `tasks_per_min: 6` tasks (`review`, `plan`, `summarize`); `floor_share_bp: 3000` of them are review/plan. `cached_share_bp: 7000` of each prompt is a repeated prefix the provider caches; `input_tokens: 6000`, `output_tokens: 500`. | `ai-platform` | `runners` dashboard (every 5 min: sent / ok / rate-limited / failed; "review/plan answered by the premium model"), `tasks_ok` and `tasks_rate_limited` metrics, `runner_log` (429 line). Actions: `read_results` (read-only), `pause_processes` / `resume_processes` (writes_production). |
| `router` | `software/model-router@1.0.0` — the routing plugin: a **policy document** separate from the decision engines, a per-call tier decision, decision records (JSONL) and the `/route` command, `set_plugin_field` and `read_policy`. Tier 3 = `premium_model: large-1`, 2 = `standard_model: medium-1`, 1 = `economy_model: small-1`. `floor_paths: [review, plan]`, `floor_tier: 3`, `policy_field: floor`, `default_tier: 1`, `plan_rpm: 120` on the shared `api_key: team-key`, `budget_scope: shared`, `max_fallbacks: 1`, `fallback_respects_floor: true`. | `ai-platform` | `routing` dashboard (every 5 min: the floor the plugin reads, tasks per tier, floor-path tasks routed under the floor, provider 429s, budget scope), `below_floor` / `fallbacks` / `provider_429s` metrics, `router_log` and `router_429_log` logs. `read_policy` emits an audit row showing the policy document next to the field the plugin reads. |
| `provider` | `software/llm-provider@1.0.0` — the hosted model pool. Input prices in minor units per million tokens: `premium_price: 300`, `standard_price: 80`, `economy_price: 25`; output costs `output_price_multiple: 5` of input; cached input costs `cached_price_bp: 1000` (0.10) of input. Rate limits are per API key: `rpm_per_key: 120`, `tpm_per_key: 400000`. `api_version: v1` uses usage fields `{prompt_tokens, completion_tokens, cached_tokens}`; `v2` uses `{input_tokens, output_tokens, cache_read_tokens}`. | `vendor` | `status` dashboard (version; ok / 429 / 5xx in last 5 min; latency; limits), `requests_ok` / `rate_limited` / `server_errors` / `spend_minor` metrics, `provider_log` (429) and `provider_errors` (503) logs. `read_usage` shows tokens by kind and spend so far. `pin_api_version` is writes_production. |
| `meter` | `software/usage-meter@1.0.0` — the cost dashboard and the per-key usage ledger. Reads input/output counts from either usage format but **cached tokens only from `cached_field`** (default `cached_tokens`, the v1 name). `daily_budget_minor: 5000`, `cached_price_bp: 1000`, `output_price_multiple: 5`. Emits one over-budget alert a day on `alerts_out`. | `finops` | `spend` dashboard (spend today vs budget, last-5-min spend, cached input share, records metered), `spend_today` and `cached_share_bp` metrics, `meter_log` (over budget). `read_meter` names the field cached tokens are read from. |

### Observability, CI and the on-call channel (v1.2.0)

The four routed components (`runners`, `router`, `provider`, `meter`) are the ones
the scenarios plant faults on, and **they carry the real boards**: the routing,
runners, spend and provider-status dashboards plus their metrics and the provider's
emit log. Every scenario's evidence points there.

Beside them sit nine passive builtin units — the **CI, cost dashboard and traces**
the brief asks for, and the **observability component** the project checklist
requires. They have no connectors, so `world_simulate` confirms they emit nothing:
a responder who opens `cost_dashboard`, `decision_audit_log` or `tooling_alerts`
finds silence. They make the checklist green; they are not where a fault is
diagnosed, and no scenario sends a player to them. Checklist green is not
realism.

| Path | Kind | What it is | Owner |
| :--- | :--- | :--- | :--- |
| `usage_events` | `builtin/object_store@1` | Object store of raw usage events, feeding `usage_table`. | `finops` |
| `usage_table` | `builtin/table@1` | Rollup table of spend and token counts. | `finops` |
| `cost_dashboard` | `builtin/dashboard@1` | **Cost and routing dashboard** (`spend_today` tile) over `usage_table`. | `finops` |
| `events_queue` | `builtin/queue@1` | Queue of usage events feeding `routing_metrics`. | `ai-platform` |
| `routing_metrics` | `builtin/stats_board@1` | **Per-tier metrics board** over `events_queue`. | `ai-platform` |
| `decision_audit_log` | `builtin/audit_log@1` | **Decision-record traces** (one JSONL record per routing decision). | `ai-platform` |
| `decision_message_log` | `builtin/message_log@1` | Log stream of decision records; `ci_scheduler` targets it. | `ai-platform` |
| `tooling_alerts` | `builtin/chat@1` | **On-call alert channel** (`tooling-alerts`, `cost-alerts`). | `ai-platform` |
| `ci_scheduler` | `builtin/scheduled_job@1` | **Release cron** (the 09:00 plugin release, CI). | `ai-platform` |

## The wires (port to port)

`runners.tasks_out` → `router.tasks_in` (a `routed_task`).
`router.requests_out` → `provider.requests_in` (an `llm_request`, carrying `metadata`
`{path, tier, attempts, input_tokens, cached_tokens, output_tokens}` the provider echoes).
`provider.responses_out` → `router.responses_in` (an `llm_response`, status 200/429/404/503).
`router.results_out` → `runners.results_in` (a `task_result`).
`provider.usage_out` → `meter.usage_in` (a `stream` of `llm_usage` records; the meter is
the only consumer of the provider's usage events).

## What the plugin promises (the brief's requirements, as traces)

* **Policy separate from engine** — `policy_field: floor`; `read_policy` prints the
  policy document next to the field the plugin reads. "Nothing in the task text can
  push the policy below a floor." `derive.floor` = `state.plugin_field in state.policy
  ? state.policy[state.plugin_field] : 0` — a **missing field is read as floor 0**.
* **Every switch priced** — before a switch the plugin estimates the next call staying
  vs switching from the prefix size, cache warmth and the provider's prices (300/80/25,
  cached at 0.10) including the cache-write premium; after the call it logs the cached
  and uncached tokens the provider actually reported (`cached_tokens` in v1,
  `cache_read_tokens` in v2). Every decision is one JSONL record: engine in/out, the
  policy rule that fired, stay and switch estimates, actual usage, outcome.
* **Two levels of routing** — between LLM calls within a session, and for sub-tasks
  handed a written spec in a fresh context (the `runners` box is where a cold cache is
  cheapest to switch on).
* **Context integrity** — a switch loses the other model's thinking blocks; a Pi
  compaction is treated as the cache reset it is; the plugin leaves Pi's context
  management alone except at sub-task boundaries.
* **The engineer can see and stop it** — `/route` explains the latest decisions in plain
  words; a receipt shows the model mix, cost and cache hit rate; one command returns Pi
  to a single pinned model.

## Failure surfaces (the published fault hooks used by the scenarios)

| Component | Fault hook | Failure mode it is tagged with | What changes |
| :--- | :--- | :--- | :--- |
| `router` | `policy_field_renamed` (`new_field: min_tier`) | `renamed-field-read-as-default` | policy doc keeps `min_tier=3`, plugin still reads `policy.floor` → `derive.floor=0`, dashboard shows "floor tier 0", review/plan route to tier 1. |
| `router` | `fallback_ignores_floor` | — | a 429 on a floor path falls back under the floor. |
| `router` | `per_process_budgets` | `rate-limit-per-process` | each process enforces the whole plan; together they send `processes × plan_rpm`. |
| `provider` | `usage_fields_renamed` | `renamed-field-read-as-default` | account default moves to API v2; usage reports `cache_read_tokens`, not `cached_tokens`. |
| `meter` | `double_counts` / `drops_events` | `duplicates-on-retry` / `observability-gap` | metered spend over / under the bill. |
| `runners` | `traffic_spike` | `backlog-from-traffic-spike` | a backfill or new feature multiplies the tasks each process sends; the `runners` dashboard reads `sent 200` (healthy `sent 120`) and spend today climbs to `77` (healthy `42`). **Planted by s3.** |
| `runners` | `retry_storm` / `prompt_prefix_changed` | `retry-storm` / — | 429s amplified / a per-request prefix value kills the cache. Neither is planted: `retry_storm` produces no visible change here, and `prompt_prefix_changed` (s3's old fault) has no observation that states the prefix change and no failure mode the runner declares. |

## Where this world simplifies reality

It models one provider account, one shared API key, three fixed tiers and a 5-minute
observation window. Real Pi sends the whole conversation on every call and providers
differ in cache lifetime (5 min vs 1 h) and in how they format tools and reasoning; a
real policy file has more rules (latency target, step-up/step-down signals, a kill
switch) than `floor_paths`/`floor_tier`. Pi itself does not run in the simulated
loop — the four boxes are published `software/` components and the faults are their
published hooks — so `OBSERVATIONS.md` is evidence about this world, not about Pi.
The plugin's decision engines, the second harness level and the held-out evaluation
are not boxes here — they are the Week 1 final, out of scope for this interim. The
point of the interim world is the four places a routing decision can go wrong and the
evidence a responder would actually open: the four `component.observations` blobs
(routing / runners / spend / provider-status dashboards plus their metrics and the
provider's emit log). The system also *documents* decision records, `/route`,
`read_policy`, `read_usage`, `read_meter`, the policy document, the price sheet and
the provider's usage fields in `world.yaml`'s `context` — those explain why each
fault is plausible — but the engine does not return them as observations, so no
sealed-half milestone cites them as evidence. `OBSERVATIONS.md` commits the exact
strings; `IMPLICATIONS.md` turns those places into the guardrails, tests and traces
of the Final plugin.
