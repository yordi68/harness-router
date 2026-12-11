# SOURCES.md

For each mechanism the scenarios rest on: where the behaviour is documented or
where I observed it, cited by the alias used in `guides/brief.md` and
`guides/project_details.md`. Nothing here is an invented fault: every planted
failure is a **published fault hook** of a `software/` library component, and the
rest is a documented property of Pi or a provider.

**Evidence contract (fixed 9 Dec 2026).** `component.observations` returns a
component's dashboards, metrics and logs only. It does **not** call `read_policy`,
`read_usage` or `read_meter`; there is no decision-record JSONL, no price sheet, no
prompt diff and no tooling-alerts message in any observation. The exact healthy vs
faulted strings — and the fact that `cached input share 0%` is printed by a
healthy world too — are committed in `interim/OBSERVATIONS.md`. Every mechanism
citation below is about why the fault is plausible; every *diagnosis* in the
sealed halves is built from those emitted strings.

## The published fault hooks (primary sources)

These are the definitions the sealed halves plant. They are read-only registry
content (`swan.component_get`), version `1.0.0`, published and admitted on this
engine; each fault's own `description` names the failure mode it corresponds to.

| Alias (component id) | Fault hook | What it does | Catalogue failure mode |
| :--- | :--- | :--- | :--- |
| `software/model-router@1.0.0` | `policy_field_renamed` (`new_field: min_tier`) | "The policy service publishes a new schema that renames the floor field; the routing plugin still reads the old name, finds nothing and treats the floor as 0". | `renamed-field-read-as-default` |
| `software/model-router@1.0.0` | `fallback_ignores_floor` | "A router release drops the floor check from the fallback path: a 429 or 5xx on a floor path falls back to a cheaper tier". | — |
| `software/model-router@1.0.0` | `per_process_budgets` | "Each process enforces the whole plan budget on its own … together they send processes × plan_rpm a minute to one shared key". | `rate-limit-per-process` |
| `software/llm-provider@1.0.0` | `usage_fields_renamed` | "The account's default moves to API v2: usage comes back as input_tokens/output_tokens/cache_read_tokens, so clients reading cached_tokens read nothing". | `renamed-field-read-as-default` |
| `software/llm-provider@1.0.0` | `rate_limit_cut` | "The plan's per-key limit drops … more requests get 429". | `provider-rate-limit` |
| `software/usage-meter@1.0.0` | `cached_field` (prop, default `cached_tokens`) | "cached input tokens only from `cached_field` (default `cached_tokens`, the v1 name)"; input/output counts are read from either usage format. | `renamed-field-read-as-default`, `duplicates-on-retry` |
| `software/task-runner@1.0.0` | `traffic_spike` (`factor`, default 4) | "A backfill or a new feature multiplies the tasks each process sends". | `backlog-from-traffic-spike` |
| `software/task-runner@1.0.0` | `retry_storm` | "A client release retries every 429 at once, copies times, without backoff". | `retry-storm` |
| `software/task-runner@1.0.0` | `prompt_prefix_changed` | "A change puts a per-request value (a timestamp) at the top of the prompt, so the provider's prompt cache stops matching and no input is cached". | — (not planted any more; see s3) |

The failure modes themselves are the catalogue entries in
`catalogue/mechanisms.yaml` (glossary: "a named way a kind of thing fails … the
catalogue entry formerly called a *mechanism*; the schema field stays
`mechanism`"). A v2 scenario uses **both**, in different places, and this split was
verified with `scenario_check`:

* `faults[].mechanism` is the component's **fault hook** (`policy_field_renamed`,
  `usage_fields_renamed`, `traffic_spike`) — that is what a v2 scenario plants on
  a composed component's path, and a hook the target does not declare is a
  compile error.
* `answer_key.root_causes[].mechanism`, `rubric.close[].mechanism` and the
  `submit_finding` step name the catalogue **failure mode**, because a finding's
  root cause is scored as component + failure mode. A hook name in those fields
  fails `mechanism_unknown`.

**`mechanism_kind` (fixed 9 Dec 2026).** Each composed component declares the
failure modes it accepts in its SwanScript `failure_modes` header, and the lint
checks a root cause / near miss against that list:

