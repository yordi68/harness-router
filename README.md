# Routed Harness

Pi 1.8.0 routes ordinary work to Gemini and escalates to GPT-5.4 mini in
the Google/OpenAI profile. The frozen $1 comparison used policy 0.14.0 and returned 3/5 for
pinned GPT, 1/5 for pinned Gemini and 1/5 for Rules. See [results](RESULTS.md),
[limits](KNOWN_GAPS.md), [failure analysis](FAILURES.md) and
[interview examples](verification/INTERVIEW.md). Later Best reruns are listed
separately in RESULTS.md and do not change the graded result. The same file has
the per-task catalog/cache breakdown, decision economics, context-integrity
evidence and the Brier score; [the evidence map](verification/FINAL_REVIEW.md)
points to each final-review fix, with a [policy-to-code map](verification/POLICY_CODE_MAP.md)
and [documentation findings](verification/DOC_FINDINGS.md). Verify both published
matrices and the interim forecasts with `python3 scripts/verify_submission.py`.

## Offline submission check

Run `sh scripts/check_submission.sh` from the repository root. It checks the
model pool, sensitive floor, shared budget, test recognition and escalation,
then verifies the saved results. It requires Node 22 and Python 3.12 or newer.
No provider keys, Docker or Harbor are needed.

For the full development suite, run
`node --experimental-strip-types --test test/consolidated.test.mjs`.
The Node suite reports 11 consolidated cases; the Python eval suite adds 9,
for 20 top-level tests. Each consolidated case still runs every original
assertion and reports the failing case by name.
The [evaluation setup](eval/README.md) describes the separate Python checks.

## Install and evaluate

Build the plugin runtime from the repository root with
`docker compose build pi`. Launch it with `docker compose run --rm pi`
and use `/route on`. Compose loads this checkout as a read-only extension.
Both host-native and linux/amd64 builds reported Pi 1.8.0 on December 12.

The final comparison uses Harbor 0.28.0 and our `HeldoutPi` adapter,
which extends Harbor's bundled Pi adapter with staged runtime, model
selection, transport limits and evidence capture. Follow the
[staging instructions](eval/README.md) for the pinned runtime and task downloads.

To recreate the submitted plan offline, run these commands from a checkout
of commit `d2889e0`. That revision matches the submitted development
selection. The newer 0.15.0 profile needs a new development freeze before
held-out execution. Choose a fresh output path for each plan.

```sh
python3 eval/run_evaluation.py prepare \
  --task-list HELDOUT.md \
  --task-root .cache/harbor-heldout \
  --purpose heldout \
  --model-pool google-openai \
  --selection verification/google-openai-dollar-selection.json \
  --output .cache/evaluation/google-openai-heldout-new
python3 eval/run_evaluation.py verify .cache/evaluation/google-openai-heldout-new
```

To run one configuration live on the entire list, stage credentials from
the ignored `.env` file, then choose `A`, `B` or `Best`.

```sh
python3 eval/stage_credentials.py --model-pool google-openai
ROUTER_ALLOW_OPENAI_API=1 python3 eval/run_evaluation.py run \
  .cache/evaluation/google-openai-heldout-new --configuration Best
```

For development, use the [development plan commands](eval/README.md).
Verify the published results offline with `python3 scripts/verify_submission.py`.

## Google and OpenAI profile

This profile starts on Gemini 3.1 Flash-Lite and escalates to GPT-5.4 mini
using the local Rules engine by default. `/route engine failure-evidence`
selects a second local engine. GPT-5.4 mini uses the funded OpenAI API key and
caps each reply at 16,384 tokens. Its ordinary input and output catalog
rates are both 3× Gemini's. Policy 0.15.0 uses a $1.00 estimated ceiling per task.
The independent HTTP guard also applies when launched through Harbor.

With `GEMINI_API_KEY` and `OPENAI_API_KEY` in the ignored `.env` file, start
interactive Pi using:

```sh
ROUTER_ALLOW_OPENAI_API=1 docker compose -f compose.yaml -f compose.google-openai.yaml run --rm pi
```

