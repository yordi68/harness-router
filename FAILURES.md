# Observed failures and limits

F1–F11 cover development. F12–F14 cover the frozen held-out runs. The original
interim forecasts and supporting artifacts have now been recovered unchanged
from local pre-deadline commit 02244640a930bfbc8a31c93861984d617e36c517.
See verification/PREDICTION_RECOVERY.md for byte/Git proof and strict event
reconciliation. The evaluation window closed after all 15 trials. Related mechanisms do not automatically satisfy a forecast's event.

## F1: test commands were not recognized in real Pi — fixed

The first real-Pi routing integration check escalated on general tool errors
but could not recognize test runs or begin cooldown. The earlier simulated
event included command arguments on tool completion. Actual Pi 1.8.0 does
not provide those arguments there. The type check also detected the invalid
field. We now capture commands on tool start and join outcomes by tool-call
ID. The mocks were corrected. Both real-Pi offline scenarios and the strict
type check then passed. See `verification/REQUEST_BOUNDARY.md` and the
offline-boundary logs for the fixed behavior. The initial failed run's raw
output was not preserved as a separate artifact.

## F2: automatic live smoke reply was not exactly OK — unresolved

The model completed the one automatic live request, but its text-only reply
did not match the exact-output instruction. The routing evidence shows the
expected model and low effort were dispatched. There is no evidence that
the router caused the reply mismatch. The actual reply text was not saved,
so the failure cannot be characterized beyond the recorded boolean.
No retry was made. See `verification/live-automatic.jsonl` and
`verification/AUTOMATIC_LIVE_CHECK.md`. This is a response-compliance failure,
not evidence of benchmark coding failure or proof that low effort is worse.


## F3: first Harbor router smoke call returned provider 503 — unresolved

On 11 December 2026, the first live Harbor smoke run completed with verifier
reward 0 and no Harbor trial exception. Pi 1.8.0 installed successfully; its
session contains the smoke startup entry selecting routed-harness/auto,
one unblocked routing decision selecting Google Gemini 3.1 Flash-Lite at
low effort, and a corresponding assistant/response record ending in error.
Google returned HTTP 503, UNAVAILABLE, explaining that the model was
experiencing high demand. Pi recorded zero token usage for the error; this
is not verified billing evidence. No successful inference or task-solving
behavior was observed. No automatic retry occurred.

This is a provider-availability failure, not a quota-exhaustion observation
or evidence of router quality. Harbor's normal CLI exit and absence of a
trial exception did not establish integration success; the response error
must be checked separately. See verification/harbor-smoke/smoke-summary-01.json
and its referenced saved Pi session. The three-turn smoke budget was not
exercised beyond the first failed request. A later deliberate repeat must
use a new job name and retain this evidence.


## F4: lower-model Harbor smoke call denied by model access restriction

At the user's request, development smoke job pi-router-smoke-pelita-875-02
used Gemini 2.5 Flash-Lite at low effort, labelled economy provisionally.
Pi 1.8.0 loaded the router and recorded one unblocked decision, but inference
returned HTTP 404 NOT_FOUND: the model is no longer available to new users.
The same credential's earlier GET model-metadata request returned 200;
listing/reading metadata did not establish generation eligibility. Google's
model documentation limits 2.5 access to prior users. No successful model
response, quota exhaustion, or task-solving behavior was observed. No retry
occurred. Harbor recorded reward 0 and no trial exception despite the Pi
response error. See verification/harbor-smoke/smoke-summary-02.json, the
referenced session, and lower-model-precheck.json. The per-run routing
snapshot is preserved under that trial's agent/router-inputs directory.

The repository's main routing configuration remains unchanged; this manual
smoke override does not implement automatic physical-model switching. The
economy label does not bypass sensitive-work floors. The Google-only staging
credential volume was removed after completion; the original was preserved.


## F5: Harbor three-turn stop left an additional aborted routing attempt

The user-authorized Gemini 3.5 Flash-Lite smoke run, job
pi-router-smoke-pelita-875-03, produced three successful low-effort responses
through routed-harness/auto in Pi 1.8.0. Each requested one bash tool call.
The next saved assistant record is aborted with zero reported usage. There
are four routing decisions and four response records, ending toolUse,
toolUse, toolUse, aborted. The print log contains four turn_start/turn_end
pairs and agent_settled with aborted true. Exactly three responses completed
successfully, but the strict at-most-three routing-decision check fails.

