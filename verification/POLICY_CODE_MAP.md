# Policy-to-code map

The final review asked for every `POLICY.md` rule to have code behind it and
for code rules to be stated in `POLICY.md`. This map is the cross-check. The
current configuration files are `config/policy.json`,
`config/request-routing.json`, `config/google-openai.json`,
`config/openai-mini.json`, `config/signals.json` and
`config/decision-engine.json`. There is no `config/router.json` in this
repository; references to that path describe an earlier draft.

| Policy area | Machine rule | Code | Test/evidence | Enforcement |
|---|---|---|---|---|
| Allowed work and models | `allowedModels`, candidate tiers/efforts | `src/routing/model-pool.ts`, `src/routing/model-selection.ts`, `src/routing/dispatch-limits.ts` | `testcases/model-pool.case.mjs`, `testcases/model-selection.case.mjs` | Hard: unknown model or effort is rejected before dispatch |
| One estimated budget per task | `maxEstimatedUsdPerTask`, full-capacity reserve, shared ledger | `src/routing/budget.ts`, `src/routing/shared-budget.ts`, `src/routing/dispatch-limits.ts` | `testcases/budget.case.mjs`, `testcases/shared-budget.case.mjs` | Hard: reservation must fit before dispatch |
| Sensitive work | payments/auth floor, task persistence | `src/routing/policy.ts` (`sensitiveDirectory`, `applySensitiveFloor`), `src/index.ts` tool callback | `testcases/policy.case.mjs`, `testcases/observer.case.mjs` | Hard: floor applies after engine advice and cannot be lowered |
| Step up | failure threshold, early evidence, effort/model choice | `src/routing/policy.ts` (`evaluatePolicy`), `src/index.ts` signal state | `testcases/policy.case.mjs`, `testcases/rules-engine.case.mjs` | Hard: mandatory escalation or a documented block |
| Step down | cooldown, fresh tests, one effort level, no downgrade | `src/routing/policy.ts` (`applyCooldown`), `src/index.ts` successful turns | `testcases/policy.case.mjs`, `testcases/observer.case.mjs` | Hard: early or stale decreases are rejected |
| When not to switch | unknown cache economics, cost ratio, minimum saving, mandatory exception | `src/routing/switch-policy.ts`, `src/routing/model-selection.ts` | `testcases/switch-policy.case.mjs`, `testcases/cache.case.mjs` | Hard: optional switch denied; mandatory escalation still needs the full-capacity budget |
| Latency target | 30,000 ms per ordinary routed call | `src/routing/switch-policy.ts` (`latencyObservation`), `src/index.ts` `message_end` | `testcases/switch-policy.case.mjs`, saved decision records | **Record-only by policy**: each call records met/missed; a miss does not change model, floor or budget. This is stated in `POLICY.md` and `config/policy.json` (`onMiss: "record-only"`), not an unimplemented pending rule |
| Written-spec child | objective/criteria/files/facts, read-only, shared ledger | `src/routing/subtask.ts`, `src/index.ts` `route_subtask` | `testcases/subtask.case.mjs`, `verification/subtask-offline-check.json` | Hard: schema, scope, read-only and request cap |
| Provider attempts | three attempts per decision | `src/index.ts` provider counter, `src/routing/policy.ts` retry policy | `testcases/observer.case.mjs`, `verification/retry-boundary-check.py` | Hard: fourth attempt blocked before engine/budget/provider |
| Engineer records | `/route`, receipts, exports | `src/index.ts` commands, `src/routing/reporting.ts` | `testcases/reporting.case.mjs`, `verification/REPORTING.md` | Hard for routed calls; physical selection bypass documented |
| Google/OpenAI profile | 0.15.0 profile, $1.00 ceiling, output cap | `config/google-openai.json`, `config/policy.json`, `src/routing/model-pool.ts` | `testcases/model-pool.case.mjs`, `RESULTS.md` | Hard for routed calls |
| Evaluation transport | 200 HTTP requests, $0.50/$1.00 estimated gate | `eval/transport-guard.mjs`, `eval/transport-policy*.json` | `testcases/evaluation-transport.case.mjs`, `verification/EVALUATION_HTTP_BUDGET.md` | Hard: blocks before the HTTP call |

## Code rules that were made explicit in POLICY.md

The dispatch and switch rules below are emitted by the router and are covered
by the sections above: `default_floor`, `failure_escalation`,
`early_escalation`, `early_escalation_disabled`, `sensitive_path_floor`,
`cooldown_*`, `dispatch_limits_passed`, `task_budget_limit`,
`model_not_allowed`, `credentials_unavailable`,
`effort_or_floor_unresolved`, `mandatory_escalation_budgeted`,
`no_switch_unknown_cache_cost`, `switch_costs_more`,
`minimum_saving_not_met` and `no_model_downgrade`. The rule names are recorded
in each `routed-harness-decision` record and in the test fixtures.

## What is not claimed

The latency target is not a hard deadline in this submission. It is an
observed target; `onMiss` is explicitly `record-only`. Turning it into a pause
would be a different policy and would need a new frozen run, not a silent
documentation change.
