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
