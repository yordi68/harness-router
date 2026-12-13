# Choosing effort for the next call

Historical one-model checks follow. Current physical switching and policy
0.8.0 evidence are documented in MODEL_SWITCHING.md.

The implementation uses Pi 1.8.0's virtual-model extension API. The selected
model is `routed-harness/auto`; the dispatched physical model is fixed by
`config/request-routing.json`. This step changes effort, not physical model.

## Follow one decision

Suppose three recognized test runs failed while physical effort was low.

1. Pi starts preparing the next request and invokes our `route(request, ctx)`.
2. Our callback reads the effective effort from Pi's saved routing state. It
   snapshots the current counters without copying or rewriting conversation.
3. The rules engine sees three new failures and suggests medium.
4. Policy independently checks the configured failure threshold. Even stay
   advice must become an effort increase after three new failures. Policy
   then applies the active model and effort floors.
5. `chooseNextEffort` verifies that the result is supported. Unsupported
   choices, unresolved floors, or a needed physical-model change block the
   request instead of silently violating the rule.
6. The callback returns `{ model, thinkingLevel: "medium", state }` to Pi.
   Pi stores the state, then dispatches that physical model and effort.
7. The fresh failure windows are zero. New tool results build new evidence.
   Response metadata and usage are recorded separately from the decision.

The returned effort is per-request. It does not call `pi.setThinkingLevel`
on every turn or change the virtual selection to pretend it is physical.
Pi's UI may show a low virtual selection beside medium physical dispatch.

## Real Pi checks without inference

Run `python3 verification/offline-boundary-check.py`. It loads our extension
in the existing Pi 1.8.0 image with a scripted provider, no credentials, and
Docker networking disabled. Actual Pi tools run inside a temporary folder.
The fake provider identifies itself as test transport; its data cannot be
used as model-quality, provider-token, or cost evidence.

| Request | Previous result | Ordinary effort | Sensitive-case effort |
| --- | --- | --- | --- |
| 1 | No result | low | low |
| 2 | First test failure | low | low |
| 3 | Second test failure | low | low |
| 4 | Third test failure | medium | medium |
| 5 | Tests pass: clean turn 1 | medium | medium |
| 6 | Read succeeds: clean turn 2 | medium | medium |
| 7 | Read succeeds: clean turn 3 | low | medium |

In the sensitive case, request 5 asks to read `auth/note.txt`. The floor is
raised when that tool call is observed. At request 7 the engine suggests
low, but policy keeps medium. The reading request itself was already medium;
we do not claim the floor applied before that path was first observed.

The provider callback records the effort Pi actually passes to it. This
proves dispatch at the real request boundary, rather than only computing a
recommendation. Logs are `offline-boundary-ordinary.jsonl` and
`offline-boundary-sensitive.jsonl`. Both runs also check `/route off` pins
the physical model at the effective effort, and `/route on` selects the
virtual model without starting another provider call.

The first integration run exposed an earlier bug: our mock tool-end event
included command arguments, but real Pi's tool-end event does not. We now
capture commands on tool start and join them to outcomes by tool-call ID.
The mocked event shape was corrected. Strict checking against Pi's actual
types and both real-Pi runs now pass.

## Limits

The earlier live test in `LIVE_CHECK.md` was explicit effort selection while
idle. A later single automatic live call verified the callback staying at
low effort; its exact-response check failed. See `AUTOMATIC_LIVE_CHECK.md`.
Escalation and cooldown remain verified with scripted responses only. Cache
behavior, switching cost, quotas, billing, model strength, Harbor, and
held-out accuracy are not established here.

The callback records custom Pi session entries for request decisions and
normal agent responses. Export to final decision JSONL, task outcomes,
complete receipts, and direct-call usage matching remain incomplete.

## Policy escalation update (11 December 2026)

Policy 0.4.0 independently forces escalation from the observed failure windows.
Unit checks cover engine stay/downgrade advice, fresh windows, configurable
thresholds, maximum effort, unknown capabilities and sensitive-floor priority.
All 56 unit checks passed. Both real-Pi offline scenarios above were rerun
successfully after this change, with the same effort sequences. The scripted
provider does not establish live escalation or model quality.


## Early escalation and budget gate (policy 0.5.0)

The user authorized early engine escalation subject to model and budget
limits and selected a USD 0.50 task ceiling at published rates. The boundary
accepts an engine callback; unit cases exercise an engine recommending a
model change before any failures, while policy increases effort first.
Mandatory escalation still applies at three failures even with early advice
disabled, but neither mandatory nor early advice can waive the allowlist,
budget gate or sensitive-work floors. The default rules engine still waits
for its failure threshold; no second engine has been implemented.

