> Historical report for policy 0.8.0. Current switch policy, pricing, latency
> and compaction behavior are documented in [CACHE_SWITCH_POLICY.md](CACHE_SWITCH_POLICY.md).
> Named development fixtures are regenerated for current policy; old counts
> below are historical and do not certify the current fixture files.

# Portable traces and receipts

Checked 11 December 2026, Pi 1.8.0, policy 0.8.0. 142 unit tests, strict type
checking and nine network-disabled Pi scenarios passed. No live provider calls,
Harbor jobs or image builds were made. Summary: reporting-checks.json.

## Commands and files

```text
/route receipt
/route outcome passed
/route outcome failed
/route outcome aborted
/route outcome unknown
/route export
/route export /tmp/review-artifacts
```

The receipt appears automatically when an agent run settles; /route receipt
shows another snapshot. Outcome is unknown until explicitly reported. Outcome
commands record user-reported status, not an independently verified result.
A new agent run, including work on a manually pinned physical model, reopens
reported outcomes without clearing the task ledger. A routing callback also
reopens an outcome defensively before an ordinary request attempt.

Exports create a new directory per call. Files have mode 0600 in a private
bundle directory; previous exports and unrelated files remain untouched.
The default root is /tmp/routed-harness-artifacts in Pi's container. Copy a
bundle from a running container before its removal, or supply an output mount.
Current Compose does not persist that temporary export path automatically.
The fixtures copy only synthetic artifacts into verification/reporting-fixtures.

- decisions.jsonl: one joined row for each recorded routing attempt. Fields
  include engine input/output, policy/target/dispatch checks, original choice,
  allowance/cache estimates, correlated responses, accounting and task outcome.
- events.jsonl: an ordered allowlisted set of router custom entries, including
  policy/routing/engine/reporting/cache snapshots, engine events, budget reservation/settlement,
  cache resets, sensitive markers, effort increases and reported outcomes.
- receipt.json: model/effort mix, hosted decision-model mix, cost ledger,
  cache usage, timing, switch counts, outcome and pinned-baseline estimate.

Configuration snapshots use testedPiVersion=1.8.0; this is the tested platform,
not an independent runtime version probe. Price snapshots record the selected
coding model's context/output capacities and rates, plus the declared A-model
rates. No provider account endpoint, API key, environment values or auth store
is copied. Raw session assistant/tool messages and arbitrary extension records
are excluded. Engine records include the bounded user task excerpt, as already
used in routing; they do not include copied system prompts or file/tool output.

## Accounting and interpretation

Receipts include all branches of one session, matching the task budget's scope.
Reconciled coding and hosted-decision costs are separated from retained call
allowances. Reservations for errors, aborts and uncorrelated direct calls stay
retained. Malformed or legacy unreserved ledgers produce unknown headline
accounting and separately labelled known subtotals. Cached tokens still use
provisional full input rates in settlement, as described in POLICY.md.

Model mix counts unblocked routing choices; this does not prove every choice
sent an HTTP request. Committed switches and switches with successful
correlated responses are counted separately. A successful response includes
tool-use and output-length stops; it does not establish task success.

The cache ratio uses successful normalized cache reads divided by total input
(uncached plus cache-read plus cache-write). It is unknown if any coding usage
is untrusted/missing or if the denominator is zero. Pi normalization may replace
missing provider fields with zero. The latency median is routing-choice time
to correlated message_end, including provider preparation and possible
compaction. Session wall time is first recorded routing attempt to reported
outcome, or to the current snapshot; it includes idle/wait time. Legacy or
invalid timestamps stay unknown. These are not pure HTTP server timings.

The A-model estimate reprices the same successful observed coding tokens at
its recorded catalog rates, with all input charged at base input price. It
excludes hosted decision costs. Missing/failed calls or unavailable baseline
metadata make the headline estimate unknown. The known subtotal is labelled.
This counterfactual does not model another model's behavior, output length,
cache reuse or pass rate, and is not a measured A run or proven cost saving.

The receipt flags possible untracked assistant messages, orphan engine records,
hosted calls without parent IDs and missing response/latency/usage evidence.
Physical selection (/route off) still bypasses routed budget enforcement.
Direct calls retain allowances but lack complete response correlation.
No independent verifier is connected. Harbor auto-export remains unfinished.
No held-out results or benchmark pass-rate claims are produced by this feature.

## Evidence

Eight ordinary/sensitive cases cover both one-model and switching pools with
rules and scripted Clef. Each retains the existing eight requests, including
one after routing off/on, and verifies:

- default outcome unknown, followed by an explicit synthetic failed report;
- exactly eight joined rows, each with engine/response/accounting correlation;
- model mix totals, rate/config snapshots and task-ledger arithmetic;
- separate hosted Clef cost (100 fake tokens at the configured estimate rate);
- no additional coding or decision-model requests from reporting commands;
- no dummy credential string in the export.

The extra HTTP-429 fixture produces one blocked decision and zero coding
calls. The normalized engine error is quota_or_rate_limit. The trace keeps the
hosted request's full 24,576-token reservation (approximately 0.000933888 USD
at the configured published rate) unresolved. No retry or engine fallback
occurs. Outcome remains unknown. The initial fixture assertion expected a raw
HTTP code and was corrected to match the existing normalized error category;
provider error handling was unchanged.

All fixture receipts are scripted-offline evidence, not actual pricing, task
quality or a verified failure. The eight normal cases deliberately mark failed
to test the command; receipt-before-outcome.json preserves their earlier unknown
snapshot. Their coding models report zero synthetic usage/cost, so their
zero baseline estimates are fixture arithmetic, not claims about free models.
The standalone error case tests a retained allowance, not a verified charge.

Unit cases additionally cover malformed/legacy ledgers, direct/unmatched calls,
errors/aborts with zero usage, duplicate responses, identity mismatch, missing
baseline rates, all-branch accounting, repeated exports, private file modes,
explicit outcomes across reload, reopening on new work, and preflight errors.

```sh
node --experimental-strip-types --test test/consolidated.test.mjs
python3 verification/offline-boundary-check.py --reporting-fixture
python3 verification/offline-boundary-check.py --clef-fixture --reporting-fixture
python3 verification/offline-boundary-check.py --switching-fixture --reporting-fixture
python3 verification/offline-boundary-check.py --switching-fixture --clef-fixture --reporting-fixture
python3 verification/offline-boundary-check.py --clef-fixture --engine-error-fixture
```

These commands use the existing Pi image with networking disabled and dummy
credentials. They do not load .env. Strict checking uses the pinned Docker
command recorded in MODEL_SWITCHING.md. Schema/versioned JSONL remains an
export format, not a complete arbitrary-policy replay CLI. Legacy engine
entries lacking request IDs remain available in events and are flagged as
orphans instead of being guessed onto a decision.

## Later live pool check

See [POOL_LIVE_CHECK.md](POOL_LIVE_CHECK.md) for real GLM tool use and a
policy-committed Google continuation that failed with a signature error.
The live HTTP guard was bypassed by Pi startup, and separate failed-call
allowances exceeded the shared intended ceiling. No successful cross-provider
completion or bounded HTTP-count claim is made. Both failures are preserved.

## Shared task accounting

Receipts now retain session accounting and include a separate task-wide
`sharedBudget` summary when configured. Routing requires the shared identity
and persistent store; reservations are atomic across sessions. See
[SHARED_BUDGET_HTTP_CAP.md](SHARED_BUDGET_HTTP_CAP.md) for current checks,
historical allowance migration, and verified offline HTTP-cap evidence.
