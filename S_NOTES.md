# Study notes — how this project works

Use short words. Use short sentences. One idea per sentence.
Check each claim against the code. A claim the code does not support is your claim.

`docs/summary.md` describes an older, different project. `README.md`, lines 3 to 5,
says it is not evidence for this rebuild. The tutorials in `docs/` describe a
reference build with other models and real cache switching. Those numbers are not ours.

## 1. The goal

Build a router inside Pi. It picks a model and an effort before each LLM call.
It shows the engineer what it did. The engineer can turn it off.
Read `docs/guide.md`, lines 2 to 8.

## 2. Pi works. We give advice.

Pi is the host. Pi runs the agent loop. Pi keeps the chat history.
Pi holds the model list. Pi sends the request to the provider.
Pi reads the answer. Pi runs the tools.

Our code is a Pi extension. It does not run the loop.
It does not write the prompt. It does not call the provider.

Our code registers one virtual model. Its name is `routed-harness/auto`.
When a user selects it, Pi calls our `route` function before each request.
Our function returns a physical model. It returns an effort.
Pi uses both for that call.

Check: `src/index.ts`, `pi.registerVirtualModel` and the `return { model,
thinkingLevel, state }` block inside `route`. The retry boundary check runs
before the engine, so a retry storm stops before dispatch.

Loading the extension does not turn routing on. The user must select
`routed-harness/auto` or run `/route on`.
Selecting a physical model skips our function.

## 3. The parts

| File | Job |
|---|---|
| `src/index.ts` | Joins all parts. Reads config. Keeps signals. Joins answer to decision. |
| `rules-engine.ts` | Engine one. Uses counters only. Calls no model. |
| `clef-engine.ts` | Engine two. Calls Cloudflare Clef. Clef gives advice only. |
| `run-engine.ts` | Picks the engine. Pays for a Clef call from the budget. |
| `policy.ts` | Makes the rules. Advice is not enough. A floor can only go up. |
| `model-selection.ts` | Picks the physical model and the effort. |
| `dispatch-limits.ts` | Checks the allowlist and the 0.50 USD task ceiling. |
| `budget.ts` | Reserves money before a call. Settles the sum after the call. |
| `cache.ts` | Keeps cache notes. Prices a stay and a switch. Does not allow a call. |
| `config/*.json` | The written rules. We read them once, at load. |

`pi.appendEntry` writes to the session log. The log holds decisions, money
and markers. Later turns read the log.

## 4. Three ways the parts talk

1. Pi calls `route`. We return a model and an effort. Pi carries our `state`
   to the next call. This serves the current request.
2. Pi sends events. We read tool results, turns and messages. We count failures.
   We record the token use.
3. We write session entries. Later turns read them. A marker or a money
   reserve can live past a reload.

`pendingDecisionId` joins an answer to the decision that caused it.
See the `message_end` handler in `src/index.ts`.

Pi also gives us write tools. `pi.setModel` and `pi.setThinkingLevel` serve
`/route on` and `/route off`.

## 5. One call, step by step

Read `route` in `index.ts`.

1. Pi calls `route`. If the call is for internal work, we reset
   the cache. We do not ask an engine. We do not use failure signals.
   An aborted run or an exhausted retry chain stops here.
2. We find the current model. We read our saved `state`, then `previous`,
   then the config. If it is not in the pool, we stop.
3. We read the current effort. We trust our saved effort if Pi did not
   change the setting.
4. We build the candidate list. We ask Pi which models are ready.
   Config can remove efforts. It cannot add them.
5. An engine gives advice. The advice is `stay`, `step_up` or `step_down`.
6. Policy makes the legal choice. Three failures force `step_up`.
   A sensitive path raises a floor. A floor can only go up.
7. We check the allowlist and the money. `used + next reserve` must not
   pass 0.50 USD.
8. `model-selection.ts` picks the model. A switch can only go to a higher
   tier. If none pass, we stop.
9. We price stay and switch. Unknown cache economics deny discretionary
   switches. Mandatory floors/failures can still require a switch, but never
   outside the budget.
10. We write the decision record. We reserve the money.
11. We return the model and the effort to Pi. Pi sends the request.

We do not rewrite the prompt, the history, the tools or the wire payload.

## 6. The answer path