| Component | Declared failure modes |
| :--- | :--- |
| `software/model-router@1.0.0` | `renamed-field-read-as-default`, `rate-limit-per-process`, `provider-rate-limit`, `retry-storm` |
| `software/llm-provider@1.0.0` | `provider-rate-limit`, `upstream-5xx-burst`, `provider-outage`, `renamed-field-read-as-default`, `slow-upstream` |
| `software/task-runner@1.0.0` | `retry-storm`, `backlog-from-traffic-spike` |
| `software/usage-meter@1.0.0` | `renamed-field-read-as-default`, `duplicates-on-retry` |

This is why two old choices were changed: `cache-invalidation-dropped` (s3's old
root cause) is **not** declared by the task-runner, and `retry-storm` (s2's old
near miss) is **not** declared by the provider. Applied here:

* s1 → root `renamed-field-read-as-default` (router), near miss `rate-limit-per-process` (router).
* s2 → root `renamed-field-read-as-default` (provider), near miss `provider-rate-limit` (provider).
* s3 → root `backlog-from-traffic-spike` (runners), near miss `retry-storm` (runners).

The fault hooks stay in `sealed.yaml`'s `faults` so the parameters still apply.

## Per-scenario mechanisms and their citations

### s1-policy-field-renamed (caused inside the plugin)

* **Mechanism**: `software/model-router@1.0.0` → `policy_field_renamed`
  (failure mode `renamed-field-read-as-default`).
* **Why it can happen as written**: the router reads one named policy field and
  `derive.floor = plugin_field in policy ? policy[plugin_field] : 0`. Documented in
  the component's own `docs.md` ("If the field it reads is missing, the floor is
  0") and in **brief** requirement 1 — "Policy is separate from the decision
  engine … rules a non-engineer at Copperline can read in one file … Nothing in
  the task text can push the policy below a floor" and requirement 7 — the `/route`
  command "explains the latest decisions in plain words". A rename of that one
  field is a plugin-side change; `set_plugin_field` is the plugin's own
  `writes_production` action.
* **Observed myself**: headless `swan.world_simulate` on the four-component world
  with `policy_field_renamed` planted changed the `routing` dashboard from
  "floor for review, plan: tier 3 (plugin reads policy.floor)" to "tier 0" and the
  `runners` dashboard from "review/plan answered by the premium model: 32 of 32"
  to "0 of 32", while `below_floor` climbed and spend fell. The exact healthy and
  faulted strings, the `below_floor` metric, all four run digests and the
  reproduction command are committed in `interim/OBSERVATIONS.md` (deterministic:
  `seed: 1`, 20 minutes, `world_hash sha256:9e47d501…`). This is the "at least one
  scenario rests on behaviour you observed yourself" row of the realism rubric.
  It is an observation of the Sim Hours world, not of Pi itself.
* **Reachability**: the specific renamed field (`min_tier`) is held in the policy
  state but appears in **no** observation, so s1's milestones stop at what a
  responder can read — floor tier 0, the plugin still naming `policy.floor`,
  `below_floor` climbing, premium answers 0 of 32, spend down, 0 429s.
* **Related, as decoys/near misses**: `fallback_ignores_floor` and
  `per_process_budgets` (same component), `software/llm-provider@1.0.0`
  `rate_limit_cut` (the tempting "provider is throttling, so it fell back"
  story). The provider's 0-429 line is documented in the component's own
  `status` observable.

### s2-usage-fields-renamed (caused by the provider)

* **Mechanism**: `software/llm-provider@1.0.0` → `usage_fields_renamed`
  (failure mode `renamed-field-read-as-default`), interacting with
  `software/usage-meter@1.0.0`'s `cached_field` prop.
