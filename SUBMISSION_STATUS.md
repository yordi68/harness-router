# Final evidence audit, December 12

All five HELDOUT.md IDs have one A, B and Best trial. The 15 verifier
outcomes are known. Each condition scored 0/5. See [RESULTS.md](RESULTS.md),
[FAILURES.md](FAILURES.md) F12–F14 and [KNOWN_GAPS.md](KNOWN_GAPS.md).
There is no demonstrated savings or quality advantage.

Run `python3 scripts/verify_submission.py` offline. It reconstructs the indexed
bundle from this checkout, verifies the plan, task list, selection, runtime,
raw files, receipts and all 56 Best records, recomputes the table and checks
the original interim Git proof and forecast score. The frozen copies of
metrics.py and test_prediction_score.py preserve their pre-publication bytes.
The results renderer and test fixture changed after execution. Router code,
policy and selection stayed frozen.

## Evidence outside RESULTS.md

- The development oracle passed. On ASPP__pelita-875, Google failed while GLM,
  Rules and Clef passed. Clef finished sooner. Both routed cost records were
  incomplete. The pre-held-out tie amendment retained Rules, as recorded in
  verification/EVALUATION_METRICS.md and development-selection.json.
- Both live read-tool checks continued from GLM to Google at medium effort.
  Rules used two HTTP requests and Clef used four including two decisions.
  See verification/guarded-live-switch/ and verification/guarded-live-clef/.
- Native and amd64 builds reported Pi 1.8.0. Harbor 0.28.0 ran with the
  read-only amd64 runtime. The temporary evaluation credential volumes were
  removed after the runs.
- 203 Node tests plus one guard check and 77 Python tests passed. Strict
  Pi checking and offline real-Pi checks cover shared budgets, request caps,
  quota restart, child routing, compaction and tool history. See verification/.
- Original forecasts recovered from local interim commit 0224464 scored
  0.148333 rounded. Official interim upload identity is unconfirmed.

The remaining external submission step is the owner's push and submission
of the repository URL and final commit. No remote changes were made.