`message_end` runs when Pi gets an answer.
It settles the money from reported use. It records cache tokens.
It writes a response record. The record says the cost is a catalog
estimate, not a bill. A successful message also resets the provider-attempt
counter for the next request.

## 7. Engines

Both engines take the same input. Both give the same result.
So we can swap them. No policy edit is needed.

`rules` uses counters. It calls no model. Its confidence is null.
Null means we did not measure it. It is not a probability.

`clef-flash` calls Cloudflare Clef. It sends a short text from the first
and last user messages. It sends counters and effort.
It must not lower effort. It must not pick a provider.
We check every answer. A bad answer stops the call.
It can ask for an early step up only when its value is 0.80 or more.

`run-engine.ts` picks the engine. When the failure rules already decide,
it skips Clef. This is a planned skip. It is not a repair after a fault.
A real fault stops the engine. There is no retry.
There is no silent switch to rules. The stop stays after a reload.
The user clears it with `/route engine rules`.

Swap the engine with `config/decision-engine.json`.
Or use `/route engine rules` and `/route engine clef-flash`.

## 8. Policy order

Read `evaluatePolicy` in `policy.ts`. Policy makes the choice.
Engine advice is only advice.

### 1. Failure escalation

- **Three new test failures:** Not allowed to stay. The policy steps up.
- **Three new tool failures:** Not allowed to stay. The policy steps up.
- **Fewer than three new failures:** The policy does not force escalation.
- **Failure in one window:** It does not count again after an effort increase.
  The policy starts a new effort window.

**Allowed:**

- Raise effort by one supported step on the same model.
- Move to a higher-tier model when the current model is already at maximum effort.

**Not allowed:**

- Let engine advice cancel repeated failures.
- Lower effort while the failure threshold is active.
- Lower the model tier.

### 2. Early escalation

- **Engine asks for an early step up:** Allowed only if early escalation is enabled.
- **Early escalation lock is off:** The request can be allowed.
- **Early escalation lock is on:** Not allowed to ask for another early step up.
- **Mandatory failure threshold is reached:** The failure rule wins. It does not
  need an early escalation lock.

One step up sets `earlyEscalationAvailable` to false.
Sensitive floors still apply after the lock.

### 3. Effort decrease

A decrease needs all of these:

- Three consecutive successful turns.
- A fresh passing recognized test.
- No open test failures.
- No open tool failures.

**Allowed:**

- **High → medium:** Allowed if all cooldown conditions pass.
  Medium is the sensitive minimum only when sensitive work is active.
- **Medium → minimal:** Allowed on the normal non-sensitive path if all
  cooldown conditions pass.
- **One step down:** Allowed only to the next lower supported effort.

**Not allowed:**

- **Medium → low during sensitive work:** Medium is the floor.
  The effort stays at medium or returns to medium.
- **High → low during sensitive work:** It cannot skip medium.
- **Decrease when cooldown is not ready:** It stays at the current effort.
- **Decrease at the model minimum:** It stays at the model minimum.
- **Decrease by changing model:** A cooldown step never lowers the model tier.

The cooldown step stays on the current model.
It never lowers the model.

### 4. Sensitive floor

A tool path containing `payments` or `auth` sets the sensitive marker.
The marker stays for the rest of the task.

The sensitive floor requires:

- The higher model tier.
- At least medium effort.

**Allowed transitions:**

- **Economy → higher:** Allowed for sensitive work.
- **Low → medium:** Allowed. Medium meets the floor.
- **Medium → high:** Allowed if the normal escalation or engine rule allows it.
- **High → medium:** Allowed if all normal step-down cooldown conditions pass.

**Not allowed transitions:**

- **Higher → economy:** The higher tier cannot be lowered.
- **Medium → low:** Low is below the medium effort floor.
- **High → low:** Low is below the medium effort floor.
- **Sensitive effort below medium:** The policy raises it to medium.

If the current model has no supported effort at or above medium:

- The policy requests a model change.
- The task cannot continue on that model at a lower effort.

The sensitive floor comes after failure escalation and cooldown.
It can raise a choice.
It does not let advice lower the choice.

### 5. Conflict order

The policy applies rules in this order:

1. Failure escalation or early escalation.
2. Cooldown step down.
3. Sensitive floor.
4. Dispatch allowlist and task budget.
5. Cache and model switching rules.

**Allowed:**

- A step up wins over a step down.
- A sensitive floor can raise medium to high or move economy to higher.