Harbor 0.28.0's bundled max-turns extension invokes ctx.abort() at turn_end.
Pi's extension context forwards that to an abort handler/session abort;
this is not an admission check inside our virtual-model route callback.
The precise scheduling responsible for the extra attempt has not been
isolated. Zero reported tokens for the aborted record do not prove that
no HTTP request reached the provider. A stricter request cap remains work.

A real-Pi offline reproduction now aborts at turn_end and confirms that Pi
enters the virtual-model callback once more. The callback checks
`ctx.signal.aborted` first, records a `request-boundary` event and throws
before the engine, budget or provider work. The probe records three provider
requests and three decisions. The original Harbor trace was not rerun, so this
is an offline fix for the observed boundary shape, not a clean Harbor result.
See verification/abort-boundary-check.json.

The trial finished with no Harbor exception and reward 0. The target test
still failed and nine regression checks passed. The three tool commands
explored repository state/location; no fix was produced. This verifies
successful routing in Harbor, not task-solving quality, live escalation,
physical-model switching, cost savings or a clean three-decision limit.
See verification/harbor-smoke/smoke-summary-03.json and its referenced raw
session. The inspector preserves integrationPassed=false for the strict
smoke check and separately reports successfulRoutingVerified=true. No retry
was made. The temporary credential volume was removed after completion.

## F6: GLM-to-Google tool history failed with a signature error

Two live public-fixture checks generated and executed a valid GLM read call.
The sensitive floor selected Google at medium, but no successful continuation
followed. The second observer classified the error as signature_error; raw
provider errors were not retained. See verification/POOL_LIVE_CHECK.md and
its two preserved pool-live-* evidence directories.

Offline inspection found that Pi 1.8.0 strips foreign signatures and emits
unsigned imported function calls. The new narrow adapter marks imported GLM
calls for Gemini 3 while preserving native Google signatures and the stored
history. A real-Pi offline negative control reproduces a synthetic rejection;
the fixed sequence completes. This is an offline repair, not a successful
live rerun or proof of the original server's exact error/status. See
verification/GOOGLE_TOOL_CONTINUATION.md. The recovered usage-field forecast does not cover a tool-history signature
error. No original probability or event definition was changed to match it.

## F7: preloaded HTTP guard was replaced, and separate budgets overshot the shared allowance

Pi's startup replaced fetch, so the first two live pool checks bypassed the
preloaded guard. Zero audit attempts was missing coverage, not zero requests.
A second diagnostic session was launched before reconciling the first failed
Google allowance. Their retained allowances total $0.720896; the combined
ledger estimate is $0.720991893, above the intended $0.50 ceiling. These are
conservative allowances, not verified charges. The second launch was an error.

Both event ledgers were imported unchanged into the persistent pool-live-check
task. They remain over limit and block more routed work. The live driver now
stops before Docker starts. A persistent locked budget is mandatory for new
routed calls; the explicit HTTP guard installs after startup and persists its
three-request count. Real Pi against an offline loopback server now proves
three admitted HTTP requests, a denied fourth and zero admitted requests in
a fresh process. See verification/SHARED_BUDGET_HTTP_CAP.md. Subsequent checks used separate task identities. The recovered s3 forecast is mechanically related, but its strict event
requires actual shared per-key/daily-plan consumption and dashboard-first
discovery. Retained task estimates do not establish either condition; it is not
counted as a confirmed s3 occurrence. See verification/PREDICTION_RECOVERY.md.

## Offline sub-task fixture setup failure

The first child-regression preload also failed to survive Pi's fetch setup.
The network-disabled fixture attempted Cloudflare DNS and failed with EAI_AGAIN;
no external provider could be reached. The test instrumentation was corrected
to preserve synthetic fetch in both processes. All four actual parent/child Pi
scenarios now pass. This was a fixture failure, not evidence of live availability
or a successful child run. See verification/SUBTASK_ROUTING.md.

## Offline compaction fixture assumption and accounting boundary

The first real-Pi compaction fixture assumed summary HTTP passed through the
ordinary before_provider_request hook and chose its canned reply from that
notification. It did not: Pi had routed the direct model, but summary traffic
lacked that ordinary hook. The test returned a normal canned reply instead of
its expected summary marker. No external provider was reachable; it was a
fixture classification error, not a successful original assertion.