Use `/route on` to enable routing. The profile has its own default budget
identity and session directory. Use a fresh task identity when starting a new task
under 0.15.0. Earlier ledgers retain their original limits and usage.
Pi's Gemini-to-GPT tool continuation passed both an
[offline fixture](verification/google-openai-offline.json) and a
[live two-request check](verification/google-openai-live/README.md).

## OpenAI-only development profile

The `openai-mini` profile starts on GPT-4o mini with effort off. Under Rules,
three new test failures or three new tool failures trigger a switch to GPT-5.4
mini at low effort. Sensitive paths require GPT-5.4 mini at medium or higher.
The shared task ceiling is $1 estimated. Harbor development and Best-only
follow-up plans for this profile enable the workspace completion check. A
text-only ending before any tool call gets one reminder. A second such ending
triggers a switch to GPT-5.4 mini under the same task budget.

With `OPENAI_API_KEY` in the ignored `.env` file, launch the profile and use
`/route on`. Set a fresh `ROUTER_TASK_ID` for each task.

```sh
ROUTER_ALLOW_OPENAI_API=1 docker compose -f compose.yaml -f compose.openai-mini.yaml run --rm pi
```

Set `ROUTER_REQUIRE_WORKSPACE_ACTION=1` when launching an interactive session
dedicated to a task that requires editing the workspace.

## Original Cloudflare and Google profile

The sections below describe the original configuration and earlier verification.

The extension registers routed-harness/auto, a Pi virtual model. When it is
selected, Pi invokes our engine and policy before each request. Ordinary work
starts on Cloudflare GLM-4.7-Flash. Required model escalation selects Google
Gemini 3.1 Flash-Lite; sensitive paths require Google at medium or above.
These economy/higher labels are provisional until task evaluation. Missing
credentials, unsupported effort, exhausted pool or an unaffordable target
pause dispatch instead of violating a floor or silently using another model.

- /route on: select the virtual model, retaining the latest routed effort
  when available; a new task uses the configured starting effort.
- /route: show signals, engine advice, policy result, and latest committed choice.
- /route off: pin the latest routed physical model and effort, respecting
  the sensitive-work minimum. Routed budget accounting is bypassed; a paused
  or over-estimate shared task records a warning only.
- /route receipt: show the current session/task receipt.
- /route outcome passed|failed|aborted|unknown: record your reported outcome.
- /route export [directory]: save a new JSONL/receipt bundle locally.

Loading the extension alone does not enable routing. Selecting a physical
model bypasses the virtual callback. These commands do not call a provider.

## Follow one request

1. Pi supplies the selected effort and saved routing state.
2. The extension snapshots the observed counters.
3. The selected engine provides advice. Hosted decision cost is budgeted first.
4. Policy permits early engine escalation, independently forces escalation
   at three failures, checks recovery evidence before a decrease, and applies
   the persistent sensitive-work floors.
5. The dispatch gate checks the physical-model allowlist and USD 0.50 estimated
   task budget. It reserves a conservative full-capacity call allowance.
6. model-selection.ts resolves a concrete model and supported effort, checks
   the target floors and budget, and records both cost allowances before a switch.
7. The callback returns the physical model and effort to Pi. Pi serializes
   the request and manages context.

The callback selects the physical model and effort. A narrow payload adapter
adds Google’s imported-history marker to unsigned GLM tool calls when routing
to Gemini 3. It preserves prompts, stored history, tool arguments/results, and
native Google signatures. See verification/GOOGLE_TOOL_CONTINUATION.md.
Virtual selection and physical dispatch differ: auto:off can dispatch
Gemini at medium. Assistant messages record physical model and effort.

## Agreed signals

The configured threshold is three new failures from either signal. The
engine recommends and policy independently requires escalation, trying a
higher supported effort before a stronger model:

- General tool errors: successful reads are neutral; another successful tool
  resets the count.
- Recognized test-command errors: only a passing recognized test command
  clears the full test failure streak.