**Not allowed:**

- A step down wins over an active failure.
- A step down wins over an active sensitive floor.
- Bad task text lowers a tier or skips the sensitive rule.
- Bad task text asks for a lower tier.
- Engine advice bypasses cooldown, budget or the allowlist.

Bad text goes only to the engine.
The sensitive floor comes from a tool path.
The floor cannot read shell text or task text.

### 6. Dispatch gate

Every final choice passes the dispatch gate.

- **Model is in the allowlist:** It can be considered.
- **Model is missing or not allowed:** Not allowed to dispatch.
- **Full estimated allowance plus used money is at or below $0.50:** It can dispatch.
- **Full estimated allowance plus used money is above $0.50:** Not allowed.
  Escalation cannot waive the task ceiling.
- **Usage or price is unknown:** Not allowed to dispatch.

The allowance uses full context capacity plus maximum output capacity.
It is a catalog estimate, not a provider bill.
Budget settlements replace reserves when the task usage is known.
An unsettled call keeps its reserve.

### 7. Model and cache switching

**Mandatory switches:** Allowed if the switch is required by:

- A sensitive floor.
- Three repeated test or tool failures.

Cache forecasts cannot deny a mandatory switch.
The independent budget and allowlist checks still apply.

**Discretionary switches:** Allowed only if:

- Cache stay cost is known.
- Cache switch cost is known.
- The switch meets the configured cost ratio.
- The switch meets the minimum estimated saving.

**Not allowed discretionary switches:**

- Unknown cache or price data.
- A switch forecast that is more expensive than staying.
- A switch forecast that does not meet the minimum saving.

### 8. Today's model pool

| Model | Effort levels | Tier |
|---|---|---|
| GLM | `off` | Economy |
| Google | `minimal`, `low`, `medium`, `high` | Higher |

**Allowed:**

- Three failures on GLM send the task to Google at `low`.
- Google failures step up one effort at a time.
- Google can move from `low` to `medium` or `medium` to `high`.
- Google can move down only with cooldown and above any floor.

**Not allowed:**

- GLM cannot control or lower effort.
- Google cannot step above `high`.
- At `high`, the policy cannot find a stronger supported effort on that model.
  It can consider a more capable model, if policy and the pool allow it.

## 9. Cache

The KV cache lives in one call. The prompt cache lives between calls.
The provider owns both. Our tracker is the third kind.
It keeps digests, counts and times. It does not copy the prompt.

`reset` starts a new generation. We reset at session start, compaction,
tree move, manual model change and direct calls. So compaction is a
cache reset.

`describe` checks in this order. Support. Last call. Model key.
Generation. Clock. Digest. Effort. Lifetime. Elapsed time. Eligible.
A matching digest is a guess. It is not proof of the same text on the wire.

Our config has no cache prices. It has no cache lifetime. Support is
unknown. So the cache total is null. We do not show a made-up number.

## 10. Two money numbers

`estimates.stayReservedUsd` uses full capacity. The formula is:

```
(context window × input price + max output × output price) / 1 000 000
```

This number can allow a call. It can stop a call.

`cacheComparison` forecasts can now stop optional model switches when
prices/state are unknown or switching makes the next call dearer. Sensitive
floors and repeated failures may override that optional rule, but never budget.

`budget.usedUsd` is the log. An unsettled call keeps its reserve.
All branches count. Sessions with the same ROUTER_TASK_ID now share a
locked persistent ledger in ROUTER_BUDGET_DIR. Missing shared configuration
stops routed dispatch. A bad log stops new calls. Exported receipts show
sharedBudget separately from the current session.

The response number uses real tokens × catalog price. It is not a bill.

GLM reserve: `(131 072 × 0.0605 + 131 072 × 0.4) / 1 000 000 = 0.0604 USD`.
At 0.50 USD, that is about eight full unsettled GLM allowances.
This arithmetic does not explain the earlier Harbor stop: that run used
Google, before the GLM coding pool was configured. See FAILURES.md.

Clef reserve: `24 576 × 0.038 / 1 000 000 = 0.000933888 USD`.

The tutorial shows a switch price with a 60 000 token prefix.
Stay costs 3 000 units. Switch costs 15 000 units.
That is five times more for this call. Our code writes this kind of note.
Optional switches now use the note as a gate: unknown economics or a dearer
next call keeps the current model. Mandatory floors and three failures can
still require a switch, but never outside the budget.

