# Reading the Rules decisions

These are the first Best decision on each frozen held-out task. All 94 Best
decisions stayed on Gemini 3.1 Flash-Lite at minimal effort. Rules advised
staying and the policy returned `default_floor`; no failed test, failed tool
streak or sensitive-path marker was present at the first request. `Stay reserve`
is the full-capacity catalog allowance, not a bill. `Actual` is the settled
catalog estimate for the correlated response. `GPT same tokens` prices the same
reported tokens at GPT-5.4 mini rates.

| Task | Decision | Model / effort | Rule | Stay reserve | Actual | GPT same tokens | Outcome |
|---|---|---|---:|---:|---:|---:|---|
| copier-org__copier-2646 | `4a112d7b` | Gemini 3.1 Flash-Lite / minimal | default_floor | 0.360448 | 0.00047850 | 0.00143550 | failed |
| nesquena__hermes-webui-330_interface | `f98341f5` | Gemini 3.1 Flash-Lite / minimal | default_floor | 0.360448 | 0.00046175 | 0.00138525 | failed |
| olofk__fusesoc-776_interface | `2c253874` | Gemini 3.1 Flash-Lite / minimal | default_floor | 0.360448 | 0.00051925 | 0.00155775 | passed |
| pyinfra-dev__pyinfra-1679_interface | `8ad74f81` | Gemini 3.1 Flash-Lite / minimal | default_floor | 0.360448 | 0.00064125 | 0.00192375 | failed |
| sigma67__ytmusicapi-909_interface | `1968224d` | Gemini 3.1 Flash-Lite / minimal | default_floor | 0.360448 | 0.00055875 | 0.00167625 | failed |

The cache was cold at session start and the cache-aware next-call estimate was
null because reuse and retention could not be bounded. An optional switch was
therefore denied with `cache_lifetime_unknown`. The full-capacity reserve was
$0.360448 for Gemini and $0.373728 for GPT-5.4 mini at medium effort, a
+$0.013280 difference; the same first-call tokens cost about three times more at
GPT rates. A switch pays only if it avoids enough extra turns or a failed pass
to recover that premium.

For a real provider change review [the live switch audit](google-openai-live/switch.json).
A read under auth required the higher tier, so GPT-5.4 mini resumed at medium
effort with Pi’s normalized tool history. Pi excluded foreign thinking and the
router reset reuse assumptions on the change. The held-out data cannot measure
the cost or latency of a physical switch.

The complete 94-row stream is [`traces/decision-economics.jsonl`](traces/decision-economics.jsonl);
the explanatory table and arithmetic are in [`DECISION_ECONOMICS.md`](DECISION_ECONOMICS.md).
