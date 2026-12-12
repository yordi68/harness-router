# Held-out results

A pins Gemini 3.1 Flash-Lite at default effort. B pins GLM-4.7-Flash. Best uses rules.

Task order for outcomes and wall times: nesquena__hermes-webui-330_interface, pyinfra-dev__pyinfra-1679_interface, copier-org__copier-2646, olofk__fusesoc-776_interface, sigma67__ytmusicapi-909_interface.

| Condition | Passed/total | Paid $/pass (cached / uncached / output) | Catalog estimate $/pass | Coding cache hit | Median coding LLM call ms | Median HTTP attempt ms | Outcome and wall ms (in order) | Routing switches (model / effort) |
|---|---|---|---|---|---|---|---|---|
| A | 0/5 (0 unknown) | undefined / undefined / undefined | undefined | unknown | 3659 | 3630 (0 unmeasured) | failed 572109, failed 90201.1, failed 93512.7, failed 36622.3, failed 105558 | 0 / 0 |
| B | 0/5 (0 unknown) | undefined / undefined / undefined | undefined | unknown | 7845.5 | 7791.5 (0 unmeasured) | failed 1.09327e+06, failed 41040.8, failed 80673.8, failed 47273.3, failed 46892.2 | 0 / 0 |
| Best | 0/5 (0 unknown) | undefined / undefined / undefined | undefined | unknown | 7458 | 7381.5 (0 unmeasured) | failed 1.07926e+06, failed 31796.1, failed 75269.1, failed 39046.5, failed 30687.6 | 0 / 0 |

Best failed where A passed: none in the recorded verifier outcomes.
Best outcome unknown where A passed: none.

Paid prices/costs are unknown; catalog estimates and retained allowances are not bills.
Cache hit rate is unknown when any coding call omits a cache counter or usage.
Held-out figures are bound to the verified development selection and frozen runtime.
Coding-call latency uses Pi durations with unique time/model correlation; ambiguous or absent correlations make the full median unknown.
HTTP latency is also pooled across observed attempts, including retries/hosted decisions; unknown attempts are counted separately.

Cost per pass is undefined for any configuration with zero passes.

The three jobs overlapped. Setup and resource contention affect wall times. A short failed run can reflect an early stop.

Best took longer than A on nesquena__hermes-webui-330_interface (+507.15 s), olofk__fusesoc-776_interface (+2.42 s). Wall time includes failed attempts and setup.
