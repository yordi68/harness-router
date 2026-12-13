# Held-out results

A pins GPT-5.4 mini at default effort. B pins Gemini 3.1 Flash-Lite at default effort. Best uses rules.

Task order for outcomes and wall times: nesquena__hermes-webui-330_interface, pyinfra-dev__pyinfra-1679_interface, copier-org__copier-2646, olofk__fusesoc-776_interface, sigma67__ytmusicapi-909_interface.

| Condition | Passed/total | Paid $/pass (cached / uncached / output) | Catalog estimate $/pass | Coding cache hit | Median coding LLM call ms | Median HTTP attempt ms | Outcome and wall ms (in order) | Routing switches (model / effort) |
|---|---|---|---|---|---|---|---|---|
| A | 3/5 (0 unknown) | unknown / unknown / unknown | 0.224444 | 88.6942% | 5155 | 5100 (0 unmeasured) | failed 266376, passed 151297, passed 369397, passed 419467, failed 294617 | 0 / 0 |
| B | 1/5 (0 unknown) | unknown / unknown / unknown | unknown | unknown | 1748 | 1713 (0 unmeasured) | failed 632176, failed 58302.4, failed 106894, passed 74613, failed 44547.1 | 0 / 0 |
| Best | 1/5 (0 unknown) | unknown / unknown / unknown | unknown | unknown | 1569.5 | 1535.5 (0 unmeasured) | failed 68512.4, failed 57694.8, failed 113825, passed 72641.5, failed 90620.4 | 0 / 0 |

Best failed where A passed: pyinfra-dev__pyinfra-1679_interface, copier-org__copier-2646.
Best outcome unknown where A passed: none.

Paid prices/costs are unknown; catalog estimates and retained allowances are not bills.
Cache hit rate is unknown when any coding call omits a cache counter or usage.
Held-out figures are bound to the verified development selection and frozen runtime.
Coding-call latency uses Pi durations with unique time/model correlation; ambiguous or absent correlations make the full median unknown.
HTTP latency is also pooled across observed attempts, including retries/hosted decisions; unknown attempts are counted separately.

Wall times include setup and provider waits. A short failed run can reflect an early stop.

## Post-freeze Best reruns (not part of the graded result)

The table above remains the official result. These runs used the same five
held-out IDs after the freeze and do not replace or revise the original Best
row. MEMO.md and the project claims rest on the original policy 0.14.0 runs.

| Run | Policy | What changed and why | Passed/total | Evidence |
|---|---|---|---|---|
| Best, after fix (Google/OpenAI) | 0.15.0 | Expanded recognized test commands to include `python3` variants and allowed one early effort increase after two failed tests, or one failed test plus a separate failed edit, write, build or reproducer in the last eight tool calls. The aim was to step up before the three-failure threshold. | 1/5 (olofk only) | [heldout-followup-73b8ca0f24c8](verification/evaluations/heldout-followup-73b8ca0f24c8/Best/collection.json) |
| Best, after fix (OpenAI-mini) | 0.16.0 | Added the OpenAI-only profile: GPT-4o mini at `off`, escalation to GPT-5.4 mini after three new test or tool failures, and a workspace-completion reminder that forces a switch after two text-only endings. This is a new profile, not a tuning change to the frozen Google/OpenAI Best. | 1/5 (olofk only) | [openai-mini-followup-7ee08ff215bc](verification/evaluations/openai-mini-followup-7ee08ff215bc/Best/collection.json) |

Neither rerun improved the pass count; both tied the original 1/5. Their
catalog estimates and paid costs are not directly comparable to the frozen
row, and paid cost remains unknown. The original A, B and Best rows above are
the graded result.
