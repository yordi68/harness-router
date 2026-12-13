# Context integrity

## What the frozen held-out traces show

All 94 frozen Best decisions stayed on Gemini 3.1 Flash-Lite at minimal effort.
The traces contain no model switch, no effort change, no `route_subtask` call
and no compaction event. That is a limit of the held-out evidence, not a claim
that the mechanisms are untested.

## What is lost at each boundary

### Parent → written-spec child

The `route_subtask` tool sends only a version-1 written spec: objective,
acceptance criteria, listed files and facts. The child does **not** receive the
parent history, parent system prompt, task excerpt cache, reasoning blocks,
project context files, skills, MCP servers, templates or the parent’s chosen
model/effort. It gets a fixed short instruction, the read tool and the listed
files it chooses to read. Child edits and test execution are unavailable; a
proposed patch is text. The child shares the same task ledger and sensitive
floor. A completed child is labelled `completed_unverified`, never a verified
task pass.

Evidence:

- [`SUBTASK_ROUTING.md`](SUBTASK_ROUTING.md) — runtime contract and limits.
- [`subtask-offline-check.json`](subtask-offline-check.json) — actual parent/child Pi processes, no network, four scenarios pass: success, scope, quota, request cap.
- [`guarded-subtask-check.json`](guarded-subtask-check.json) — same four scenarios through the guarded launcher.
- [`subtask-fixtures/success/`](subtask-fixtures/success/) — parent events, child session events, child result and separate receipts. The parent does not receive the child’s file contents beyond the explicit tool result.
- [`subtask-fixtures/scope/`](subtask-fixtures/scope/) — an unlisted read is blocked; the child is failed/paused.

### Compaction

Pi rebuilds the context from its summary. The router treats that as a cache
reset: the next call is cold, not a continuation of the old cache generation.
The offline check records one real compaction event, warm before, cold after,
summary used in the next request, a two-call allowance and aggregate usage
settled.

Evidence:

- [`compaction-offline-check.json`](compaction-offline-check.json) — real Pi default compaction with synthetic HTTP/cache metadata.
- [`guarded-compaction-check.json`](guarded-compaction-check.json) — same event through the guarded launcher.
- [`compaction-fixture.ts`](compaction-fixture.ts) — fixture and expected entries.

### Physical model or effort switch

A physical model change drops foreign thinking blocks. Pi retains and normalizes
tool history; the router resets cache reuse assumptions and records the new
model/effort. The live switch audit shows one required auth-path switch from
Gemini to GPT-5.4 mini at medium effort.

Evidence:

- [`google-openai-live/switch.json`](google-openai-live/switch.json) — live switch audit.
- [`GOOGLE_TOOL_CONTINUATION.md`](GOOGLE_TOOL_CONTINUATION.md) — tool-continuation contract and fixtures.

## What is not verified

The frozen held-out runs did not use sub-task routing or compaction. The
evidence above is offline/development evidence and is not presented as a
held-out result. **Live child quality is not measured**: the checks verify
scope, the shared ledger, quota handling and the request cap, not whether a
child answer is good. The held-out result remains the original A/B/Best table
in [`RESULTS.md`](../RESULTS.md); no post-freeze run is mixed into it.