Checks after this change: 66 unit tests passed; strict TypeScript checking
against Pi 1.8.0 passed; both existing real-Pi offline scenarios passed with
the original effort sequences shown above. The offline provider has zero
catalog prices; it does not establish live budget accuracy. Unit checks cover
nonzero reservation/usage arithmetic, budget exhaustion, malformed/legacy
ledgers, restoration across reloads and unlisted models. No Harbor job or
live provider call was started for this change.

Budget reservations and settlements are custom session entries. See POLICY.md
for the conservative full-capacity reservation, uncorrelated direct calls,
errors, all-branch accounting and physical-selection bypass limitation. A
paused/over-budget shared task records a physical-selection warning entry, but
manual physical selection is not blocked.


## Clef-flash engine wiring (policy 0.6.0)

79 unit tests and strict TypeScript checking passed. Both original rules
scenarios passed unchanged. Both new scripted-Clef scenarios passed using:

```sh
python3 verification/offline-boundary-check.py --clef-fixture
```

The fixture overrides fetch only in a network-disabled Docker container,
uses dummy Cloudflare credentials, and returns one fixed decision at 0.95
escalation probability. Actual Pi receives efforts medium, medium, medium,
high, high, high, medium in both ordinary and sensitive cases. The first
increase happens before failures; the next requires three new failures.
Exactly one fake Cloudflare consultation occurred in each run. Logs are
offline-clef-boundary-ordinary.jsonl and offline-clef-boundary-sensitive.jsonl.
These fixture outputs do not measure provider/model quality or paid cost.

One separate Clef-only live request validated real authentication and the
response schema, returning low-to-medium advice on synthetic concurrency
work. Metadata is in clef-live-check.json. That check made no coding request,
no automatic retry, and no Harbor run. It does not establish that the advice
was useful or that a live coding model received the recommended effort.

The shared interface is decision-engine.ts. Both results pass through
applyRouteAdvice, independent policy floors/escalation and the same dispatch
limits. Rules confidence is null; Clef confidence is preserved but unvalidated
on our domain. Engine failures and selection/pause state are session entries.
Full end-of-task JSONL export and receipts remain incomplete.

## Independent step-down safeguard (policy 0.7.0)

Checked 11 December 2026: 91 unit tests passed. Strict TypeScript checking
against the installed Pi 1.8.0 types passed in the existing Docker image with
networking disabled. Both rules scenarios and both scripted-Clef scenarios
passed with the same effort sequences above. Their four offline JSONL logs
were refreshed. No live provider request, Harbor job or image build was run.

The observer now supplies latestTestPassed explicitly in the policy/engine
signal snapshot. The configured cooldown.successfulTurnsBeforeStepDown is 3
and reaches both engine adapters and the status preview. Policy independently
rejects engine-requested decreases before that threshold, without fresh
passing tests, or with outstanding failure-window evidence. It selects one
lower supported effort itself and applies sensitive floors last. Eligibility
permits a requested decrease; it does not override engine stay/escalate advice
to force a decrease. Original engine advice remains separate in the record.

Unit checks include an overeager engine requesting high to minimal: dispatch
stays high without recovery evidence and chooses medium once eligible. Other
checks cover stale/failed/missing test evidence; malformed/missing turn counts;
a configurable success threshold in policy and both engines; unresolved
capabilities; the minimum effort; a prohibited model downgrade; disguised
lower effort targets; failure escalation priority; and sensitive floors.
Existing observer tests cover edit/write invalidation, fresh test recovery,
unsuccessful turns, and successful-turn reset after an effort change.

Reproduce the checks:

```sh
node --experimental-strip-types --test test/consolidated.test.mjs
python3 verification/offline-boundary-check.py
python3 verification/offline-boundary-check.py --clef-fixture
docker run --rm --network none \
  -v "$PWD/src:/workspace/src:ro" \
  -v "$PWD/verification:/workspace/verification:ro" \
  --entrypoint sh trp2-routed-harness-dev:0.1.0 -c \
  'cd /workspace && ./node_modules/.bin/tsc --noEmit --strict --skipLibCheck --target ES2022 --module ESNext --moduleResolution bundler --allowImportingTsExtensions src/index.ts verification/offline-provider.ts verification/offline-clef-fetch.ts verification/live-observer.ts'
```

These checks establish the safeguard and request-boundary behavior with
scripted providers. They do not establish routing quality or cache savings.
Observer coverage limits remain documented in POLICY.md and KNOWN_GAPS.md.