Test commands are listed in config/signals.json and match exactly after
trimming whitespace. Errors can be environment failures, not assertions.
The signals overlap: a failing test command contributes to both.

Commands are captured at tool start and joined to outcomes by tool-call ID.
Pi's tool-end event does not contain command arguments.

The step-down threshold is configured in policy: three consecutive completed
turns without tool errors while recognized tests have a fresh pass. An edit
or write makes that pass stale and requires a fresh pass. An unsuccessful
turn resets the successful-turn count. Policy independently rejects early or
stale-test decreases, limits an eligible request to one lower supported effort
on the same model, and applies sensitive floors last. Engine advice and the
policy result remain separate in decision records. See POLICY.md.

Engine advice can now request an earlier increase within policy's model and
budget and discretionary switch-cost limits. The default rules engine still uses the failure threshold;
the hosted Clef engine supplies semantic early advice. Mandatory escalation cannot waive
the limits: an unaffordable next call pauses. Allowances use full catalog
context/output capacities and are reconciled from successful response usage.
They are estimates, not bills or cache-aware switching prices. See POLICY.md
for unresolved calls, legacy sessions and /route off coverage limits.

A committed effort increase starts fresh escalation windows for both failure
signals. The full failure streaks remain for explanation. Any changed effort
starts a fresh successful-turn count. A committed choice can still be
rejected by the provider; response evidence is recorded separately.

After a tool path touches payments or auth, the session/task requires the
higher model tier and at least medium effort. The marker is stored in Pi's
session entries. See POLICY.md for coverage and persistence limits.

## Configuration

- config/request-routing.json: starting model, candidate pool, provisional
  tiers, entry efforts and permitted effort controls.
- config/policy.json: sensitive floors and intended quota behavior.
- config/signals.json: recognized test commands.
- config/models.json: candidate metadata and published prices.

Gemini's higher-tier label is provisional until tuning. GLM starts ordinary
work with unmanaged effort: Pi calls that setting off, but the router sends
no provider effort field. This does not claim that GLM's own reasoning is
disabled. Graded Cloudflare effort controls remain unverified, so the router
permits only off there. At three failures, there is no verified effort
increase on GLM and policy can require a switch to Google. Google's entry
effort is low for ordinary escalation and at least medium for sensitive work.
On Google, effort increases still happen before another model change. No
stronger model beyond Google is configured, so exhaustion at high pauses.

Physical model choice persists in Pi's branch state; cooldown decreases effort
on that model without automatically returning to GLM. /route off pins the
latest routed model. Turning routing back on retains its effort. On startup,
status and pinning restore the committed choice from the active branch.

Published USD per million text tokens, checked 11 December 2026:

| Candidate | Input | Output |
| --- | ---: | ---: |
| Cloudflare GLM-4.7-Flash | 0.0605 | 0.40 |
| Google Gemini 3.1 Flash-Lite | 0.25 | 1.50 |

The price ratios are about 4.13 for input and 3.75 for output. These are
published rates, not amounts paid on a free tier. Price does not establish
model strength. Active account quotas and bills have not been inspected.

Google documents minimal, low, medium, and high effort. Cloudflare's graded
effort controls are not verified; this router sends no effort parameter. Google lists context caching as unavailable
for this model's free tier. Pi's paid cache rate does not establish free-tier
cache support. Null cache metadata means unknown or unavailable, not free
writes or confirmed reuse.

The quota rule is to pause when no free model meeting the floors
is available, without paid fallback. A quota/rate error or HTTP 429 saves a
durable checkpoint and blocks dispatch across restart. `/route resume
quota-available` clears the pause only after an explicit availability
assertion plus floor, credential and budget checks. There is no automatic
reset probe, paid fallback or weaker floor. Live acceptance of this workflow
remains unverified.

## Decision engines and Cloudflare setup

Two engines share one interface and the same policy/dispatch gate:

- `rules`: local failure/cooldown advice, no model requests. Confidence is
  null because rule advice has not been calibrated as a probability.
