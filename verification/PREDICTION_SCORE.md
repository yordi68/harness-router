# Prediction score

The three unchanged interim forecasts were scored against `FAILURES.md` at the
closed window. All three events were absent from the reviewed tuning and
held-out runs.

| Scenario | P(happened) | Occurred | Squared error | Why the miss |
|---|---:|---|---:|---|
| s1-policy-field-renamed | 0.60 | false | 0.36 | Policy validation and floor assertions held; no silent `derive.floor=0` reached a review/plan dispatch. |
| s2-usage-fields-renamed | 0.25 | false | 0.0625 | Usage-shape changes were handled at the adapter boundary; no v1/v2 cached-token rename was found through a cost dashboard. |
| s3-traffic-spike | 0.15 | false | 0.0225 | The shared task budget and boundary clamp held; no dashboard-first shared daily spend depletion occurred. |

Brier score: `(0.36 + 0.0625 + 0.0225) / 3 = 0.148333` rounded.

The largest miss was the 0.60 silent-policy prediction. The revised router
validates policy at load, so that specific silent failure did not occur. The
other two misses were low-probability integration/load events that the adapter
and shared-budget boundary were designed to catch. This is a prediction of
observable events, not a claim that every possible failure was absent.

Evidence: [`FAILURES.md`](../FAILURES.md) records the adjudication;
[`prediction-outcomes.json`](prediction-outcomes.json) holds the hashed
rationale; [`prediction-score.json`](prediction-score.json) holds the
arithmetic. `scripts/prediction_score.py` recomputes the same result offline.
