# Google and OpenAI live development checks

The Pi 1.8.0 read-tool check made exactly two admitted provider requests.
Gemini 3.1 Flash-Lite requested the read at minimal effort. GPT-5.4 mini
continued at medium effort and returned `SWITCH_OK_84`. Both HTTP responses
were 200. The independent ledger settled $0.000330 in catalog estimates.
See [the switch audit](switch.json).

Harbor 0.28.0 then ran one Best trial on `ASPP__pelita-875`. All 10 tests
passed and the independent verifier gave reward 1. The run made eight
Gemini requests and no physical model switch. One response reported 1,989
cached input tokens. Access-specific cache pricing was unknown, so the
ledger retained its $0.360448 allowance. The seven settled calls totalled
$0.00530975. See [the Harbor collection](../evaluations/development-50a9e44177c2/Best/collection.json).

The switch used the $0.50 estimated ceiling and a two-request limit. The
Harbor snapshot used the remaining $0.499670 ceiling. The ledgers total
$0.36608775 in commitments, including retained allowances, with $0.00563975
settled at catalog rates across the two runs. These figures do not establish
actual account charges. Temporary credential volumes were removed.

The Harbor plan was prepared with:

```sh
python3 eval/run_evaluation.py prepare --task-list eval/DEVELOPMENT_TASKS.md --task-root .cache/harbor-dev --purpose development --model-pool google-openai --estimated-task-limit 0.49967 --output .cache/evaluation/google-openai-live-dev-01
```

The launch used `ROUTER_ALLOW_OPENAI_API=1` and `--configuration Best`.
The original held-out comparison remains reproducible through
`python3 scripts/verify_submission.py`.
