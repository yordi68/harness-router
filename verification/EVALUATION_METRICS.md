# Saved-run metrics and development engine selection

11 December 2026. This is offline implementation evidence. Live provider calls,
Harbor and image builds remain paused. No real engine comparison or selection
record has been created, and RESULTS.md has not been populated.

## Derivation and provenance

`eval/metrics.py` reads a collected run's raw Harbor result, transport audit,
terminal transport ledger, Pi sessions and routing exports. Every consumed raw
file must match its collected SHA-256. Missing records remain unknown; duplicate
HTTP identities, conflicting session entries and un-hashed export additions fail
validation. It recalculates figures from those sources rather than trusting the
summary numbers in run.json or a previously generated metrics file.

Purpose is bound in Harbor agent options before execution. Collection refuses a
conflicting purpose; the runner prohibits using official held-out IDs for
development tuning. A runtime manifest hashes the executed adapter/router inputs.
Its comparable fingerprint permits only the selected engine name to differ:
Clef settings, policy, models, guard code and the remaining runtime must match.
Source hashes retain the original selected-engine file too.

The collector preserves each child's written specification, result and session
files, but excludes other child files such as auth stores. Copied session entries
are deduplicated by entry ID and checked for conflicts. Latest routing snapshots
are selected per session; a trace must agree with its corresponding raw Pi
routing decisions. The original user-reported outcome is never relabelled.
Task passes come from a valid binary Harbor verifier reward, not an agent claim.

## Definitions

- Passed/total includes every task in the required matrix; unknown verifier
  outcomes are displayed separately. There is exactly one A, B and Best per ID.
  Missing, extra, duplicated or mixed-purpose runs are rejected. Held-out report
  IDs/order must match HELDOUT.md. A development report cannot include those IDs.
- Cost per passed task divides the cost of **all** tasks in a condition by its
  number of passes, including the costs of failed tasks. With zero passes it is
  undefined. Complete catalog estimates require every HTTP admission to settle
  and reconcile with the terminal ledger. Retained allowances are displayed as
  allowances; they are not substituted for spending. Known settled subtotals
  remain available when the full estimate is unknown.
- Catalog costs use captured usage and the saved transport-policy prices.
  Google output includes reported thoughts. Hosted Clef calls count toward
  cost and token totals. Unreported-cache input is priced at base input for this
  **estimate**; this does not establish actual uncached input or amounts paid.
  Reported cache usage with unknown prices retains its allowance.
- Paid cost per pass and its cached-input/uncached-input/output split currently
  remain unknown. Attributable billing or verified free-tier settlement inputs
  are not yet available or integrated. Published estimates are not relabelled as
  paid costs, and free-only intent does not prove that a bill was zero.
- Coding cache hit rate is reported cached-read input divided by total coding
  input, excluding hosted decision calls. Every coding request must have valid
  usage and an explicit cache counter; an omitted counter is unknown, not zero.
  A zero denominator is undefined. Observed subtotals remain separately labelled.
- Median coding LLM-call latency pools Pi's assistant.durationMs values across
  all tasks. A call must correlate uniquely by physical model and time interval
  to at least one admitted HTTP request. One message can contain SDK retries;
  blocked attempts without HTTP are excluded. Copied messages count once.
  Missing or ambiguous correlations make the full median unknown. Pi durations
  describe the coding invocation; they are not a separate measurement of router
  preparation or hosted decision latency.
- Median HTTP-attempt latency is also reported. It pools admission-to-wire-end
  durations, including hosted decision calls, retries, errors and cancellation.
  Retry backoff outside an individual attempt is excluded. Unknown attempts are
  counted. It is not a replacement for the coding-call figure.
- Task wall time is Harbor trial start to finish, including setup and verifier.
  Agent wall time is retained separately. Every task's value is displayed in
  list order; a mean does not hide slow tasks. Naive/missing timestamps stay
  unknown rather than assuming a timezone.
- Physical model switches and routing effort changes are separate committed,
  unblocked decision counts. A failed provider response does not erase a
  committed choice. Baselines have no routing changes. These counts do not
  claim successful physical switches or describe Pi's internal summarizer effort.

The table explicitly lists cases where Best failed while A passed, and cases
where Best was unknown while A passed. Historical Pi-normalized cache zeroes
cannot establish a measured cache-miss rate. The older smoke archive is parsed
in historical-smoke-metrics.json and correctly remains ineligible for selection:
it used another pool/runtime and lacks the required modern provenance/audit.