## 11. Read a decision record

The five drawn records come from `routed-harness-decision`.
Read the `routed-harness-decision` append in `src/index.ts`.

The fields are `id`, `policyVersion`, `reason`, `model`, `previousModel`,
`switched`, `cacheComparison`, `estimates`, `considered`, `targetPolicy`,
`previousEffort`, `signals`, `engineAdvice`, `engineResult`,
`policyDecision`, `dispatchLimits`, `budget`, `chosenEffort`, `blocked`,
`providerAttempt`, `maxProviderAttemptsPerDecision` and
`plannedProviderCallsPerAttempt`.

Answer plan:

1. Which model ran, and why. Name `model.provider/model.id` and
   `chosenEffort`. Compare with `previousModel` and `switched`.
   Cite `policyDecision.rule` and `engineResult.advice.reason`.
   If the model changed, cite `considered[].rule` and `targetPolicy`.
2. What staying would cost. Name `estimates.stayReservedUsd`.
   Say it is a full capacity allowance. It is not a bill.
   Do not show a cache number. The cache total is null in our config.
3. What a switch loses. GLM has no effort control. Pi drops the other
   model's thinking blocks. Cache notes become cold.
4. Label each number. Allowance. Forecast. Reported use.

## 12. Gaps we must say

- Cache forecasts gate optional switches. GLM cache metadata remains
  unknown; Google Free Tier caching is unavailable. Two saved live samples
  undercounted input tokens by 15.6%, so estimates are not budget caps.
  Real Pi compaction resets cache evidence and settles its aggregate usage.
- `/route export` joins decisions, events and receipts. Outcomes are
  user-reported; no independent verifier is connected. See verification/REPORTING.md.
- Written-spec child routing is implemented for read-only analysis and proposed
  patches. Live child quality is unverified, and a normal stop is not acceptance.
- Lifecycle state is restored across reload/restart/tree navigation. A bounded
  work-tree digest cannot see shell/external changes that leave files equal.
- Pi-level retries are capped at three provider attempts per decision, each with
  a fresh reserve. Provider/SDK-internal retries and manual physical calls
  remain outside that cap.
- All four development runs are archived. MEMO.md is provisional pending held-out results.
- Sensitive check sees tool `path` values and declared child files only. It
  cannot see shell text or task text. It cannot change the model that made the
  tool call.
- `/route off` skips our function and the money check. Physical selection remains
  a disclosed budget bypass.
- Live GLM generated a valid read-tool call and Pi executed it. The sensitive
  floor selected Google at medium, but its continuation failed with a signature
  error. The repaired adapter passed live with both engines on December 12.
  See verification/guarded-live-switch/ and verification/guarded-live-clef/.
- Quota errors pause with a durable checkpoint and restart-safe resume command.
  There is no automatic reset probe. Live acceptance of the full pause/resume
  path remains unverified.

## 13. Check yourself

1. Why read `state.selectedEffort` and not `request.thinkingLevel`?
   Our saved effort can differ from the Pi setting. The match test tells
   us if Pi changed it.
2. Why does the floor come last? Advice is not trusted. The floor comes
   from a tool path. It can only raise.
3. Clef times out. What happens next? The engine stops. The stop stays
   after reload. The user must select `rules` to clear it.
4. Why stop on `budget_unknown`? An unknown cost cannot meet a ceiling.
5. Why reserve full output capacity? We have no measured token counter.
   The allowance assumes the configured capacities and prices. It cannot guarantee the bill.


Saved-run reporting now has two latency scopes: Pi's coding-call duration and
HTTP attempts, including hosted decisions and retries. Coding durations must
match actual admissions by model/time; copied messages count once and ambiguous
matches stay unknown. Cache counters omitted by a provider also stay unknown.
Paid costs are separate from catalog estimates and retained allowances.

Development selection requires A/B plus rules and Clef on the same non-held-out
tasks and comparable runtime. Quality wins first; complete catalog cost breaks
a tie, then task wall time, then default rules. The record binds raw evidence;
held-out preparation rejects later runtime changes. Both candidates passed ASPP__pelita-875. Both lacked a complete
cost total. Version 2 kept Rules as the default despite Clef finishing faster.
The change followed development and preceded held-out evaluation. Read
verification/EVALUATION_METRICS.md before describing these as measured savings.
