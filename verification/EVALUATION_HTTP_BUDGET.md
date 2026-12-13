# Evaluation HTTP budgets and offline run preparation

11 December 2026. Pi 1.8.0; Harbor 0.28.0. No new live provider calls,
Harbor jobs, image builds or real credential staging were performed.

## Enforced evaluation boundary

All three `HeldoutPi` conditions now execute `eval/guarded-pi.mjs`.
It verifies the installed Pi package/version, calls Pi's own `setupCli()`,
installs the HTTP gate, then calls Pi's own `main()` with the original CLI
arguments. These are Pi 1.8.0's shipped source modules; the ordinary `pi`
executable uses its bundled CLI. The deliberate insertion point is necessary:
Pi initializes undici/fetch during startup. Installing earlier can be displaced;
throwing from an extension event does not reliably abort dispatch.

Startup failure exits; it cannot fall back to an unguarded Pi command. Fetch is
then non-writable for this process. Pi's later HTTP settings preserve this
explicit replacement. Model, effort, prompt, tools and admitted request/response
bytes stay unchanged. Redirects are rejected. This is a model-fetch boundary,
not a firewall over tool shells, other HTTP libraries or hostile extension code.
The normal plugin/Compose path still has its disclosed physical-selection gap.

`eval/transport-policy.json` version 1.0.0 supplies the $0.50 estimated ceiling,
200 admitted HTTP requests, text-only prices/capacities, 4 MiB request limit and
256 KiB usage-event parsing limit. These are evaluation controls, shared by A,
B and Best. A permits Google only; B permits GLM only; Best permits both and
hosted Clef. A keeps native default effort (medium in this pinned runtime);
B uses unmanaged off. No transport code changes their effort or token limit.
The allowed capacities/rates are validated against the pinned profile.

A full catalog-capacity allowance is reserved atomically before **each** HTTP
attempt, including retries, direct compaction calls and errors. The persistent
`TASK_ID:transport` ledger shares the task's local budget directory across Pi
processes. Google reserves $0.360448; GLM reserves approximately $0.060358656;
Clef reserves $0.000933888. This is a second upper-bound gate over the same
work; never sum it with the router's coding/decision ledger.

Only complete successful wire responses with explicit valid usage settle.
Google output includes reported thoughts; zero/missing token fields are not
invented. Errors, aborted/truncated streams, missing/invalid usage and cached
usage with unknown access-plan prices retain allowances. Requests beyond model
capacity and non-text inputs without established prices are denied. HTTP 429
sets a persistent quota pause before a retry can reach the transport. The gate
does not claim billed-cost enforcement, verified free-tier availability or cache
prices. Guarded Best now exposes its quota pause to the router. The two-ledger
recovery path has passed Node tests. The real Pi restart check also passed.

`http-events.jsonl` contains sanitized request IDs, model labels, timestamps,
usage, estimates and denial codes, never headers, URLs, prompts or credentials.
`transport-receipt.json` publishes the shared counts and estimates. Publication
runs under the ledger lock so a delayed writer cannot overwrite a newer shared
snapshot. This optional `SharedBudget.snapshot` publisher receives copied state;
its failure releases the lock and cannot mutate ledger state.
The saved-run collector preserves both files, checks receipt trial/condition
identity, and keeps transport accounting separate from user outcomes and bills.
It also archives just the selected transport ledger, derives its terminal totals
and flags a receipt that does not reconcile. A crash after reservation but
before receipt publication cannot silently hide that retained allowance.

## Evidence and limits

`evaluation-transport-check.py` executes real Pi source CLI, native serializers,
SDKs and read tools in five independent containers with `--network none` and
dummy credentials. An injected test transport forwards admitted requests to a
real loopback HTTP server; its independent counts are:

| Scenario | Requests reaching server |
|---|---:|
| B retry: synthetic 503 then success | 2 |
| A initial synthetic 503 | 1 |
| A new process, same retained budget | 0 |
| B tool continuation, strict fixture cap | 3 |
| B new process, same request counter | 0 |

The fixture uses a smaller cap of three to exercise the boundary cheaply. The
evaluation policy's value is 200; this is not a claim of a 200-call Pi run.
The actual A request serialized MEDIUM and 65,536 output capacity; B sent no
effort control. Failed Google retained $0.360448. Complete GLM requests settled
explicit usage and did not reset the request count. Per-scenario receipts,
server observations, sanitized audit and summary are saved as
`evaluation-transport-*.json{,l}`. Unit tests also cover concurrent admissions,
quota persistence, unpriced cache usage, request immutability and cancellation.
Best and B also pass guarded-launcher bootstrap checks without inference.
At the initial check, live acceptance, guarded child/compaction integration and full Harbor task
execution remain unverified. The direct plugin's older shared-budget scenarios
remain separate evidence under `shared-budget-offline-check.json`.