## Engine selection and freezing

`eval/select_engine.py` requires native, purpose-bound **development** A/B
baselines and both rules and Clef Best runs on every supplied development ID.
Scripted provider evidence, incomplete trace coverage, mismatched task checksums,
changed runtimes and reused/duplicated trials are rejected. At least one routed
engine must independently solve a task before the pipeline is considered proven.

The declared rule chooses the highest verifier pass count first, then the lowest
complete catalog-estimated total task cost (rounded to nine USD decimals), then
lowest total task wall time. An exact tie keeps default rules. Missing cost or
wall-time evidence cannot break a quality/cost tie. A unique quality winner can
be selected with its missing cost estimate disclosed. This is a development
choice, not a claim of general or held-out effectiveness.

The selection record preserves scores, rationale, source hashes and a content
ID. Verification re-derives the choice from the saved raw evidence. Held-out
plan preparation can attach that unchanged record; runtime changes after the
comparison are rejected. The frozen runtime is verified again before execution.
Editing the live worktree does not change an already snapshotted plan. The
explicit execution pause is checked before spawning any process and remains on.
Held-out aggregation verifies the development freeze and requires its selection
ID in executed runtime and transport evidence. Whole-plan collection and portable
publication are implemented and tested offline; actual runs remain paused. See
[EVALUATION_PUBLICATION.md](EVALUATION_PUBLICATION.md).

```sh
# One saved run; output must be a new file.
python3 eval/metrics.py verification/collected-smoke-03 --output /tmp/historical-metrics.json

# After actual development runs have been collected:
python3 eval/select_engine.py \
  --baseline DEV_A --baseline DEV_B \
  --candidate rules=DEV_RULES --candidate clef-flash=DEV_CLEF \
  --output development-selection.json
python3 eval/select_engine.py --verify development-selection.json

# Freeze future held-out inputs from that development record; starts no jobs.
python3 eval/run_evaluation.py prepare \
  --task-list HELDOUT.md --task-root .cache/harbor-heldout \
  --purpose heldout --selection development-selection.json \
  --output .cache/evaluation/heldout-frozen-01
```

A complete matrix can later be rendered with `--purpose`, `--task-list`,
`--output` and `--output-md` on metrics.py. Development fixtures and partial
matrices must not populate RESULTS.md. Existing output files are never replaced.

## Verification

194 Node unit tests, the separate HTTP-guard test and 75 Python tests pass;
strict Pi 1.8.0 typechecking and guarded Best/B bootstrap checks pass.
Nine metric tests cover weighted latency, all-task cost denominators, cache
omission, unknown cached prices, source tampering, duplicate/missing matrices,
zero passes and copied/ambiguous sessions. Nine selection tests cover both
engines/baselines, quality before cost, uncertain ties, zero solves and freeze
verification against the actual runtime. The provenance test isolates selection
from tuning changes. Plan/collector tests cover bound purposes and child records.
All synthetic selection records live only in temporary test directories.

The five real-Pi loopback scenarios now save raw Pi sessions and correlate all
six admitted HTTP attempts to coding-message durations, with no unmatched
attempts. Error bodies are timed; omitted cache counters are explicitly false
in cacheReported. Restarted processes' denied messages do not become LLM calls.
The fixture remains network-disabled and synthetic, not a development benchmark.
Evidence: evaluation-transport-check.json, evaluation-transport-audit.jsonl,
evaluation-transport-sessions/ and metrics-selection-offline-check.json.

## Development selection amendment before held-out execution

The first real development comparison exposed an unhandled case. Both
routed engines solved ASPP__pelita-875, and both had incomplete HTTP usage
evidence. The original selector refused this tie. Version 2 preserves the
existing local Rules default when both totals are unavailable and quality
ties. A single missing price still prevents a cost comparison. This amendment
was made after seeing development results and before any held-out A/B/Best
trial. It does not change the evaluated router, pricing or any task outcome.

Clef was faster on that development task (73.461 s versus 102.208 s).
Rules requires no hosted decision request. The choice preserves the default
without claiming that Rules was faster or cheaper. Both had $0.360448 in
unresolved allowances. See F11 in FAILURES.md for the underlying evidence.