The fixture now independently observes session_before_compact. Inspection also
showed that one direct model choice can cover both a history summary and a
turn-prefix summary. Policy 0.10.0 reserves two full-capacity allowances per
attempt and settles the default compaction's reported aggregate usage. The
successful fixture verifies Pi's own summarizer, event, rebuilt context and
cold cache state. Aggregate timing is excluded from per-call latency. General
SDK/outer retry coverage is still a disclosed gap. See
verification/CACHE_SWITCH_POLICY.md and compaction-fixture/ under verification.

## F8: first retry cap reset on every Pi retry

The first bounded-retry implementation reset its consecutive-attempt counter in
the `agent_start` event. Pi emits that event for each automatic retry, so the
counter never passed one and the scripted 529 probe sent four provider requests
and wrote four decisions with no boundary event. This was a real logic error in
the new enforcement path, found by the offline fixture.

The fix removes the `agent_start` reset. The counter now resets only on a fresh
user/continuation request or a successful correlated response. The same
real-Pi, network-disabled probe then produced three provider requests, three
decisions and one `provider_attempt_limit` boundary event; the fourth attempt
was never dispatched. This is offline scripted evidence, not a live-provider or
Harbor run. See verification/retry-boundary-check.json.

## F9: evaluation stream cancellation raced accounting

During offline development of the baseline HTTP gate, the real SDK cancelled its
reader after the SSE terminal marker. The first wrapper logged cancellation,
then an in-flight pull settled usage and tried to close the cancelled stream,
producing an accounting/stream exception and contradictory audit events. This
was a new guard bug, not a provider failure or a held-out outcome. No external
provider was reachable. Initial intermediate logs were superseded by the fixed
fixture run; the regression and current audit are preserved.

The fix distinguishes complete protocol termination from user abort/truncation,
settles at most once, and prevents a cancelled pull from settling afterwards.
Receipts are also published under the shared ledger lock so an older writer
cannot replace a newer snapshot. Ten transport tests and the five real-Pi
loopback scenarios pass; see verification/EVALUATION_HTTP_BUDGET.md and
verification/evaluation-transport-check.json. The recovered forecasts do not cover this cancellation race.


## Original forecast reconciliation (closed December 12)

The standalone score, miss-by-miss explanation and arithmetic are in
[`verification/PREDICTION_SCORE.md`](verification/PREDICTION_SCORE.md).

| Original scenario | Related records | Strict occurrence status |
|---|---|---|
| s1-policy-field-renamed | Policy validation and floor regressions; no F1–F9 match | No available record establishes silent derive.floor=0 plus below-tier-3 review/plan dispatch without an assertion. **False.** |
| s2-usage-fields-renamed | F6/F9 concern other adapter/accounting defects | Signature/cancellation errors and omitted counters are not a v1/v2 cached-token rename discovered through a cost dashboard. **False.** |
| s3-traffic-spike | F5/F7/F8 share request/load-boundary mechanisms | F7 is an estimated task-allowance overrun, not verified shared per-key/daily spend discovered through a dashboard. Synthetic retry probes cannot establish that event. **False.** |

F1 (tool event arguments), F2 (reply compliance), F3 (provider 503), F4 (model
access) and the offline fixture setup/compaction assumptions have no qualifying
original forecast. F5/F6/F7/F8/F9 retain their descriptions and evidence above;
mechanical similarity is not retrofitted into a successful prediction.
The three original probabilities were 0.60, 0.25 and 0.15. All three strict
events were absent from the reviewed runs. The mean squared error is
(0.36 + 0.0625 + 0.0225) / 3 = **0.148333** rounded. The largest miss was
expecting a silent policy change. The rebuild validates its policy at load
and uses two model tiers, unlike the original scenario. These labels concern
observable events only. See verification/prediction-outcomes.json and
verification/prediction-score.json for evidence hashes and arithmetic.

## F10 — Development installation failed before inference

The December 12 GLM development setup failed while downloading NVM from
raw.githubusercontent.com. Harbor returned process exit zero and reported
NetworkConnectionError. No provider or verifier outcome was available.
The collector kept the setup failure in
`verification/evaluations/development-78be3a550d6b/B/`. The next plan mounted
Node 22.23.5 and Pi 1.8.0 from a read-only Docker volume for every condition.
The original setup attempt stays outside the comparison. No forecast matches.

## F11 — Development Google response accounting remained incomplete

