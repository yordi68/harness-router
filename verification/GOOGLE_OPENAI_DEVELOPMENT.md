# First Google/OpenAI development comparison ($0.50)

All four planned configurations ran the same `ASPP__pelita-875`
task through Pi 1.8.0 and Harbor 0.28.0, with an estimated ceiling of
$0.50 per trial. The verifier gave an independent reward.

| Configuration | Reward | HTTP requests | Settled USD estimate | Retained allowance USD |
|---|---:|---:|---:|---:|
| A · GPT-5.4 mini | 1 | 14 | 0.0197355 | 0 |
| B · Gemini 3.1 Flash-Lite | 0 | 6 | 0.0034155 | 0.360448 |
| Best candidate · Rules | 1 | 7 | 0.005041 | 0.360448 |
| Best candidate · Failure evidence | 1 | 11 | 0.0075235 | 0.360448 |

The two routed candidates tied on verifier reward. Both retained an
allowance for a positive Google cached-input count with unknown pricing.
The predeclared selection rule retained Rules when the cost comparison
was incomplete. The chosen engine, input hashes and evidence paths are in
[the selection record](google-openai-selection.json).

To verify the selection without contacting providers:

```sh
python3 eval/select_engine.py --verify verification/google-openai-selection.json
```

## Revised $1 configuration

All four fresh trials passed on the same development task. Both routed
candidates had incomplete cost records. The selection rule again retained
Rules. The failure-evidence run finished sooner on this task. The runtime,
rates and budget were then frozen for the new held-out matrix.

| Configuration | Reward | Requests | Settled USD estimate | Retained allowance USD |
|---|---:|---:|---:|---:|
| A · GPT-5.4 mini | 1 | 16 | 0.0642531 | 0 |
| B · Gemini 3.1 Flash-Lite | 1 | 18 | 0.016410725 | 0.720896 |
| Best candidate · Rules | 1 | 19 | 0.069210775 | 0.360448 |
| Best candidate · Failure evidence | 1 | 27 | 0.0312792 | 0.720896 |

Gemini's B run settled 13 responses with positive cached input. One
HTTP 429 and one HTTP 200 without usable terminal usage retained allowances.
The earlier source label for the second case covers multiple reasons for
unsettled usage. The configured cache price alone cannot establish a settlement.

The [revised selection](google-openai-dollar-selection.json) binds the
selected engine to the $1 runtime and archived development evidence.
