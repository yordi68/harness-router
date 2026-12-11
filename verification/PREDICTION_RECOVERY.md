# Original interim forecasts recovered unchanged

The clean sibling checkout at
`/Users/yordanosyirgu/Documents/new-code/sim_hours` contains the original
PREDICTIONS.md and admitted interim package. Its latest local commit before the
stated Wednesday deadline is:

- Commit: `02244640a930bfbc8a31c93861984d617e36c517`.
- Commit time: 9 December 2026, 19:16:04 +03:00 (16:16:04 UTC).
- Stated interim deadline: 9 December 2026, 20:00 UTC.
- The prediction file last changed at `2ae28e565dd83c11cb8e03f87c4d2922473f7f9d`.
- Prediction SHA-256: `39b7f0fbaa39c4438b9e1f8180e7ffb3a7675863015b53cb84eea1ee8571b9bd`.

The origin URL recorded locally is
[trp2-week1](https://github.com/yordi68/trp2-week1). The remote and official
submission service were not contacted. The exact official submission commit is
not independently confirmed; these are existing local Git records, not a
backdated replacement or an attestation of upload time.

PREDICTIONS.md at the repository root is restored byte for byte, with no added
commentary. All 17 committed files under interim/ are also restored unchanged,
including the world/scenarios, Admission records and original package ZIP.
No Sim Hours scenario, admission check, Harbor job or provider call was run.
The old placeholder remains visible in this rebuild's earlier Git history.

interim-recovery.json preserves each blob ID, byte count and SHA-256, plus the
original commit payload and the necessary Git tree objects. This small Merkle
proof lets a reviewer verify file membership in the claimed commit and its
recorded pre-deadline timestamp without the sibling checkout, Git or network.
It does not independently certify the timestamp or official submission service.

```sh
python3 scripts/prediction_score.py --verify-only
```

## Strict event reconciliation

The original probabilities are s1 **0.60**, s2 **0.25**, s3 **0.15**. Their event
definitions are preserved in PREDICTIONS.md. They are not broadened to make later
bugs look predicted:

- s1 requires silent `derive.floor=0`, no assertion failure, and below-tier-3
  review/plan dispatch. A load-time assertion catching a rename does not count.
  The rebuilt router has a validated policy and different tier vocabulary.
  No available record establishes this exact event.
- s2 requires a v1/v2 cached-token field mismatch discovered through a cost
  dashboard. An imported tool signature error, a stream cancellation race, or
  a cache counter omitted by the provider is a different event. A mismatch
  caught at the normalizer boundary is explicitly excluded by the forecast.
- s3 requires multiplied runner work, actual shared per-key/plan/daily ceiling
  consumption, and discovery through the spend dashboard instead of the boundary.
  F5/F7/F8 share related mechanisms, but F7's $0.720991893 ledger total is a
  retained **estimate**, not verified daily spending. Dashboard-first discovery
  is not established. Network-disabled retry probes do not establish that event.

FAILURES.md now maps every logged failure to these strict predicates where a
mechanism is related, and explains the non-matches. This is manual adjudication
of observed events; the recovered toy world's assumptions do not automatically
map to the finished Pi implementation. No calibrated reliability claim follows
from three forecasts or from a paused/incomplete run window.

## Scoring status

All three occurrence labels remain null in prediction-outcomes.json because the
actual evaluation window is still open. prediction-score.json therefore has
`brierScore: null`. This is not a final score of zero, and it does not mean that
all events have been adjudicated false.

After reviewing the complete actual run set, each label needs an explicit
boolean, rationale and hashes of its supporting evidence. Close the window only
when that evaluation is complete. The scorer checks the original source proof,
unchanged forecast bytes, exact scenario set and evidence hashes, then computes
`mean((probability - occurred)^2)`. An open window or unresolved label cannot
produce a final score. Arithmetic and integrity tests use synthetic labels only.

```sh
python3 scripts/prediction_score.py
```

No probabilities, scenario definitions, outcomes or historical submission dates
were invented to repair the earlier missing-artifact gap. The user will push the
repository themselves; no push or remote modification was performed.
