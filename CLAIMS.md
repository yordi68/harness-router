# Claims and confidence

Scope: this table covers policies 0.12.0 and 0.14.0 for the two December 12 frozen comparisons. "High" means repeated offline
evidence plus code inspection; it does not mean live production proof. No claim
of benchmark improvement, savings or model superiority is made.

| # | Claim | Evidence | Confidence | Limit |
|---|---|---|---|---|
| 1 | The extension loads in Pi 1.8.0 and routes through the virtual model. | Live calls; real-Pi offline checks; saved Harbor trace | High | Pi 1.8.0 verified in native and amd64 builds on this host |
| 2 | Rules and Clef share one engine contract; policy applies after advice. | src/routing/{decision-engine,run-engine,policy}.ts; unit tests | High | Live Clef evidence includes one solved development task, see development-selection.json |
| 3 | Ordinary work starts on GLM; failures/sensitive paths select Google. | verification/guarded-live-switch/summary.json and scripted switching checks | Medium | Two successful live read-tool continuations, broader task quality unknown |
| 4 | Sensitive floors persist for the shared task and cannot be lowered. | Unit tests; verification/lifecycle-offline-check.json | High offline | Detector sees path arguments only |
| 5 | The shared ledger reserves before dispatch and survives sessions. | Unit tests; verification/shared-budget-offline-check.json | High | Physical selection bypasses it; a paused/over-budget task records a warning only |
| 6 | A logical decision stops after three provider attempts. | Real-Pi scripted retry probe; policy validation | High offline | Provider/SDK-internal retries are separate |
| 7 | An aborted run cannot create an extra routed decision. | verification/abort-boundary-check.json | High offline | Saved Harbor trace was not rerun |
| 8 | Cache forecasts gate discretionary switches. | Unit tests; cache-switch evidence | Medium | GLM cache metadata unknown; the frozen Google/OpenAI matrix contains no GLM calls. See verification/guarded-live-calibration.json and verification/CACHE_SWITCH_POLICY.md. |
| 9 | Lifecycle state and quota checkpoints survive reload/restart/tree. | verification/lifecycle-offline-check.json | High offline | No automatic quota reset probe |
| 10 | Read-only child routing uses a written spec and shared limits. | verification/subtask-offline-check.json | Medium | Live child quality unverified; offline checks cover scope, budget, quota and request caps |
| 11 | Decisions, receipts and joined traces are exported durably. | runs/Best/ and traces/ | High | Router outcomes are user-reported; collector verifier outcomes stay separate |
| 12 | The router saves money or improves task success. | RESULTS.md | Unsupported; no claim | Best scored 1/5 versus A at 3/5. Paid prices are not available |
| 13 | The revised frozen report matches 15 trials and 94 decisions. | scripts/verify_submission.py, verification/google-openai-bundle/metrics.json | High | Incomplete cache counters and shared capacity limit interpretation |
| 14 | The guarded launcher enforces per-HTTP reservations and request caps. | verification/EVALUATION_HTTP_BUDGET.md, runs/A/ | High for tested clients | Tool shells and other clients are outside the gate |
| 15 | Original forecasts match the recovered local Git record. | verification/interim-recovery.json, verification/prediction-score.json | High for bytes, moderate for adjudication | Official upload identity unconfirmed |

The weakest proposed benefit is cheaper successful work. Best lost two tasks that A passed, and the Gemini conditions experienced early stops. The measured
latency difference cannot isolate router overhead. See KNOWN_GAPS.md.

Derived evidence added for the final review: per-task catalog/cache breakdown
(`verification/RESULTS_BREAKDOWN.md`), per-decision economics
(`verification/traces/decision-economics.jsonl`), context integrity
(`verification/CONTEXT_INTEGRITY.md`) and the prediction score
(`verification/PREDICTION_SCORE.md`). These are estimates and offline traces,
not paid bills or held-out sub-task results. Claim 12 remains unsupported.