In ASPP__pelita-875 both routed candidates passed the independent verifier.
Each had a Google HTTP 200 with a missing_or_invalid_usage audit entry.
Pi recorded 9,390 input and 467 output tokens for the Rules tool call and
7,624 input and 586 output for the final Clef-routed call. The raw stream
was not saved, so the precise field or event that failed validation is
unknown. Each transport ledger retained $0.360448. The Rules next request
was denied by the budget gate. A verifier pass does not establish that the
agent finished normally. See the Best runs in
`verification/evaluations/development-6157c9970e20/` and
`verification/evaluations/development-4721040bd37d/`.

Pinned Google had a separate 503 after three HTTP 200 responses. The next
attempt was blocked by the same budget rule. The verifier passed nine tests
and failed one, yielding reward zero. See development-6157c9970e20/A.
Neither symptom establishes the predicted cached-token rename or daily
spend exhaustion. No cost total was inferred from a retained allowance.

The F6 signature repair also passed two live December 12 read-tool checks.
See verification/guarded-live-switch/ and verification/guarded-live-clef/.

## F12 — Google stopped at the estimate gate on every A task

There were 17 HTTP 200 responses. Each trial retained one $0.360448
reservation. Another reservation would exceed the $0.50 task limit. Hermes
and FuseSoC logged missing_or_invalid_usage. The other three recorded
cache_prices_unknown after positive cache counters of 12,226 on pyinfra,
2,020 on Copier and 4,054 on YTMusicAPI. The counters challenge an assumption
that a free-plan request always has zero cached input. They do not establish
billing tier, paid rates or retention. The gate detected this directly, so
the s2 field-rename and dashboard predicate fails.

## F13 — Cloudflare rate or quota stops on all B and Best tasks

On Hermes, B had 49 HTTP 200s and Best had 51 before a 429 each. On the
other four tasks in each configuration the first request returned 429.
B's three subsequent denied attempts per task did not reach the provider.
Best stayed on GLM throughout. An exhausted shared daily balance cannot be
inferred from a 429. The signal arrived at the request boundary, so s3 does
not match. The jobs overlapped and may have competed for quota. No paid
fallback or replacement trial was used.

For F12 and F13 inspect each runs/<condition>/<id>/raw tree's
http-events.jsonl, including http_status, http_usage and http_denied.

## F14 — Every held-out verifier returned zero

Across A, B and Best the YTMusicAPI test suite failed during collection
because PlaylistSortOrder could not be imported. The other four tasks had
failing tests. See each raw verifier/test-stdout.txt and result.json.
A reward of zero stands even when the agent stopped early. These failures
give little evidence about relative coding quality. None matches s1–s3.

## F15 — Revised Gemini trials still stopped at provider or reservation limits

At the $1 ceiling, Best received four HTTP 429 responses and no budget
denials. Pinned Gemini received two 429s, one 503 and three budget denials.
Six B responses had unusable terminal usage and retained allowances. The
transport's historical cache_prices_unknown label can also cover a
response with a cached count whose terminal usage fails validation.
Valid cached counts were priced and settled. See verification/google-openai-dollar-audit.json
and the raw HTTP events. Quota responses were detected at dispatch. There
is no evidence of the dashboard-first shared daily spend event in s3.

## F16 — The revised Rules run lost two tasks that GPT-5.4 mini passed

Rules failed three Pyinfra verifier tests and one Copier verifier test.
Pinned GPT passed both suites. Rules made 94 decisions and stayed at
Gemini minimal effort. Both models and Rules again failed YTMusicAPI during
test collection with the PlaylistSortOrder import error. Pinned GPT
settled all its requests with zero budget denials, including on the failed
Hermes and YTMusicAPI trials. See RESULTS.md and runs/.

## Rerun and interim predictions

The $0.50 Google/OpenAI matrix stopped during B and is archived separately.
The new policy used a published cached-input catalog rate and the enforced
wire output cap for reservations. Both engines were compared on the existing
development task before freezing and rerunning all five shared IDs under
each condition. The original list had already been exercised, so this is
a disclosed revised comparison on the same task set. No task-specific
adjustment or replacement trial entered the revised matrix.

The revised evidence does not satisfy any original forecast. Policy floors
continued to use validated configuration. Usage discrepancies were visible
at the adapter, and quota errors were visible at dispatch. There is no
dashboard-first finding or verified shared daily cost depletion. The Brier
score stays 0.148333 rounded.