The SDK normally cancels its reader after the SSE terminal marker. The first
guard implementation raced that cancellation with an in-flight pull, producing
contradictory audit events and an accounting exception. It now settles a known
complete protocol response once, retains a real abort/truncation, and prevents a
cancelled pull from settling later. See FAILURES.md F9 and the regression test.

## Prepared evaluation plans

`eval/run_evaluation.py prepare` copies runtime/configuration inputs, records
hashes, preserves the supplied task list, and creates distinct A/B/Best Harbor
configurations. Source worktree tuning is not modified: engine overrides affect
only the copied plan. The adapter loads from that snapshot because execution's
working directory/PYTHONPATH select it. Task paths and overlays are absolute;
original task resources, prompts and verifiers are unchanged. Plans use one
sample, one concurrent trial, zero Harbor retries and no max-turn override.
`verify` detects changed snapshots, job configurations, task lists or downloaded
task bytes. Hashing task bytes does not expose reference solutions to an engine.

The development `ASPP__pelita-875` plan was prepared and all three configs
validated with Harbor 0.28.0's actual schema without running Harbor. Evidence:
`evaluation-plan-check.json`. These are provisional inputs, not an engine
selection or completed tuning freeze. Execution still stops before any
subprocess under the user's explicit pause. A completed development comparison
and engine-selection record are also required before held-out execution; that
selection/freeze mechanism and metric derivation are now tested offline; actual
development comparison, paid-price inputs and final publication remain unfinished.

```sh
python3 eval/run_evaluation.py prepare \
  --task-list eval/DEVELOPMENT_TASKS.md --task-root .cache/harbor-dev \
  --output .cache/evaluation/development-rules-02 \
  --purpose development --engine rules
python3 eval/run_evaluation.py verify .cache/evaluation/development-rules-02
```

That output directory already exists locally. Repeats require a new path.
No files were added to held-out `runs/` or `traces/`, and RESULTS.md remains
empty. The held-out list is unchanged. External credential volumes are not yet
staged; portability/image-building and actual evaluation remain pending.

A provisional held-out plan also passed schema validation: three configurations
cover all five unchanged IDs, for 15 planned trials and zero started trials.
See heldout-plan-check.json. This is preparation, not held-out evaluation or
evidence for choosing an engine.


Timing/usage audit extension: `http_end` records one wire-end/failure duration
per admission. `http_usage` also preserves valid usage whose cache price is
unknown, with an explicit cacheReported flag. Missing cache counters stay
unknown in final metrics. Saved Pi sessions provide coding-call durations and
exclude denied attempts through actual-admission correlation. See
EVALUATION_METRICS.md; no live measurements or winner were added.

## Controlled recovery in guarded Best

A 429 records the provider's Retry-After hint in the HTTP ledger. Either
ledger's pause blocks routed dispatch and appears in `/route` status.
After checking availability, an engineer can use `/route resume quota-available`
in a guarded Best session. This performs no provider probe. The normal router
checks credentials, allowed models, shared floor and remaining allowance.
The transport also checks its pause ID, retry deadline, remaining HTTP slots
and capacity estimate for the coding model plus Clef when selected.

The router holds its ledger lock while asking the HTTP gate to resume. A
transport refusal keeps both pauses. The files are written separately, so a
crash between writes can leave the router paused. Reopen the same guarded
session and check status before continuing. Prior reservations, settled
estimates, request counts and sensitive floors remain in force. Pinned A and
B have no router command. Harbor jobs have no automatic restart or resume.

All 21 tests in `testcases/evaluation-transport.case.mjs` pass, including a fresh
Node process reading and resuming the same two on-disk ledgers. The separate
`python3 verification/evaluation-quota-check.py` regression exercises Pi RPC
and the command through the guarded launcher. That regression and updated
strict Pi typecheck passed. The saved evaluation-quota-check.json shows one
429, no admission on restart or resume, then one settled request. The earlier Pi lifecycle results
cover the router without the evaluation HTTP gate.

## December 12 follow-up

Both live read-tool checks succeeded. See guarded-live-switch/ and
guarded-live-clef/ for provider usage, gate admissions and receipts.
The separate offline parent/child checks passed all four scenarios with
the same HTTP ledger across processes. Guarded compaction recorded four
admissions, retained one allowance for unpriced cache usage and rebuilt a
cold context containing the summary. Reproduce these checks with
`python3 verification/subtask-offline-check.py --guarded` and
`python3 verification/compaction-offline-check.py --guarded`.
