# Documentation findings

These are concrete documentation errors found during the final review, with the
evidence that shows the document was wrong and the correction made.

## D1 — `POLICY.md` was labelled 0.12.0 while the graded profile is 0.14.0

**Wrong statement:** the document title read `# Routing policy 0.12.0` and the
body described only the base `$0.50` ceiling.

**Evidence:** `config/google-openai.json` declares `policyVersion: "0.14.0"`
and `maxEstimatedUsdPerTask: 1`; `RESULTS.md` labels the frozen comparison
`policy 0.14.0`; the saved decision records carry `"policyVersion": "0.14.0"`.

**Correction:** the title now identifies the policy document and states the
frozen 0.14.0/$1.00 profile, the current 0.15.0 Google/OpenAI profile and the
0.16.0 OpenAI-only profile. The base-ceiling paragraph now says the profile
overrides $0.50 to $1.00. The rule map is in
[`POLICY_CODE_MAP.md`](POLICY_CODE_MAP.md).

## D2 — The review’s `config/router.json` path is stale

**Reported:** cost ceiling and latency target are “pending” in
`config/router.json`.

**Evidence:** that file does not exist (`ls config` lists
`decision-engine.json`, `google-openai.json`, `models.json`, `openai-mini.json`,
`policy.json`, `reporting.json`, `request-routing.json`, `signals.json`). The
current latency rule is in `config/policy.json` as
`"onMiss": "record-only"`, and the cost ceiling is a validated policy field
enforced by `dispatch-limits.ts` and `model-selection.ts`. There are no
`pending` markers in the current configuration.

**Correction:** `verification/POLICY_CODE_MAP.md` lists the actual files and
the enforcement mode. The latency target is a deliberate record-only target;
it is not a hidden pending rule.

## D3 — The base and profile ceilings were described as one number

**Wrong impression:** `POLICY.md` said “The ceiling is $0.50” while
`DESIGN.md` and the Google/OpenAI profile use $1.00.

**Evidence:** `config/policy.json` has `maxEstimatedUsdPerTask: 0.5`;
`config/google-openai.json` and `config/openai-mini.json` both set `1`. The
frozen Google/OpenAI comparison used the $1.00 profile.

**Correction:** `POLICY.md` now distinguishes the shared base ceiling from the
profile override, and the rule map marks which ceiling each profile uses.

## What this changes

These are documentation and traceability fixes. They do not alter the frozen
A/B/Best table, the 15 trials, the 94 decisions or the Brier score. The
verification commands remain `python3 scripts/verify_submission.py` and
`sh scripts/check_submission.sh`.
