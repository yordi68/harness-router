# Derived decision-economics traces

`decision-economics.jsonl` joins each of the 94 frozen Best `routed-harness-decision`
records to its correlated response usage. It is derived by
`scripts/final_evidence.py` from the same runs; it does not replace the raw
`decisions.jsonl` files under `verification/evaluations/heldout-d086609f9709/`.

Each row contains:

- task, condition, decision id, model, effort and whether the model switched;
- the policy rule and reason;
- `stayReservedUsd`, `switchReservedUsd`, the cache-aware next-call estimate and
  the cache state/reason;
- the correlated response `usage` and the catalog cost split (cached input,
  uncached input, cache write, output, total);
- `estimatedInputTokens` vs `reportedInputTokens` from the token calibration;
- the same reported tokens priced at GPT-5.4 mini rates as a counterfactual;
- the independent verifier outcome for the task.

All dollar values are catalog estimates, not provider bills. Paid cost remains
unknown. The summary and switch arithmetic are in
[`../DECISION_ECONOMICS.md`](../DECISION_ECONOMICS.md).
