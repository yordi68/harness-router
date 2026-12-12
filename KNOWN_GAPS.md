# Known gaps

This is an incomplete development build, not the final assignment submission.

- Physical model switching now resolves GLM economy to Gemini higher and is
  verified with scripted Pi providers only. Cloudflare coding transport has
  offline serializer/tool/usage/abort checks; actual Cloudflare inference and
  completed live cross-provider switching remains unverified. Live GLM read-tool
  generation/execution has been observed. Written-spec read-only sub-tasks now
  run in fresh Pi processes with shared budget/floors and saved evidence; live
  sub-task quality remains unverified. See verification/SUBTASK_ROUTING.md.
- The higher-tier model label is provisional. No tuning or task-success
  evidence establishes the strongest model. Cloudflare graded effort controls
  are unverified, so GLM is restricted to unmanaged effort (Pi off, no provider
  effort field). Both providers' remaining account quotas remain unverified.
- Two engines now share one interface: local rules and hosted Clef-flash.
  Rules confidence is null (uncalibrated); Clef's 0.80 escalation probability
  threshold is provisional, not validated on coding tasks. Both name the
  current model for effort-only advice; the dispatcher resolves required
  upgrades from the configured tier pool. No stronger model beyond Google is
  configured, so maximum-effort exhaustion pauses. Cooldown is now configured
  in policy and independently gates engine-requested decreases.
- Clef's HTTP client is verified by one live synthetic decision. Real-Pi
  early escalation is verified with a scripted Cloudflare response only;
  combined live Clef-plus-coding-provider dispatch remains unverified. Free
  plan status is user-confirmed, not API-verified. No remaining-quota probe or
  automated reset scheduling exists. Errors pause with no automatic fallback.
- Policy now has an explicit model allowlist and a user-selected USD 0.50
  estimated task ceiling. The routed boundary reserves full catalog-capacity
  cost using the largest known input/read/write rate and reconciles valid
  known-price response usage. This is not an actual-billing ceiling. Unknown
  cache prices remain an estimate limitation. Unresolved/error/unmatched calls
  retain allowances across sessions in a locked persistent task ledger; missing
  shared identity/storage or legacy unaccounted sessions pause. The explicit
  pool-check HTTP guard now has a persistent three-request cap verified with
  real Pi and a network-isolated loopback server. It is not a production-wide
  HTTP firewall. See verification/SHARED_BUDGET_HTTP_CAP.md. Physical model
  selection (including /route off) bypasses this callback/budget gate. A
  paused/over-budget shared task now records a physical-selection warning, but
  the request is not blocked.
  Optional cache-switch economics and a recorded 30-second latency target are
  implemented. The target is not a hard deadline or SLA. Pi-level automatic
  retries now re-enter the route callback and are bounded to three provider
  attempts per decision, with capacity reserved for each attempt; a fourth is
  blocked before dispatch. Provider/SDK-internal retries are separate settings
  and are not a universal HTTP cap.
- Cache tracking, optional switch-cost gates and actual Pi compaction/reset
  are tested offline. Google Free Tier caching is documented unavailable;
  Cloudflare GLM support, prices, lifetime and effort-cache behavior remain
  unknown. Saved live prefix estimates undercount by 15.6% on two repetitions
  of one public fixture; no universal tokenizer correction is justified.
  Actual provider cache retention/eviction and bill reconciliation remain
  unverified. See verification/CACHE_SWITCH_POLICY.md.
- Quota/rate errors now pause the task, save a checkpoint and survive restart.
  `/route resume quota-available` rechecks the floor, credentials and budget
  after the engineer confirms availability. Live quota detection, automatic
  reset checks and a complete live fallback workflow remain unverified.
  Paid fallback is not implemented. Automatic routing is experimental until
  live acceptance is resumed.
- The sensitive floor observes tool `path` arguments only. Task text, shell
  commands, symlinks, indirect accesses, and custom tool path conventions can
  evade detection. A detected path cannot retroactively change the model
  that generated that tool call. All session branches retain the floor,
  which can be stricter than the current branch needs.
- A task can span sessions through its explicit shared budget identity.
  The sensitive marker now raises a persistent task floor, so a later session
  cannot silently choose the economy tier. The physical-model choice and
  virtual effort choice still persist per branch, and a future session can
  begin before any floor has been observed. Failure counters and test
  freshness are restored across reload/restart/tree navigation; the
  work-tree digest cannot see shell/external changes that leave files equal.
- Test-command matching is exact and aggregated across suites. An error flag
  does not distinguish failed assertions from environment failure. A pass
  may clear failures from a different suite. Successful reads are neutral
  for general errors, but another unrelated successful tool clears them.