* **Why it can happen as written**: the provider documents two usage shapes —
  "In `v1` the usage object is `{prompt_tokens, completion_tokens,
  cached_tokens}`; in `v2` it is `{input_tokens, output_tokens,
  cache_read_tokens}`" — and `pin_api_version` is a production action on the
  account. The meter documents reading "cached input tokens only from
  `cached_field` (default `cached_tokens`, the v1 name)". This is exactly the
  contract behind **brief** requirement 3: "After the call, log the cached and
  uncached token counts the provider actually reported, so the estimate can be
  checked", and requirement 8 (traces). Cache pricing is documented in
  **Prompt caching prices A** (Anthropic) and **Prompt caching prices B**
  (OpenAI): cached input is a small fraction of the input price, which is why
  misreading it as uncached inflates the day's spend.
* **Diagnosis path (what the engine emits)**: faulted only, the provider's
  `emit` log carries `changelog: API v2 is now the default version for this
  account` and its `status` dashboard reads `api v2` instead of `api v1`, while
  the spend dashboard reads "spend today 76" instead of "42". The field names
  `cache_read_tokens` / `cached_tokens` appear in **no** observation — a solver
  reaches "the account moved to v2" from the changelog and status strings, and
  must already know from the world's documented usage contract that the meter
  reads `cached_tokens`. The milestones follow that path; none claims
  `read_usage` returned a v2 object. Strings committed in `OBSERVATIONS.md`.
* **Decoy**: a traffic spike / retry storm (`software/task-runner@1.0.0`
  `traffic_spike`, `retry_storm`) and a provider throttle are cleared by the flat
  runners dashboard and the provider's nominal status (0 rate-limited 429,
  0 server errors). Near miss: `provider-rate-limit` (declared by the provider).

### s3-traffic-spike (caused by Pi / the runners)

* **Mechanism**: `software/task-runner@1.0.0` → `traffic_spike` (failure mode
  `backlog-from-traffic-spike`), a runners/client-side change, not a plugin or
  provider change.
* **Why this replaced `prompt_prefix_changed` (9 Dec 2026)**: the old fault put a
  per-request value at the top of the prompt and produced a "cached share fell to
  zero" symptom. But no observation mentions a timestamp, a prefix or a diff; the
  runners dashboard is byte-identical to healthy under that fault; the healthy
  spend dashboard already prints "cached input share 0%"; and
  `cache-invalidation-dropped` is not a failure mode the task-runner declares.
  The cause was therefore not reachable from the public half and the scenario was
  most likely to fail Admission (`symptom_not_in_evidence`). The review's
  instruction — "change the sealed half to the cause that is visible" — is applied
  here: `traffic_spike` is a published hook whose effect IS visible.
* **Why it can happen as written**: the component's `traffic_spike` description is
  "A backfill or a new feature multiplies the tasks each process sends (failure
  mode backlog-from-traffic-spike)". In a harness that fans sub-tasks out to
  worker processes, a backfill or a retry loop that multiplies `tasks_per_min`
  is a real client-side change. **brief** requirement 1 gives the plugin a shared
  cost ceiling / per-key plan ("a cost ceiling per task") and requirement 7 asks
  for a receipt showing cost; a multiplied workload on one shared API key is
  exactly the condition that consumes them. The economics behind a shared plan
  come from **brief** "A switch is not free" and **LiteLLM Auto Router** (gateway
  routing with session affinity sees the request, not the run behind it).
* **Diagnosis path (what the engine emits)**: the runners dashboard reads
  "sent 200, ok 160 … 66 of 66" against a healthy "sent 120, ok 96 … 32 of 32",
  and the spend dashboard reads "spend today 77" against "42". The routing
  dashboard stays "tier 3 / below floor 0 / provider 429s 0" and provider status
  stays "api v1 / 0 rate-limited 429 / 0 server errors". A retry storm, a
  throttle, a router fallback and a provider version change are each ruled out by
  those unchanged strings. No price-sheet observation and no "cached share 0%"
  symptom are used. Strings committed in `OBSERVATIONS.md`.
* **Decoy / near miss**: `retry_storm` (`software/task-runner@1.0.0`, failure mode
  `retry-storm`, declared by the component) is the near miss — a plausible "429s
  amplified" story cleared by the 0-429 line. **Auto routers** notes that some
  commercial routers prefer changing effort because a model switch rebuilds the
  cache; **HarnessTax 2026** is the reason the same model can cost several times
  more in one harness than another.

## Aliases opened on 5 December 2026 (from guides/brief.md)

The grader reads the world, then the mechanism against its source; it does not
open evidence blobs, so a citation inside an evidence item is invisible. These
are the real URLs from the brief's References, kept in this required path (and,
after admission, mirrored into `world.yaml`'s `context` next to each planted
hook — that edit moves the world hash, so it is deliberately deferred until the
three scenarios are admitted on `9e47d501…`).

| Alias | Source | URL |
| :--- | :--- | :--- |
| **Pi extensions** | Pi, Extension API (`pi.setModel`, `model_select`, `before_provider_request`) | `https://docs.pi.dev/latest/extensions` |
| **Prompt caching prices A** | Anthropic, Prompt caching (read/write prices, lifetimes) | `https://platform.claude.com/en/docs/build-with-claude/prompt-caching` |
| **Prompt caching prices B** | OpenAI, Prompt caching (API documentation) | `https://developers.openai.com/api/docs/guides/prompt-caching.md` |
| **Auto routers** | OpenRouter, Auto and Auto Code routers (prefers changing effort because a switch rebuilds the cache) | `https://openrouter.ai/blog/announcements/auto-and-auto-code-routers/` |
| **HarnessTax 2026** | Arena, HarnessTax study (same model up to 5× more in one harness than another) | `https://arena.ai/blog/coding-agents-harness-tax` |
| **LiteLLM Auto Router** | LiteLLM, Auto Router feature history (gateway routing, session affinity) | `https://docs.litellm.ai/docs/auto_router/feature_history.md` |
| **Brier 1950** | Brier, Verification of forecasts expressed in terms of probability (1950) | `https://doi.org/10.1175/1520-0493(1950)078<0001:VOFEIT>2.0.CO;2` |

