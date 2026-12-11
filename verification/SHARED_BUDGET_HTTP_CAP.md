# Shared task budgets and real-Pi HTTP caps

11 December 2026. Pi 1.8.0. All new provider checks were offline, with
network-disabled containers, dummy credentials and no Harbor/image builds.
Live work remains paused, including an unconditional stop in pool-live-check.py
before creating a Docker process. Previous live failures are preserved.

## Shared budget across sessions

Routed dispatch now requires both ROUTER_TASK_ID and ROUTER_BUDGET_DIR. There is
no session-only fallback for dispatch. Sessions working on the same task must
use the same explicit task ID and persistent local filesystem directory.
Supported Compose launches use the stable task ID `workspace` by default and
bind `.cache/router-budgets` at `/budget-store`. A new Pi session/container does
not create a new allowance. Set a different ID only for an actual new task.
Direct Pi launches must supply both settings themselves. The directory must
be writable by Pi's runtime user and persisted across container deletion. The
actual Compose bind mount passed an offline runtime-user write probe here.

src/routing/shared-budget.ts stores one versioned JSON ledger per hashed task
ID. All participating writers use an exclusive directory lock, a private
0600 temporary file, fsync, atomic rename and directory fsync. Read/modify/write
transactions serialize independent processes. A busy/stale lock, invalid
ledger, changed limits, or a ledger disappearing from an initialized writer
fails closed. Locks are not broken automatically. Filesystem deletion or a
changed task ID/storage directory is outside this trust boundary; do not
remove ledgers to make work fit. Use a local filesystem with these atomicity
semantics, not independent copies or unverified network filesystems.

Coding and hosted Clef reservations enter this ledger before dispatch. The
coding reservation commits before recording an unblocked local decision, so
a session racing with another cannot dispatch on an obsolete budget read.
Only successful correlated coding usage or validated Clef usage can settle
an allowance. Failures, aborts, direct calls without response correlation,
and crashes keep their allowances. Settlements are monotonic/idempotent;
replaying old session history cannot reduce recorded spending. Imported
history may reveal prior overspend; it is recorded and blocks new work.
Session history is reconciled before each routing gate, not just at startup.

Exported receipts keep the existing session accounting and add `sharedBudget`
with the task-wide used/retained estimates and limit. A shared-budget event
also appears in events.jsonl. These are estimates, not provider bills.

This enforces routed coding/direct calls and hosted decisions through this
plugin. Physical-model selection that bypasses the virtual router remains a
known production gap; this change does not claim a universal provider firewall.
Such a selection records a warning entry when the shared task is paused or over
its estimate, but it is not blocked.

## HTTP cap across Pi processes

The explicit pool-check guard now uses a separate persistent ledger under
`TASK_ID:http` in the same directory. Its three admitted HTTP requests and
rounded-up full-capacity allowances survive session/process restarts. The
HTTP ledger conservatively retains each admitted allowance regardless of the
response; it is not added to the router ledger as a second charge. These are
two independent upper-bound gates over the same work. The guard reserves and
increments atomically before calling the captured transport, including failed
requests and SDK retries. Settling a budget never resets its request count.

It installs after Pi replaces fetch during startup. Reinstallation is
idempotent and cannot capture itself recursively or reset the persistent count.
The guard requires shared task/storage configuration. Existing allowlisted
provider/model, body-size, 2,048 output-token, duplicate-request and retry-header
checks remain. This guard is explicit verification instrumentation, not
implicitly installed in every production Pi session.

`shared-budget-offline-check.py` tests four independent Pi containers using a
shared synthetic filesystem store, always with `--network none`:

1. Budget session 1: GLM succeeds; synthetic Google HTTP 400 retains $0.360448.
2. Budget session 2: the persisted sensitive floor requires Google and its
   allowance does not fit. The shared gate rejects dispatch before any HTTP
   call. The combined estimate stays $0.3604885465, below $0.50, including the
   earlier unresolved allowance.
3. HTTP session 1: actual Pi provider serialization and SDK call the installed
   guard. Its captured test transport forwards admitted requests to a loopback
   HTTP server. Exactly three HTTP requests reach that server. The fourth is
   denied with http_request_limit before the transport/server sees it.
4. HTTP session 2: a fresh Pi process uses the same task/store. Its first HTTP
   attempt is denied; zero requests reach its loopback server. The shared HTTP
   ledger still contains exactly three requests and $0.183 retained allowances.

The test-only loopback forwarder is installed before the guard. The actual
network-disabled container can reach its loopback server but no outside
provider. Source/config mounts are read-only, and no .env or credential volume
is loaded. Saved observations are synthetic evidence, not live success.

Evidence: shared-budget-offline-check.json and the four
shared-{budget,http}-offline-session-{1,2}.jsonl files. The loopback server's
request count is independent of the guard's audit, closing the earlier gap
where an unused guard falsely recorded zero attempts.

## Previous live allowances

Both original pool-check event ledgers were imported idempotently into the
persistent `pool-live-check` task using scripts/import-task-budget.mjs. The
combined used estimate remains $0.720991893, including $0.720896 retained
allowances. This historical overrun was preserved, not forgiven or settled.
It blocks future routed work for that task. No historical HTTP count was
invented; those original HTTP counts remain unknown. The pool live driver
also remains explicitly paused before Docker starts.

```sh
node --experimental-strip-types scripts/import-task-budget.mjs \
  --directory "$PWD/.cache/router-budgets" --task pool-live-check \
  verification/pool-live-8983ed5658/events.jsonl \
  verification/pool-live-ca75998010/events.jsonl
```

The migration summary is shared-budget-migration.json. The ledger itself is
private local state in ignored .cache, not a submission artifact.

## Regression checks

154 tests pass (153 unit tests plus the HTTP-guard test). New cases cover
cross-session failed/settled allowances, exact fits, idempotent migration and
settlements, corruption, lost files, changed limits, stale locks, independent
process races, persistent HTTP counts, and refusal of unconfigured dispatch.
Strict Pi type checking and Python syntax checks pass. Existing scripted Clef
ordinary/sensitive switching plus receipt exports and both Google signature
regression controls also pass with the required shared-task settings.

```sh
node --experimental-strip-types --test test/*.test.mjs verification/pool-live-guard.test.mjs
python3 verification/shared-budget-offline-check.py
python3 verification/google-tool-continuation-offline-check.py
python3 verification/offline-boundary-check.py --switching-fixture --clef-fixture --reporting-fixture
```
