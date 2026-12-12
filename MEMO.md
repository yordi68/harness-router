# To Copperline’s VP of Engineering

**Keep routing opt-in for supervised development.** Keep Rules as the
default engine and defer a rollout to all 220 engineers. We have evidence
that routing works across providers. We cannot yet put a reliable dollar
saving on it.

On one development issue, pinned GLM and both routers passed the verifier.
Pinned Gemini failed after a provider error. Clef took 73 seconds and Rules
took 102 seconds. Each routed run had a Google response whose usage the
HTTP guard could not settle. The retained $0.360448 per run is an allowance,
so treating it as spend would distort the comparison. This single issue
cannot predict team-wide performance. Held-out evaluation is in progress.

**What engineers see.** Ordinary work starts on GLM. When a tool touches
an identified auth or payments path, the next request requires Gemini at
medium effort or above. The status explains the switch. Use `/route receipt`
to review model choices, estimated cost and unresolved allowances. Confirm
success with tests. The receipt keeps an engineer’s reported outcome
separate from the independent verifier.

**How to opt out.** Use `/route off` to pin the latest physical model and
effort, subject to the current sensitive-work minimum. Physical selection
bypasses normal router accounting. The evaluation launcher adds a separate
HTTP gate. Before wider use, enforce that boundary in everyday sessions and
reconcile provider usage with paid prices.
