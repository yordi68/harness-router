# Written-spec sub-task routing

Checked 11 December 2026. Pi 1.8.0, policy 0.9.0. No live provider calls,
SWE rebench tasks, Harbor jobs or image builds were run.

## Runtime contract

The `route_subtask` tool routes read-only analysis and proposed patches to a
fresh Pi process. It accepts version 1 JSON with an objective, acceptanceCriteria,
files and facts. It does not accept a model, effort, budget, history or prompt
replacement. The schema and runtime validator reject extra controls. Specs
are limited to 8,192 UTF-8 bytes. Files must already exist within the working
tree; escapes, symlinks outside it and credential/config stores are excluded.

Only the written spec becomes the child user message. The child uses a fixed
short instruction, Pi's standard read tool and the listed file contents it
chooses to read. No parent history, parent system prompt, task-excerpt cache,
reasoning blocks, project context files, skills, MCP or template discovery
is copied. Child inputs/outputs are not secretly merged into parent history:
the parent receives the explicit tool result, including evidence paths.
The model may submit a proposed patch as text; child edits and test execution
are intentionally unavailable. Acceptance criteria remain unverified until
the parent or an independent verifier checks them.

The child runs in the same already-isolated container and working directory.
It inherits the parent's provider credentials through its process environment,
not through its prompt or spec. Read permissions are further narrowed to the
spec's real paths. This tool is not a new OS sandbox and does not broaden the
container's permissions. New tool invocations cannot recurse: the tool is not
registered in the child and the child loadout enables only `read`.

The same ROUTER_TASK_ID, ROUTER_BUDGET_DIR and policy apply. Child coding and
hosted decision calls reserve against the same persistent task ledger as the
parent. The selected engine is carried across; engine advice cannot weaken
policy floors. A parent sensitive-work marker or a sensitive file in the
spec forces the child to the higher tier and at least medium effort. Declaring
a sensitive sub-task also raises the parent's sticky floor before launching.
`/route off` prevents new sub-task delegations until routing is enabled again.

## Limits, cost and evidence

The policy allows at most three routed requests per child, 2,048 output tokens
per call, 90 seconds wall time, and no automatic agent retry or compaction.
The child request counter persists under its own child ID. This is a routing
attempt cap, not a claim of a universal HTTP cap. Provider calls still pass
the shared $0.50 catalog-allowance gate. Successful correlated usage settles
normally. Provider errors, aborted/direct/unmatched calls retain allowances.
Cancellation and timeout terminate and reap the child; SIGKILL follows if
SIGTERM does not stop it. A failed child never clears prior shared spending.

Each child directory under the persistent budget store contains spec.json,
a Pi session directory, result.json and a separate exported evidence bundle
with decisions.jsonl, events.jsonl and receipt.json. The parent records the
explicit spec, inherited floor and child result in sub-task events. Child
receipts expose their session costs and a task-wide shared-budget snapshot;
parent costs are not a second charge for the child's calls. A completed child
is labelled `completed_unverified`, never a verified task pass.

Automatic exports are now enabled in config/reporting.json. Each settled
parent/child agent run exports a new private bundle under the persistent
budget store's evidence directory; explicit `/route export` still works.
Outcomes remain unknown until reported. Sub-task events intentionally contain
the supplied spec/facts and bounded returned answer, which may derive from
allowed file content. They are not a full-conversation export. Treat those
artifacts as private inputs/outputs, even though test fixtures are synthetic.

## Offline evidence

`subtask-offline-check.py` starts actual parent and child Pi processes under
Docker `--network none`, with dummy credentials and synthetic HTTP responses.
A test-only preload preserves its mock fetch through Pi startup in both
processes. It does not modify production transports. The child payload is
checked for the written objective, absence of a parent-history canary,
medium-effort Google selection, output cap and lack of recursive delegation.

- Success: the child reads the fixture, returns its content, and saves its
  own joined trace/receipt. Its two provider calls are in the shared ledger.
- Scope violation: an unlisted file read is blocked; the child is labelled
  failed/paused and does not receive the unlisted contents.
- Quota: one synthetic Google 429 yields no retry, retains the full $0.360448
  allowance and leaves the shared task within the ceiling. The parent cannot
  bypass that retained reservation with another required higher-tier call.
- Request cap: three child provider calls complete; the fourth routed request
  is blocked before provider transport and appears as a blocked child decision.

`subtask-offline-check.json` and subtask-fixtures/ contain synthetic specs,
parent/child traces, receipts and bounded result events. Development evidence
is never added to RESULTS.md. Unit tests additionally cover malformed/large
specs, path/credential-store escapes, cancellation before launch, timeouts
with process cleanup, policy-limit validation and an exhausted parent budget.

```sh
node --experimental-strip-types --test test/*.test.mjs verification/pool-live-guard.test.mjs
python3 verification/subtask-offline-check.py
```

This proves orchestration and policy/accounting boundaries, not live provider
availability, coding quality, task success or savings.