- `clef-flash`: Cloudflare's hosted typed decision model. It evaluates a
  bounded excerpt of the initial/latest user task text, current model/effort
  and observed counters. It receives no system prompt, file contents, tool
  arguments, tool results or images. Its probabilities are advice, not proof.

Default selection is rules in config/decision-engine.json. In Pi:

```text
/route engine clef-flash
/route on
```

Engine selection and /route status make no provider calls. The next ordinary
routed request may consult Clef. Select /route engine rules to use local
rules again. No policy edit is required to swap engines. The coding pool
comes from config/request-routing.json; Clef judges, it does not write code.
The common policy/selector resolves a required stronger model. If no stronger
permitted candidate is available, dispatch pauses.

For the user-selected credential setup, keep a local .env in the project root:

```dotenv
CLOUDFLARE_ACCOUNT_ID=your_account_id
CLOUDFLARE_API_TOKEN=your_workers_ai_token
```

.env is ignored by Git; .env.example contains placeholders only. Compose
passes these two variables into Pi's container; the plugin does not run on
the host or parse .env itself. Do not print docker compose config with real
credentials, because the expanded configuration contains their values.
The user confirmed Workers Free. Keep that plan for quota exhaustion to stop
requests instead of charging overages. Plan status was not verified by an API.
The optional earlier Docker-volume setup helper still exists, but the engine
currently reads the environment variables, not its volume file.

Clef's initial escalation gate is probability >= 0.80, a configurable,
unvalidated tuning value. Its separate confidence statistic is preserved.
Policy increases effort one supported step first. After any effort increase,
including manual increases, early escalation stays locked until three new
failures force the next increase; this lock persists across session reloads.
When deterministic failure/window rules decide the outcome, the selected Clef
engine records a skipped consultation and makes no hosted request. Cooldown
still uses the existing local success rule. Direct calls never consult Clef.

The decision-model allowlist and shared task budget apply before a hosted
request. The full 24,576-token input allowance is reserved at USD 0.038 per
million tokens, alongside the coding call's allowance. Valid reported usage
settles the decision allowance. Errors/invalid results retain it. HTTP,
quota/rate, parse and timeout failures pause the selected engine; no automatic
request retry or silent engine fallback occurs. A pause persists on reload.
Explicit engine selection clears it; resolve availability/access first.

At this verification checkpoint, 180 unit checks, one HTTP-guard check and strict Pi 1.8.0
type checking pass. Latest evidence: verification/CACHE_SWITCH_POLICY.md.
The following reporting scenarios also have historical scripted evidence.
Eight normal Pi scenarios and one decision-engine rejection scenario passed
with Docker networking disabled. See verification/REPORTING.md for current
trace/receipt evidence and verification/CACHE_TRACKING.md for cache details.
Both rules scenarios and both scripted-Clef scenarios passed inside real Pi
with Docker networking disabled. A separate one-call Clef-only live check
validated authentication/schema and returned escalation probability 0.9629,
confidence 0.8572, and low-to-medium advice on synthetic concurrency work.
It used 337 input tokens; estimated published-rate cost was USD 0.000012806,
not a bill. No coding-model request or Harbor run was made by that check.
See verification/clef-live-check.json. This is not routing-quality evidence.

The explicit live check makes one Cloudflare request whenever run:

```sh
docker compose -f compose.yaml -f verification/clef-live.compose.yaml run \
  --pull never --rm --no-deps -T pi
```

It uses the existing local Pi runtime image without rebuilding/reinstalling
Pi. This does not establish that the clean Compose Dockerfile build works.

## Run and checks

The Dockerfile pins Node 22.23.5 and Pi
@earendil-works/pi-coding-agent@1.8.0:

~~~sh
docker compose run --build --rm pi
~~~

The original build stalled. The December 12 clean build succeeded and reported Pi 1.8.0.
That command has not completed successfully here. Checks use the existing
local image trp2-routed-harness-dev:0.1.0, whose executable and package manifest
reported Pi 1.8.0, with this rebuild's source mounted read-only. Compose
mounts only source/configuration and does not configure credentials.

