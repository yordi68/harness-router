# Submission completion audit

Source: docs/guide.md, final-submission section. This is a working audit, not
a claim of completion. Live providers, builds, Harbor and SWE-rebench were authorized on December 12.
After an NVM setup failure, a pinned runtime volume enabled all four development trials.

| Requirement | Current evidence | Remaining work |
|---|---|---|
| Policy separated from two swappable engines | src/routing/{policy,rules-engine,clef-engine,run-engine}.ts; tests | Policy 0.12.0 adds bounded provider attempts. Source/evidence audit continues. |
| Shared estimated budget | src/routing/shared-budget.ts; verification/SHARED_BUDGET_HTTP_CAP.md | Normal plugin physical-selection/SDK gaps remain. The evaluation launcher adds a separate per-HTTP shared gate; five real-Pi offline scenarios pass. |
| Cache-priced switches | src/routing/cache.ts; verification/CACHE_TRACKING.md | No-switch economics and real Pi compaction are implemented. Live token drift is measured; GLM cache metadata and broad live calibration remain unknown. |
| Fresh-context sub-task routing | verification/SUBTASK_ROUTING.md; actual offline parent/child processes | Read-only analysis/proposed patches implemented; live quality unverified. |
| Session signals and recovery | src/routing/session-state.ts; verification/lifecycle-offline-check.json | Failure counters, test freshness, shared floor and quota checkpoint now survive reload, restart and tree navigation. |
| Engineer commands, receipts and joined traces | verification/REPORTING.md | Automatic exports and an offline independent-verifier collector are implemented. Live Best export/collection remains unverified. |
| Pinned Pi and adapter | Pi 1.8.0, Harbor 0.28.0; historical saved Harbor traces | Portability and fresh container setup still need verification without running Harbor. |
| README install/run commands | README.md | Commands and local image path are documented; clean native build and Pi version check passed. |
| DESIGN.md (two pages) | DESIGN.md | Refreshed for policy 0.12.0, lifecycle and retry boundaries. |
| HELDOUT.md unchanged | Five IDs and links supplied by the user; saved verbatim | All three frozen jobs launched. |
| runs/, traces/, RESULTS.md | Development complete, selection frozen at c81f5c0 | Collection and portable publication pass offline regressions. Held-out outcomes, paid-price evidence and publication remain. |
| FAILURES.md / original PREDICTIONS.md | Original forecasts and 17 interim artifacts restored unchanged from pre-deadline local commit 0224464; byte/Git proof saved | Strict event reconciliation is recorded. Evaluation window is open; occurrence labels and final Brier score remain pending. |
| CLAIMS.md / KNOWN_GAPS.md | CLAIMS.md confidence table; KNOWN_GAPS.md refreshed | Keep both aligned with final evidence. |
| MEMO.md (one page) | MEMO.md written | Development recommendation; no savings claim. |
| Repository and commit | Git initialized; verified work committed | Keep credentials, caches and run bulk out of history. |
| Interview ownership and explanation | STUDY_NOTES.md | Refreshed against final code and saved decision examples. |

The interim Sim Hours submission is outside the Saturday scope, per the local
handoff. Original interim artifacts are now recovered for final reconciliation; no new
probabilities were written. Official upload/commit identity is not independently
confirmed beyond the local Git record.

Earlier verified snapshot: 194 unit tests, one explicit HTTP-guard check and 75 Python tests
(16 adapter, 13 collector, nine plan, nine metrics, nine selection, one provenance,
13 publication and five prediction) and strict Pi 1.8.0
type checking pass. Real-Pi offline evidence covers lifecycle/quota, abort
boundaries, the bounded retry boundary, shared budget/HTTP cap, sub-tasks,
compaction and scripted model switching. Both signature controls also pass
through the guarded evaluation launcher with raw Pi sessions and HTTP receipts. See `verification/offline-review.json` and `verification/heldout-loader-check.json`
for the latest focused snapshots; submission-checks.json is an earlier audit. The clean native image reports Pi 1.8.0. The amd64 image and read-only runtime volume were verified in Harbor.

Local commits are prepared for the user to push. No remote or push is required by this workflow.


The December 12 quota changes passed the full Node suite with eight new
regressions and 75 Python tests. A ninth regression then verified recovery
from a fresh Node process in the 21-test transport suite. The guarded
Pi restart test and strict Pi typecheck both passed. Earlier snapshots
describe their original runtime. See verification/EVALUATION_HTTP_BUDGET.md.


Both live development checks returned the expected note after GLM requested a
read and Google continued at medium effort. Rules used two HTTP requests and
Clef used four including its two decisions. See verification/guarded-live-switch/
and verification/guarded-live-clef/. These small checks do not choose a winner.

## Frozen comparison

Pinned Google failed ASPP__pelita-875. Pinned GLM, Rules and Clef all passed.
The two routed trials tied on quality with incomplete total cost evidence.
Clef finished sooner. The development selection retained the local Rules
default, with the selection rule amendment documented in
verification/EVALUATION_METRICS.md. These outcomes stay outside RESULTS.md.

The five-ID plan is heldout-frozen-01. The selection ID is recorded in
development-selection.json. Each configuration runs one task at a time.
The three configurations overlap and share network and machine resources,
which can influence latency and wall time.
