# Known gaps

The revised $1 Google/OpenAI matrix scored A 3/5, B 1/5 and Best 1/5.
Best stayed on Gemini and received four HTTP 429s. Paid-price evidence and
complete Gemini cache hit rates are unavailable. Catalog rates are
published estimates. Positive reported cache counters do not establish
retention, reuse after changing effort or prices for every access tier.
The revised matrix reused the shared IDs after a partial $0.50 comparison.
Prior evidence remains archived. No task-specific tuning was used.

In the original Cloudflare/Google matrix, all 15 held-out trials failed. Each GLM configuration hit a 429 immediately
on four tasks and later on Hermes. Google stopped at the budget gate in
every trial. Job overlap may have affected quota and timing. There were
no held-out switches or usable cost-per-pass denominators. Missing counters
prevent complete cache rates. The positive cached-token counts on three
Google tasks do not establish price or account tier. See FAILURES.md F12–F14.
Best traces retain the plugin's development label. Use the collector's
evaluation metadata and frozen plan for provenance.

- Live GLM-to-Gemini switching succeeded on one short read-tool task with
  each engine. See verification/guarded-live-switch/ and
  verification/guarded-live-clef/. Broader task quality remains open.
  Written-spec read-only sub-tasks now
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
  combined live Clef and coding dispatch passed the read-tool check. Free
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
  after the engineer confirms availability. Live 429s occurred. Automatic reset checks and a full live resume remain unverified.
  Paid fallback is not implemented. Automatic routing is experimental pending wider evidence.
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
  as separate fields for all five Best runs. The pinned baseline
  is same-observed-token catalog arithmetic, not an A run or proven savings.
  Default compaction reserves two summary calls per attempt and settles known
  aggregate usage. Compaction's Pi-level retries are bounded by the attempt
  policy; provider/SDK-internal retries are not a universally enforced HTTP
  cap. Physical calls outside the virtual router remain outside its ledger.
  Exports are explicit commands or automatic settled-run bundles in the
  persistent budget store. eval/collect_run.py can join final exported snapshots
  with a terminal Harbor verifier result. Synthetic join tests and collection of
  a historical development failure pass; that old run lacks exported receipts.
  Export completeness after abrupt termination is unverified. Pi catalog cost is not a bill.
- Automatic initial staying at low effort is verified by one live call.
  Failure-driven escalation and cooldown remain verified with scripted
  responses only. The automatic live call failed exact-response compliance.
  A separate earlier live call verified explicit manual effort selection.
  None of these checks is benchmark evidence. See FAILURES.md.
- Clean native and amd64 Pi builds passed on this host. The Harbor adapter
  uses a staged runtime and temporary credential volumes. A fresh machine
  still requires Docker, task downloads and account setup. An earlier NVM
  setup failure is preserved in F10. The old F5 smoke run was never replayed
  under identical conditions. Its abort-boundary fix was tested offline.
- The evaluation launcher gates model fetches for all three configurations.
  Tool shells and unrelated HTTP clients are outside that boundary. The
  transport ledger and plugin ledger cover overlapping requests. Never sum
  them as spending. Paid-price inputs are unavailable. Pi-normalized zeroes
  alone cannot establish misses.
- Selection used one development task and an amended tie rule before the
  held-out freeze. Rules has no demonstrated superiority. A's strongest-model
  designation follows the configured tier. Free access and provider quotas
  prevented a clean quality comparison.
- Original interim bytes and local commit proof are verified. Official upload
  identity remains unconfirmed. The three negative event labels are manual
  judgments about the observed runs, with limited visibility into billing.