Unit checks without Pi or network:

~~~sh
node --experimental-strip-types --test test/consolidated.test.mjs
~~~

Real Pi and real tools, with a scripted provider and no network/credentials:

~~~sh
python3 verification/offline-boundary-check.py
~~~

This requires Docker and the existing local runtime image. The fake provider
requests tools; Pi executes them. Three test runs fail, the fourth passes,
and reads complete the cooldown. The effort received by the provider is:

- Ordinary work: low, low, low, medium, medium, medium, low.
- Sensitive work: low, low, low, medium, medium, medium, medium.

See verification/REQUEST_BOUNDARY.md and the two offline-boundary JSONL logs.
The extension and verification extensions also passed strict TypeScript
checking against the actual Pi 1.8.0 types in an offline container.

The earlier single live check verified explicit low-to-medium selection.
Gemini replied OK, reporting 30 input and 88 output
tokens. Pi estimated USD 0.0001395 at catalog rates; this is not a bill.
See verification/LIVE_CHECK.md. The live-check.py script makes a live call
whenever run and is excluded from ordinary offline tests. pi-load.log is
an earlier load-only check, before routing was connected.

A later single live call verified automatic initial staying at low effort:
the router ran, the serialized request used LOW, and the physical response
recorded low. Exact-response compliance failed. See
verification/AUTOMATIC_LIVE_CHECK.md and FAILURES.md. Live failure-driven
escalation and cooldown are not yet verified.


## Physical-model switching verification

The production starting model is now GLM, as selected by the user. The four
original one-model checks use an explicit verification-only Google override;
the production configuration is unchanged by running them. Four additional
network-disabled Pi checks exercise the actual two-model pool:

```sh
python3 verification/offline-boundary-check.py --switching-fixture
python3 verification/offline-boundary-check.py --switching-fixture --clef-fixture
```

Rules ordinary: GLM for three failed tests, then Google. Rules sensitive:
one GLM read touches auth/, then the next call uses Google at medium. The
scripted Clef cases verify early model escalation and subsequent effort
windows. All eight saved cases also verify /route off followed by /route on
and a further request preserving the physical model/effort. See verification/MODEL_SWITCHING.md.

A separate network-disabled check uses Pi's actual compatible serializer
with synthetic fetch responses, verifying a GLM tool round trip, usage and
abort behavior. This is not real Cloudflare inference. Separate live development checks verified Cloudflare coding,
GLM-to-Google continuation and Clef with coding. Google credentials must also be available inside Pi's
container for escalation; a Cloudflare token alone does not provide them.
Credential readiness does not establish remaining free quota.

Budget reservations use full context/output capacity and the largest known
input/read/write rate. Next-call cache forecasts now gate optional switches;
unknown economics or a costlier next call keep the current model. Sensitive
floors and repeated failures can require a costlier model only if its full
allowance fits. Google Free Tier caching is documented unavailable; GLM cache
metadata remains unknown. See verification/CACHE_SWITCH_POLICY.md.

The real-Pi offline compaction check confirms that Pi builds the summary,
uses it in the next request and resets cache evidence. It reserves both
possible summary requests and settles aggregate reported usage. Provider-wire
token calibration remains limited: saved live samples undercounted by 15.6%.
The 30-second latency target is recorded, not a hard deadline or SLA. Pi owns
ordinary context conversion; the narrow imported GLM tool marker remains the
only compatibility payload change outside bounded child output controls.


## Lifecycle, quota and retry boundaries

Reload, restart and tree navigation restore failure counters, test freshness,
the shared sensitive floor and a quota checkpoint. A bounded work-tree digest
invalidates a test pass when files change. These are real-Pi checks with a
scripted provider and no network:

```sh
python3 verification/lifecycle-offline-check.py
python3 verification/abort-boundary-check.py
python3 verification/retry-boundary-check.py
```

