# Routing policy

This document describes the machine rules in `config/policy.json` and the
profile overrides. The frozen Google/OpenAI comparison used policy **0.14.0**
and a **$1.00** estimated ceiling; the current Google/OpenAI profile is
**0.15.0** and the OpenAI-only profile is **0.16.0**. The base policy in
`config/policy.json` is the shared floor; profile files override the ceiling
and candidate list. A rule-by-rule code map is in
[`verification/POLICY_CODE_MAP.md`](verification/POLICY_CODE_MAP.md).

## Allowed work and models

The coding allowlist contains Cloudflare GLM-4.7-Flash and Google Gemini 3.1
and 3.5 Flash-Lite. The configured pool starts with GLM and can escalate to
Gemini 3.1 Flash-Lite. Listing 3.5 does not put it in that pool. Model strength
and the higher-tier label are provisional; no held-out comparison has ranked
them. Clef-flash is the only permitted hosted decision model.

Access must remain free-tier-only. A published price is used for estimates;
it is not proof of a charge, remaining quota or account eligibility. There
is no paid fallback. These checks do not replace the provider's account plan.

GLM's only permitted effort is Pi `off`: the provider receives no effort
control. This does not mean GLM's own reasoning is disabled. Google controls
are narrowed to the configured, Pi-supported minimal/low/medium/high levels.
Unknown or unsupported effort cannot pass a floor.

## One estimated budget per task

The ceiling is $0.50 in published/catalog estimates for the base policy.
The Google/OpenAI and OpenAI-only profiles override it to $1.00; the frozen
Google/OpenAI comparison used the $1.00 profile. Every routed attempt,
including staying, early escalation, required escalation and direct work,
needs an allowance. ROUTER_TASK_ID and persistent ROUTER_BUDGET_DIR are
required. All sessions and child tasks on the same task use both unchanged.
A new session does not create another $0.50. Physical-model selection outside
the virtual router is still a known bypass; see the limits below.

The persistent ledger reserves atomically before dispatch. It uses full
advertised input and output capacity, not a guessed prefix length. For known
cache prices, input capacity uses the largest of the base, cache-read and
cache-write rates. This includes a known cache-write premium. Unknown cache
prices are not invented; the base catalog allowance remains a limited
estimate. It is not an actual-billing guarantee. Default compaction can make
two summary requests per attempt, so it reserves two such allowances first.
Pi-level automatic retries re-enter the route callback and are bounded by the
retry rule below; provider/SDK-internal retries are a separate setting.

Successful correlated usage settles a reservation at known input/read/write/
output rates. If there are no cached tokens, base input/output rates suffice.
If cached tokens have unknown or contradictory prices, the allowance stays
retained. Errors, aborts, missing/invalid usage and unmatched calls also retain
allowances. A zero usage report on an error does not establish zero cost.
Pi-normalized zeros can hide omitted provider fields; estimates are not bills.

The ledger includes all session branches and participating sessions. Replays
cannot reduce prior settled spending. Unknown legacy accounting, malformed
storage, changed limits, a missing initialized ledger, or a busy/stale lock
blocks new reservations. Locks are not broken automatically. Imported past
overspend is retained and blocks new work. Deleting storage or changing task
identity is not a legitimate way to regain budget.

## Sensitive work

A tool path under payments/ or auth/ raises the task's observed floor to the
higher tier and at least medium effort. The marker stays across branches of
that session. A child inherits the parent's floor; sensitive files named in
a child spec also raise both child and parent floors. If no allowed,
credential-ready model can meet a floor within budget, pause.

The detector reads path arguments and declared child files, not all shell
text, indirect accesses or arbitrary task text. It cannot change the model
that already generated a tool call. The observed floor is stored in the
shared task ledger as well as the session, so a new session on the same task
inherits it. It still cannot see every indirect access.

## Step up

Three new failed recognized tests or three new failed tools require a step
up. These are independent signals; either can trigger the rule. Successful
reads are neutral for general failures. A successful non-read tool clears
that general failure window. A recognized test pass clears its test window.
The command observer recognizes literal test runners listed in config/signals.json,
including arguments such as `pytest tests/` or `python3 -m unittest discover tests`.
Shell pipelines, command chains, substitutions and test-listing flags do not
establish a passing test. The worktree freshness requirement still applies.

Policy raises effort one supported step on the current model first. At that
model's maximum effort, it requires a stronger configured tier. It never
silently substitutes a lower tier or weaker effort when that is unavailable.

Early step-up advice is allowed before three failures, but it still passes
the switch-cost rule below. After an actual effort increase or model
escalation, early step-up locks until three new failures. Engine suggestions
cannot reuse old failures for repeated increases. Direct calls do not consult
hosted Clef or consume the ordinary failure windows.

## Step down

A decrease needs three consecutive successful turns, a fresh passing
recognized test, and no outstanding test/tool failures. The decrease is at
most one supported effort level. Sensitive floors apply last. Physical-model
downgrades are not allowed. Edits/writes invalidate test freshness.

Failure counters and test freshness are saved in session entries and restored
across reload, restart and tree navigation. A bounded work-tree content digest
invalidates an old test pass when files change. Shell/external changes and
revision-matched per-suite freshness are still limited. A restored state that
cannot be validated blocks dispatch instead of assuming a clean run.

## When not to switch

Optional model switches require known next-call stay/switch forecasts. If a
cache price, support state or needed lifetime is unknown, keep the current
model. If switching costs more than staying, or fails the configured minimum
saving, keep the current model. The current ratio limit is 1.0 and minimum
saving is $0. Both candidate and current model must still pass ordinary
capability, credentials, allowlist and budget checks.

