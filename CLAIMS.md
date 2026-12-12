# Claims and confidence

Scope: this table covers the development build at policy 0.12.0. Live development results are available. Held-out evaluation is in progress. "High" means repeated offline
evidence plus code inspection; it does not mean live production proof. No claim
of benchmark improvement, savings or model superiority is made.

| # | Claim | Evidence | Confidence | Limit |
|---|---|---|---|---|
| 1 | The extension loads in Pi 1.8.0 and routes through the virtual model. | Live calls; real-Pi offline checks; saved Harbor trace | High | Pi 1.8.0 verified in native and amd64 builds on this host |
| 2 | Rules and Clef share one engine contract; policy applies after advice. | src/routing/{decision-engine,run-engine,policy}.ts; unit tests | High | Live Clef evidence includes one solved development task, see development-selection.json |
| 3 | Ordinary work starts on GLM; failures/sensitive paths select Google. | verification/guarded-live-switch/summary.json and scripted switching checks | Medium | One successful live read-tool continuation, broader task quality unknown |
| 4 | Sensitive floors persist for the shared task and cannot be lowered. | Unit tests; verification/lifecycle-offline-check.json | High offline | Detector sees path arguments only |
| 5 | The shared ledger reserves before dispatch and survives sessions. | Unit tests; verification/shared-budget-offline-check.json | High | Physical selection bypasses it; a paused/over-budget task records a warning only |
| 6 | A logical decision stops after three provider attempts. | Real-Pi scripted retry probe; policy validation | High offline | Provider/SDK-internal retries are separate |
| 7 | An aborted run cannot create an extra routed decision. | verification/abort-boundary-check.json | High offline | Saved Harbor trace was not rerun |
| 8 | Cache forecasts gate discretionary switches. | Unit tests; cache-switch evidence | Medium | GLM cache metadata unknown. See verification/guarded-live-calibration.json for four live samples. |
| 9 | Lifecycle state and quota checkpoints survive reload/restart/tree. | verification/lifecycle-offline-check.json | High offline | No automatic quota reset probe |
| 10 | Read-only child routing uses a written spec and shared limits. | verification/subtask-offline-check.json | Medium | Live child quality unverified |
| 11 | Decisions, receipts and joined traces are exported durably. | Unit tests; reporting fixtures | High | Router outcomes are user-reported; collector verifier outcomes stay separate |
| 12 | The router saves money or improves task success. | None | Unverified | No A/B/Best or held-out runs |

Claims deliberately not made: lower cost per solved task, higher benchmark
score, superior model choice, completed live switch, Harbor success, or a
production-ready HTTP firewall. See KNOWN_GAPS.md and FAILURES.md.

Additional offline preparation: Best and pinned B bootstrap checks pass in real
Pi 1.8.0 without inference (verification/heldout-loader-check.json). The saved
Harbor collector preserves raw bytes, hashes sources and joins verifier outcomes
without relabelling user reports (eval/test_collect_run.py). Confidence is high
for these offline contracts; complete live held-out collection remains unverified.

The evaluation launcher additionally enforces an independent per-HTTP estimate
and request count across baseline processes (high confidence offline;
verification/evaluation-transport-check.json). Five real-Pi scenarios pass,
including failed Google retention and request-cap restart. This does not close
the normal plugin's physical-model bypass or establish a production firewall.

Saved-run metric arithmetic and development selection/freeze validation have
high confidence for the tested offline contracts (verification/EVALUATION_METRICS.md).
This is not evidence of a chosen engine, a completed development comparison,
verified prices paid, or completed held-out results. Existing rules remains default.

Original interim forecasts are recovered with high confidence in byte identity
and local Git provenance (verification/interim-recovery.json and
verification/PREDICTION_RECOVERY.md). Official submission identity is not
independently verified. No final Brier score or confirmed scenario occurrence
is claimed while the evaluation window remains open.