The lifecycle probe covers reload/restart/tree freshness, a quota checkpoint
across restart, and a shared floor that denies an unaffordable resume. The
abort probe reproduces Harbor's turn-limit shape and confirms the post-abort
callback creates no extra decision or request. The retry probe returns a
retryable 529 from every scripted attempt; policy 0.12.0 permits three provider
attempts, so the fourth is blocked before engine/budget/provider work. These
are offline boundary checks, not live-provider acceptance or a rerun of the
saved Harbor trace. See verification/lifecycle-offline-check.json,
verification/abort-boundary-check.json and verification/retry-boundary-check.json.

Physical-model selection still bypasses routed accounting. Selecting a physical
model while the shared task is paused or over its estimate records a warning
entry, but it is not blocked. Provider/SDK-internal retries are separate
settings and are not a universal HTTP cap.



The plugin shows a receipt when an agent run settles. It remains a session
snapshot: a completed response does not establish that the coding task passed.
Session accounting includes all branches; a separate sharedBudget snapshot
includes participating sessions and children for the explicit task identity.

```text
/route receipt
/route outcome failed
/route export
```

Outcome commands record your assessment as user-reported, not a verifier
result. New agent work reopens the outcome as unknown without resetting spend.
The receipt separates settled coding/decision-model estimates from retained
allowances. It includes model/effort mix, normalized cache-hit rate, timing,
and a same-observed-token pinned-model estimate. Missing or ambiguous evidence
stays unknown. All amounts are catalog estimates, not bills or proven savings.

Each export creates a new private directory containing decisions.jsonl,
events.jsonl and receipt.json. The joined decision trace includes engine
input/output, policy results, choice/estimates, correlated response usage,
accounting and the latest reported outcome. Events preserve configuration
snapshots, budget entries, cache resets, floors and engine selection/pause.
The export contains bounded user task excerpts already given to the engine;
it does not copy full transcripts, tool results, file contents or credentials.

The default root is /tmp/routed-harness-artifacts inside Pi's container.
Use /route export /your/writable/directory to choose another root. Copy the
bundle out before a disposable container is removed, or provide a dedicated
writable artifact mount when launching Pi. The verification scripts copy their
synthetic bundles into verification/reporting-fixtures for inspection.

See verification/REPORTING.md for schema, accounting limits and reproduction.

## Remaining work and sources

Request decisions and normal response usage persist in Pi session entries
and now have on-demand JSONL exports and receipts with reported outcomes.
Cache-economic no-switch rules, a recorded latency target, real-Pi compaction,
written-spec child routing, lifecycle recovery, quota checkpoint/resume and
bounded Pi-level retries are implemented and tested offline. Cloudflare cache
metadata, broad provider calibration, physical-model accounting,
provider/SDK-internal retries outside the guarded launcher and cross-host portability remain open.
Live development evaluation resumed on December 12.
Harbor 0.28.0 is installed locally. The development oracle completed with
valid reward 1 and no trial exception (10 verifier tests passed); see
eval/README.md. This verifies the reference fix in our setup, not Pi or the router.
The first Harbor router smoke attempt loaded the extension and selected low
effort, but Google returned 503 UNAVAILABLE before any successful response.
See FAILURES.md F3 and verification/harbor-smoke/smoke-summary-01.json.
A second attempt used Gemini 2.5 Flash-Lite as an economy-tier smoke override;
it returned 404 because the provider restricts new-user access. See F4 and
verification/harbor-smoke/smoke-summary-02.json.
A third attempt with Gemini 3.5 Flash-Lite produced three successful routed
low-effort responses, followed by an additional aborted attempt when the
turn limit took effect. The task remained unsolved (reward 0). Successful
Harbor routing is verified. An offline reproduction now fences the post-abort
callback before any extra decision or dispatch, but the saved Harbor trace was
not rerun; a strict Harbor decision cap remains unverified there.
See F5 and verification/harbor-smoke/smoke-summary-03.json.
KNOWN_GAPS.md lists the current limits.

The routing code was newly written for this rebuild. No router code was
copied from the earlier project or the Jev example. The Clef client was
written against Cloudflare's public API schemas.