Forecasts include the current estimated prefix, local cache eligibility,
time since the last request, the provider's configured lifetime, read/write
rates including any write premium, and an output forecast. Output uses the
last successful normalized output count, or 1,024 initial tokens, limited by
the target model's output capacity. It is a forecast, not a length guarantee.

Sensitive floors and three observed failures can require a more expensive
switch even when optional economics fail or remain unknown. That exception
is logged and must still fit a full-capacity budget allowance. Price is not
allowed to weaken mandatory quality floors. When mandatory escalation cannot
fit, pause; do not stay below the required floor.

A matching transcript within a known lifetime is eligible, not a promised
provider hit. Model changes, changed prefixes, unverified effort-change cache
behavior, compaction, reload, direct contexts and tree/manual selection reset
or invalidate local evidence. Google Free Tier cache support is documented as
unavailable; GLM cache prices/lifetime remain unknown for our access. The
production router therefore rejects optional GLM-to-Google switches now.

## Latency target

Aim for 30,000 ms per ordinary routed agent call, measured from routing start
to the correlated assistant message end. Record whether each call meets it.
The receipt reports met, missed and unknown counts. This is an observed,
record-only target, not a hard deadline, HTTP-only timing or SLA. A miss does
not cause a cheaper model, weaken a floor or spend past the budget. Aggregate
compaction timing is not counted as one measured provider-call latency.

## Written-spec child tasks

Children perform read-only analysis or return proposed patches as text. A
spec contains an objective, acceptance criteria, files and known facts, at
most 8,192 bytes. It cannot choose models or override policy. Only listed
work-tree files can be read; credential/config stores and outside paths are
excluded. The child gets the spec, a fixed instruction and its own allowed
reads, not the parent's conversation, reasoning or project context files.

A child has at most three routed attempts, 2,048 output tokens per call and
90 seconds. It shares the parent's task budget, engine and observed sensitive
floor. No shell, writes, MCP, skill/template discovery or nested delegation
is enabled. Automatic agent retry and compaction are disabled. Cancellation
and timeout stop and reap the process. Unresolved allowances remain retained.
Completion is labelled unverified until acceptance criteria are checked.

## Provider attempts and retries

A logical routed decision may make at most three provider attempts
(`retries.maxProviderAttemptsPerDecision`). Pi retries a failed request through
the virtual-model callback with reason `retry`; each retry is a new attempt and
reserves a fresh capacity allowance before dispatch. A fourth attempt is
blocked before the engine, budget or provider call and is recorded as a
`provider_attempt_limit` request-boundary event. Direct compaction attempts are
bounded by the same count.

The counter resets on a fresh non-retry request, a session start/reload, a new
compaction attempt, or a successful correlated response. Saved attempt counts
are not reused across reload. Provider/SDK-internal retry settings remain
separate and are not a universal HTTP cap. Automatic coding retry with no
router decision is therefore still a disclosed limit.

## Engineer control and records

`/route` explains the latest route, signals, budget, cache and latency.
`/route engine rules` and `/route engine clef-flash` swap advisers.
`/route on` enables virtual routing. `/route off` pins the last chosen physical
model while preserving the observed floor; it also prevents child delegation.
The physical selection currently bypasses routed accounting. Selecting a
physical model while the shared task is paused or over its estimate records a
warning entry, but does not block the request. It is not a safe way to continue
when the shared task budget is exhausted.

`/route receipt`, `/route outcome passed|failed|aborted|unknown` and
`/route export [directory]` provide snapshots, user-reported outcomes and
joined JSONL. A settled run also exports a new private bundle to persistent
storage. Child specs and bounded answers are explicitly included; full parent
conversations, raw file/tool transcripts and credential stores are not copied.
The pinned-A comparison reprices the same successful tokens; it is an estimate,
not an A run, savings proof or task-success evidence.

## Remaining enforcement limits

Physical-model selection still bypasses routed budget enforcement. Provider/
SDK-internal retries and arbitrary direct requests are not a universal HTTP
cap. A coding quota pause can now checkpoint state, survives restart and is
cleared only by the explicit `/route resume quota-available` command after
floor, credential and budget checks. There is no automatic quota reset probe,
paid fallback or weaker floor. Clef errors already pause that adviser with no
automatic fallback. Do not infer a quota reset time from a network error.

## Google/OpenAI profile

Policy 0.15.0 starts on Gemini 3.1 Flash-Lite at minimal effort and uses
GPT-5.4 mini for higher-tier work. The Google/OpenAI profile retains the $1
estimated task ceiling, the OpenAI output cap and the sensitive-work floor.
Rules and failure-evidence are local options.

The policy can advance the current model one effort level after two failed
tests, or one failed test and a separate failed edit, write, build or reproducer,
in the last eight completed tool calls. Routine search misses do not count as
corroboration. A fresh passing test clears this evidence. A confirmed step-up
consumes the early allowance for the task and clears the window. The existing
three-failure threshold, model-switch rules and quota pause still apply.

## Evaluation safeguards

Harbor applies a second gate to A, B and Best under eval/transport-policy.json
version 1.0.0 for Cloudflare/Google and version 1.2.0 for Google/OpenAI.
The limits are 200 model HTTP requests and $0.50 or $1.00 in estimated
commitments respectively. Version 1.2.0 reserves full input capacity and
the enforced output cap. A valid cached count can settle at the published
text rate. When usage cannot be reconciled, the reservation stays. HTTP 429
pauses the task. Pinned baselines have no router resume command. The two
ledgers track overlapping work and should never be added together.

The native and amd64 Pi builds passed on this host. See SUBMISSION_STATUS.md
for the completed trials and KNOWN_GAPS.md for portability limits.