- Test freshness is invalidated for edit/write tools only. Shell/external
  changes, parallel tests/edits, and code-revision matching remain unchecked.
  Other extensions could mutate tool input after our command observation.
- Portable joined JSONL traces and receipts now export engine/policy choices,
  correlated usage, ledger accounting, configuration snapshots and reported
  outcomes. End-of-agent-run receipts are snapshots; success/failure is a
  user report. The offline Harbor collector adds independent verifier outcomes
  as separate fields; live Best collection is unverified. The pinned baseline
  is same-observed-token catalog arithmetic, not an A run or proven savings.
  Default compaction reserves two summary calls per attempt and settles known
  aggregate usage. Compaction's Pi-level retries are bounded by the attempt
  policy; provider/SDK-internal retries are not a universally enforced HTTP
  cap. Physical calls outside the virtual router remain outside its ledger.
  Exports are explicit commands or automatic settled-run bundles in the
  persistent budget store. eval/collect_run.py can join final exported snapshots
  with a terminal Harbor verifier result. Synthetic join tests and collection of
  a historical development failure pass; that old run lacks exported receipts.
  Complete live Harbor export coverage is unverified. Pi catalog cost is not a bill.
- Automatic initial staying at low effort is verified by one live call.
  Failure-driven escalation and cooldown remain verified with scripted
  responses only. The automatic live call failed exact-response compliance.
  A separate earlier live call verified explicit manual effort selection.
  None of these checks is benchmark evidence. See FAILURES.md.
- The clean Docker build stalled and was stopped. Verification uses an
  existing local image containing Pi 1.8.0, so portable install/run commands
  and a fresh authenticated setup through Compose still need verification.
  Harbor has separately installed Pi 1.8.0 in fresh task containers.
- Harbor 0.28.0 and its dependencies are installed and pinned in eval/.
  The development oracle completed with valid reward 1 and no trial exception
  (10 verifier tests passed). This confirms the reference fix only.
  A small subclass of Harbor's bundled Pi adapter now loads this extension.
  The 3.1 smoke attempt returned 503; the 2.5 attempt returned 404 due to an
  access restriction. A 3.5 Flash-Lite smoke run then produced three successful
  low-effort responses, followed by an additional aborted routing attempt.
  A real-Pi offline reproduction of that abort boundary now blocks the extra
  callback before engine/budget/provider work, and a separate retry probe
  blocks the fourth provider attempt. The saved Harbor trace was not rerun, so
  a strict Harbor decision cap, live escalation, physical switching and full
  task completion remain unverified. See verification/abort-boundary-check.json,
  verification/retry-boundary-check.json and FAILURES.md F3–F5.
  The five official held-out IDs are saved verbatim in HELDOUT.md.
  There are no A/B/Best runs, results tables or task outcomes, and final failure
  prediction scoring awaits the complete evaluation window. Original interim
  predictions have been recovered unchanged. MEMO.md is a development recommendation, not benchmark
  evidence. The old handoff and tutorial examples are not evidence that this
  rebuild has measured results.


The evaluation adapter now wraps model fetches for A/B/Best with a separate
persistent budget/request gate (eval/transport-policy.json). Five real-Pi
offline scenarios and guarded Best/B startup pass. It uses Pi 1.8.0's source CLI,
not its bundled executable, and does not cover tool-shell/other HTTP clients.
Guarded GLM-to-Google tool continuations now pass both synthetic signature
controls in real Pi; see verification/GOOGLE_TOOL_CONTINUATION.md.
Guarded child and compaction tests passed offline. Both live engines completed
the short read-tool check. Full Harbor execution remains unverified. Guarded Best quota recovery is connected to `/route resume` and tested
in Node across processes. Its real Pi restart check passed with a scripted 429. Pinned baselines
have no router command or automatic resume. The normal
plugin's physical-selection gap remains. These evaluation estimates and the
router ledger cover the same work and must never be summed as spending.
Evaluation plans can be snapshotted and verified offline; development engine
comparison and actual final publication remain incomplete. Automatic full-matrix
collection and portable publication are tested offline; no
real comparison or chosen engine record exists. Paid-price inputs are not yet
available/integrated, so paid costs remain unknown. Logical Pi latency is
unknown if time/model correlation to actual admitted requests is ambiguous.
Historical Pi-normalized cache zeroes are not measured cache misses. No engine is declared best from held-out
outcomes or from these scripted fixtures.


The original interim prediction artifact is no longer missing: PREDICTIONS.md
and interim/ are exact blobs from local pre-deadline commit 0224464. The local
Git proof is verifiable offline (verification/PREDICTION_RECOVERY.md). Official
submission/upload identity remains unconfirmed, and the final Brier score is
pending the complete actual evaluation window. Related allowance/retry bugs do
not establish the forecast's actual daily-spend/dashboard predicates.