- [Pi virtual models](https://github.com/earendil-works/pi/blob/v1.8.0/packages/coding-agent/docs/virtual-models.md)
- [Pi extension API](https://github.com/earendil-works/pi/blob/v1.8.0/packages/coding-agent/docs/extensions.md)
- [Cloudflare model rates](https://developers.cloudflare.com/workers-ai/models/glm-4.7-flash/)
- [Cloudflare free allocation](https://developers.cloudflare.com/workers-ai/platform/pricing/)
- [Google prices and caching](https://ai.google.dev/gemini-api/docs/pricing)
- [Google thinking levels](https://ai.google.dev/gemini-api/docs/thinking)
- [Google quotas](https://ai.google.dev/gemini-api/docs/rate-limits)

- [Clef-flash model/API schema](https://developers.cloudflare.com/workers-ai/models/clef-flash/)
- [Decision probabilities and confidence](https://developers.cloudflare.com/workers-ai/concepts/decision-models/)

## Live tool continuation checks

On December 12 both [Rules](verification/guarded-live-switch/summary.json)
and [Clef](verification/guarded-live-clef/summary.json) completed a real GLM
read-tool call followed by a Gemini 3.1 Flash-Lite continuation at medium
effort. Both returned the exact public note. Rules used two HTTP requests
and Clef used four including two hosted decisions. Catalog estimates were
$0.0002485955 and $0.0002644715 respectively. Google omitted its cache counter.
These development checks establish compatibility on one short task. They
provide no benchmark quality or billing comparison. The earlier signature
failure and retained allowances remain recorded in verification/POOL_LIVE_CHECK.md.

## Shared budgets and verified offline HTTP cap

Routed dispatch now requires `ROUTER_TASK_ID` and a persistent writable
`ROUTER_BUDGET_DIR`. Compose supplies task `workspace` and mounts
`.cache/router-budgets` at `/budget-store`; sessions for the same task must
retain both identity and storage. Direct launches need the same configuration.
Coding and Clef calls reserve atomically against the shared $0.50 estimate.
Receipts add task-wide `sharedBudget` figures beside session accounting.

[Shared-budget and HTTP-cap verification](verification/SHARED_BUDGET_HTTP_CAP.md)
covers independent sessions, failed-call retention and real Pi hitting a
loopback HTTP server exactly three times. A fourth attempt and a fresh process
are blocked before HTTP dispatch. These are offline checks, not live-provider
evidence. Earlier live allowances remain over budget. Subsequent Harbor jobs used separate task ledgers. The HTTP guard is explicit pool-check instrumentation.

## Written-spec child routing

The `route_subtask` tool delegates bounded read-only analysis or a proposed
patch to a fresh Pi process. It receives an objective, acceptance criteria,
explicit files and known facts, not the parent conversation. The child shares
the task budget and sensitive-work floor and saves its own trace/result.
Current policy limits it to three routed requests, 2,048 output tokens per call
and 90 seconds. Routing off disables delegation. See
[the contract and offline evidence](verification/SUBTASK_ROUTING.md).

Agent settlement also exports private evidence automatically to the persistent
budget store. Child completion is explicitly unverified; neither child replies
nor user-reported outcomes establish benchmark success.

Policy 0.12.0 and [DESIGN.md](DESIGN.md) document current switch economics,
latency observations, compaction accounting, lifecycle recovery and bounded
provider attempts. Physical-model accounting, provider/SDK-internal retries
and cross-host portability remain open. See
[SUBMISSION_STATUS.md](SUBMISSION_STATUS.md).


Offline evaluation preparation is available through `eval/run_evaluation.py`.
It snapshots inputs and generates A/B/Best Harbor configurations without starting
jobs. The evaluation adapter now applies an HTTP budget gate to all conditions.
See [evaluation setup](eval/README.md) and
[boundary evidence](verification/EVALUATION_HTTP_BUDGET.md). The four-way development comparison is archived.
[The frozen selection](development-selection.json) retained Rules. Provider
billing evidence is unavailable. All 15 held-out trials are archived. See
[metric definitions](verification/EVALUATION_METRICS.md).
