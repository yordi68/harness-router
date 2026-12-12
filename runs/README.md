# Frozen Harbor runs

Each condition contains one directory per HELDOUT.md ID. A pins Gemini
3.1 Flash-Lite at default effort, B pins GLM-4.7-Flash and Best uses Rules.
Read raw/result.json for the trial, raw/verifier/ for tests, and
raw/agent/router-budget/http-events.jsonl for requests, usage and denials.
Best also includes receipts.json and decisions.jsonl. Missing usage stays
unknown. Retained allowances are estimates.

The three launches used `python3 eval/run_evaluation.py run .cache/evaluation/heldout-frozen-01 --configuration A`
with A, B and Best respectively. Frozen job inputs are in
verification/heldout-bundle/inputs/ and the original collections are in
verification/evaluations/heldout-51c38344a08b/. From the repository root
run `python3 scripts/verify_submission.py` to check the published evidence offline.