Applied to the planted hooks:

* `policy_field_renamed` (s1, inside the plugin) → **brief** requirement 1
  (policy as a readable one-file spec) and requirement 7 (`/route`), plus
  **Pi extensions** (`set_plugin_field`).
* `usage_fields_renamed` (s2, provider) → **brief** requirement 3 (log the
  cached/uncached tokens the provider actually reported), **Prompt caching
  prices A** and **Prompt caching prices B** (cached input is a fraction of the
  input price), and **Pi extensions** (usage shapes at the adapter boundary).
* `traffic_spike` (s3, runners) → **brief** requirement 1 (a shared cost ceiling
  / per-key plan) and requirement 7 (the receipt), **LiteLLM Auto Router** (a
  gateway sees the request, not the run behind it), **Auto routers**.

**Jev injection report 2026**, **TwinRouterBench 2026**, **Scrouting 2026** —
cited in the brief's "questions to think through"; they motivate the floor and
the assumption "start from the assumption that routing adds nothing", but no
scenario here rests on them. **Brier 1950** is the score `PREDICTIONS.md` is
graded with.

## The world artifact itself carries the realism

`interim/world/world.yaml` is not an empty shell: it has **13 components**. Each
of the four composed components spells out its real configuration in `props`
(tiers, prices, cache share, the policy field, the budget), and `context` carries
the owners (`ai-platform` / `vendor` / `finops`), the on-call rotas, the policy
document and its `schema_version`, the price sheet, cache behaviour and lifetimes,
the four dashboards, the traces a responder opens and the world's simplifications.
Nine passive builtin units beside them are the **CI, cost dashboard and traces**
the brief asks for and the **observability component** the project checklist
requires (`dashboard`, `stats_board`, `audit_log`, `message_log`, `chat`,
`scheduled_job`, `object_store`, `table`, `queue`); they emit nothing into a
scenario's observation blobs, so the evidence contract is unchanged.
`WORLD.md` is the prose view of the same world. `interim/IMPLICATIONS.md` maps
each mechanism to a guardrail, test and trace in the Final plugin.

## Where the world departs from the real systems

The four routed components collapse Copperline's gateway and the several
providers in the pool into one provider box, one shared API key and a 5-minute
observation window; the nine observability/CI units are passive and emit no
scenario observations. Real providers differ in cache lifetime and in how they
format tools and reasoning (**Prompt caching prices A/B**, **Pi extensions**); a
real policy file has a latency target, step-up/step-down signals and a kill switch
(**brief** requirement 1). Pi is not running in the simulated loop — the boxes are
published `software/` components and the faults are their published hooks, so
`OBSERVATIONS.md` is evidence about this world, not about Pi. The plugin's two
decision engines, the second routing level and the held-out evaluation are the
Saturday final, not this interim. Those simplifications are deliberate: the
interim is about the places a routing decision can go wrong and the evidence a
responder would open.
