# Routed Harness design

Pi 1.8.0 runs in a container. Policy 0.15.0 starts on Gemini 3.1 Flash-Lite
and escalates to GPT-5.4 mini. Ordinary OpenAI catalog token prices are 3×
the Gemini rates. GPT output is capped at 16,384 tokens. The HTTP gate
reserves the enforced output cap plus full input capacity under the $1
estimated ceiling. The original
Cloudflare/Google profile uses policy 0.12.0 and remains available.

**Engine and policy boundary.** Rules, failure-evidence and hosted Clef
implement the same EngineInput → EngineResult contract. Input contains run
signals, the current model, permitted efforts and a bounded task excerpt.
The two local engines use session signals and report uncalibrated confidence
as null. Failure-evidence may advise an early step-up when two tests fail or
one failed test corroborates a failed tool. Clef records a provider
distribution and is available in the original profile. Policy applies the
mandatory failure threshold, cooldown and sensitive floors independently.
Dispatch rechecks credentials, allowlist, shared budget and switch economics.

**Between calls.** `routed-harness/auto` uses Pi's virtual-model callback before
each routed call. Pi owns its system prompt, tools, history, compaction and
loop. Three new failed tests or tool failures require one supported effort
increase, then a stronger tier at the current model's maximum. In 0.15.0,
the policy can grant one earlier same-model increase when two failed tests,
or a failed test and separate failed work, appear in the last eight tools. A decrease
needs three clean turns with fresh passing tests and is one effort step only.
No model downgrade is permitted. Optional upgrades also need a known next-call
forecast that is no dearer than staying. Mandatory floors/failures may override
that optional cost rule, but never the shared budget. Failure counters, test
freshness, the sensitive floor and quota pauses persist across reload, restart
and tree navigation. A bounded work-tree digest invalidates a stale test pass.

**Retries and boundaries.** Pi retries a failed provider request through the
same callback with reason `retry`. Policy permits at most three provider
attempts per logical decision. Each attempt reserves fresh capacity; the fourth
is blocked before the engine, budget or provider dispatch and logged as a
request-boundary event. Direct compaction attempts share the same bound. An
aborted run also closes the boundary, so the post-abort callback cannot create
an extra decision. Provider/SDK-internal retries remain separate settings and
are not a universal HTTP cap.

**Fresh-context sub-tasks.** `route_subtask` starts another pinned Pi process in
the same container. It receives a bounded written objective, acceptance
criteria, explicit files and known facts, plus a fixed instruction and its own
allowed reads. No parent history/reasoning, project context files, MCP, skills
or templates are copied. It performs read-only analysis or proposes a patch
as text. It shares the task ledger, engine and sensitive floor, and has three
routed attempts, 2,048 output tokens per call and 90 seconds. Each child saves
a spec, session, joined trace, receipt and result. Acceptance is unverified,
not inferred from a normal stop. Delegation is disabled when routing is off.

**Switch costs.** The cache tracker keeps model/effort, time, reset generation,
transcript digests and reported usage. A matching prefix within a configured
lifetime is locally eligible, not proof of a cache hit. Stay/switch forecasts
price estimated input into read/write tokens at configured rates, including
write premiums, and add a common output forecast based on the previous valid
output or 1,024 initial tokens. Output capacity is recorded separately.
Optional switches are denied for unknown economics or excessive next-call
cost. All proposed targets and fired rules remain in the decision record.
Google Free Tier caching is documented unavailable; Cloudflare GLM metadata
remains unknown. Production prices are not replaced with fixture metadata.

Prefix tokens use serialized transcript bytes/4. The two saved live GLM
fixtures estimated 281 vs 333 reported input tokens: both undercounted by 52
(15.6%). They do not justify a universal correction, especially after changing
the tool loadout. Each correlated response now logs forecast error. Budgets
therefore use full advertised capacities at the largest known input/write/read
rate. An atomic persistent ledger keyed by task ID includes all participating
sessions and children. Valid known-price usage settles it; errors and unknown
cache prices retain allowances. Receipts distinguish session and shared totals.

**What context changes lose.** Pi drops thinking blocks from another model
and normalizes cross-provider tool IDs/results. GLM cannot supply a Google
signature. A narrow payload adapter adds Google's imported-history marker only
to matching unsigned GLM tool calls for Gemini 3; native Google signatures and
stored messages stay unchanged. This is a wire compatibility repair, not a
new model-generated signature. Source-model cache tensors are not transferred.
Per-switch records identify these losses and the cache reset generation.

**Compaction.** Pi's own summarizer and context rebuild are retained. A real
network-disabled Pi check warms synthetic local cache evidence, invokes RPC
compact, observes the real compaction event, and confirms the summary appears
in the next request with cold evidence. Pi may make two summary requests per
attempt without the ordinary payload hook. The router reserves both and
settles Pi's aggregate usage on completion; it does not label aggregate timing
as one provider call. Failure retains allowances. Pi-level compaction retries
are bounded by the same attempt policy; SDK-internal retries remain outside it.

**Observability and limits.** Each JSONL decision joins engine input/output,
policy and switch rules, forecasts, price/config snapshots, correlated usage
and outcome. Automatic private exports include receipts and child evidence.
Latency has a recorded 30-second target; it is not a deadline or SLA. Outcomes
are user-reported until independently verified. The pinned-A cost reprices the
same observed tokens; it is not a measured baseline. Tests prove that a mid-run
model choice takes effect on the next call in real Pi with scripted providers.
Live read-tool checks verified GLM-to-Gemini and Gemini-to-GPT continuations. Physical
model selection still bypasses routed accounting; a paused/over-budget task
records a warning but cannot block that selection. Provider/SDK-internal
retries outside the launcher and cross-host portability remain open. See SUBMISSION_STATUS.md and
KNOWN_GAPS.md.

Evidence: verification/{MODEL_SWITCHING,GOOGLE_TOOL_CONTINUATION,
SHARED_BUDGET_HTTP_CAP,SUBTASK_ROUTING,CACHE_SWITCH_POLICY}.md,
verification/lifecycle-offline-check.json, verification/abort-boundary-check.json
and verification/retry-boundary-check.json.
