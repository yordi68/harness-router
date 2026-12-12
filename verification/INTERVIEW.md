# Reading the Rules decisions

Use line 1 of each linked trace. All five were user requests. Rules
advised staying and the policy returned default_floor. Gemini 3.1
Flash-Lite began at minimal effort, which is also the previous setting
in these records. The 94 held-out decisions never changed model or effort.

| Trace | Estimated input / output tokens | Pi-reported input / output | Ordinary catalog estimate USD |
|---|---:|---:|---:|
| [copier-org__copier-2646](../traces/copier-org__copier-2646.jsonl) | 1822 / 1024 | 1716 / 33 | 0.001991500 |
| [nesquena__hermes-webui-330_interface](../traces/nesquena__hermes-webui-330_interface.jsonl) | 1694 / 1024 | 1571 / 46 | 0.001959500 |
| [olofk__fusesoc-776_interface](../traces/olofk__fusesoc-776_interface.jsonl) | 2071 / 1024 | 1915 / 27 | 0.002053750 |
| [pyinfra-dev__pyinfra-1679_interface](../traces/pyinfra-dev__pyinfra-1679_interface.jsonl) | 2309 / 1024 | 2349 / 36 | 0.002113250 |
| [sigma67__ytmusicapi-909_interface](../traces/sigma67__ytmusicapi-909_interface.jsonl) | 2208 / 1024 | 2115 / 20 | 0.002088000 |

Compute the illustrative ordinary estimate as input × $0.25 plus output
× $1.50 per million tokens. Each actual cache-aware next-call forecast is
null because reuse and retention are unverified. The JSONL stays and selected
forecasts contain the detailed assumptions. Reported Pi usage does not
prove an omitted cache counter was zero. Verifier outcomes are independent.

For a real provider change review [the live switch audit](google-openai-live/switch.json).
A read under auth required the higher tier, so GPT-5.4 mini resumed at medium
effort with Pi’s normalized tool history. Pi excluded foreign thinking and
the router reset reuse assumptions on the change. The held-out data cannot
measure the cost or latency of a physical switch.
