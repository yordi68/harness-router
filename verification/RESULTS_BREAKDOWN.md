# Per-task catalog breakdown

Derived from the frozen Google/OpenAI held-out collection. Prices are the
published catalog rates in `config/google-openai.json`; these are estimates,
not provider bills. `input` excludes cache reads. `cache hit` is
`cacheRead / (input + cacheRead)` from Pi-normalized provider counters. A provider that
omits a counter is not distinguishable from a zero counter.

| Condition | Task | Outcome | Uncached input | Cached input | Output | Cache hit | Cached $ | Uncached $ | Output $ | Total $ |
|---|---|---|---:|---:|---:|---:|---:|---:|---:|---:|
| A | nesquena__hermes-webui-330_interface | failed | 50,396 | 667,776 | 17,090 | 92.9827% | 0.05008320 | 0.03779700 | 0.07690500 | 0.16478520 |
| A | pyinfra-dev__pyinfra-1679_interface | passed | 26,842 | 227,072 | 6,072 | 89.4287% | 0.01703040 | 0.02013150 | 0.02732400 | 0.06448590 |
| A | copier-org__copier-2646 | passed | 31,327 | 366,208 | 7,114 | 92.1197% | 0.02746560 | 0.02349525 | 0.03201300 | 0.08297385 |
| A | olofk__fusesoc-776_interface | passed | 80,821 | 878,208 | 11,133 | 91.5726% | 0.06586560 | 0.06061575 | 0.05009850 | 0.17657985 |
| A | sigma67__ytmusicapi-909_interface | failed | 150,757 | 529,152 | 7,056 | 77.8269% | 0.03968640 | 0.11306775 | 0.03175200 | 0.18450615 |
| B | nesquena__hermes-webui-330_interface | failed | 46,706 | 76,618 | 1,515 | 62.1274% | 0.00191545 | 0.01167650 | 0.00227250 | 0.01586445 |
| B | pyinfra-dev__pyinfra-1679_interface | failed | 34,543 | 10,101 | 1,367 | 22.6257% | 0.00025253 | 0.00863575 | 0.00205050 | 0.01093877 |
| B | copier-org__copier-2646 | failed | 53,106 | 48,501 | 1,706 | 47.7339% | 0.00121253 | 0.01327650 | 0.00255900 | 0.01704803 |
| B | olofk__fusesoc-776_interface | passed | 31,534 | 16,299 | 2,178 | 34.0748% | 0.00040748 | 0.00788350 | 0.00326700 | 0.01155797 |
| B | sigma67__ytmusicapi-909_interface | failed | 31,390 | 46,894 | 1,678 | 59.9024% | 0.00117235 | 0.00784750 | 0.00251700 | 0.01153685 |
| Best | nesquena__hermes-webui-330_interface | failed | 71,666 | 26,101 | 773 | 26.6971% | 0.00065253 | 0.01791650 | 0.00115950 | 0.01972853 |
| Best | pyinfra-dev__pyinfra-1679_interface | failed | 56,636 | 40,049 | 614 | 41.4221% | 0.00100123 | 0.01415900 | 0.00092100 | 0.01608123 |
| Best | copier-org__copier-2646 | failed | 58,575 | 183,076 | 1,210 | 75.7605% | 0.00457690 | 0.01464375 | 0.00181500 | 0.02103565 |
| Best | olofk__fusesoc-776_interface | passed | 42,970 | 56,333 | 1,785 | 56.7284% | 0.00140832 | 0.01074250 | 0.00267750 | 0.01482832 |
| Best | sigma67__ytmusicapi-909_interface | failed | 119,274 | 217,983 | 3,448 | 64.6341% | 0.00544958 | 0.02981850 | 0.00517200 | 0.04044008 |

## Totals

| Condition | Passed | Uncached input | Cached input | Output | Cache hit | Cached $ | Uncached $ | Output $ | Total $ | Reported $ |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| A | 3/5 | 340,143 | 2,668,416 | 48,465 | 88.6942% | 0.20013120 | 0.25510725 | 0.21809250 | 0.67333095 | 0.67333095 |
| B | 1/5 | 197,279 | 198,413 | 8,444 | 50.1433% | 0.00496032 | 0.04931975 | 0.01266600 | 0.06694607 | 0.06694607 |
| Best | 1/5 | 349,121 | 523,542 | 7,830 | 59.9936% | 0.01308855 | 0.08728025 | 0.01174500 | 0.11211380 | 0.11211380 |

Paid provider cost is not available for any row; `paidCostUsd` is null in the JSON.
The values above are catalog estimates, not provider bills.
