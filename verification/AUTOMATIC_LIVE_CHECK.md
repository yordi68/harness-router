# One live automatic request

The user authorized a small live automatic-routing check using existing
free-tier access. No new inference was requested for preparing this report.
The sanitized record is `verification/live-automatic.jsonl`.

## Routing result: passed for the initial stay decision

1. The same isolated setup as the earlier manual check started Pi 1.8.0
   pinned to Google Gemini 3.1 Flash-Lite at low effort.
2. `/route on` selected `routed-harness/auto`. No manual medium-effort
   selection was sent.
3. With zero failure signals, the real callback invoked the engine and
   policy and returned the physical Gemini model at low effort.
4. The request observer recorded the virtual selection as `auto`, physical
   payload model `gemini-3.1-flash-lite`, and serialized thinking `LOW`.
5. The normally completed assistant response named the physical Google
   model and recorded `dispatchedEffort: low`. One outgoing request was
   observed. No tools were enabled, and no automatic agent retry occurred.

## Exact-response result: failed

The fixed public prompt asked for exactly `OK`. The observer joined only
the text blocks of the response and found they did not match `OK` after
trimming whitespace. It excluded reasoning blocks from that comparison.
The actual response text was not saved, so we cannot characterize the
mismatch further. We did not retry or infer a cause from this one result.

## Usage and limits

Pi reported 30 input, 135 output, zero cache-read, and zero cache-write
tokens: 165 total. Output usage may include reasoning. Pi's catalog-price
estimate was USD 0.00021 with `totalFromProvider: false`; it is not a
verified charge. We did not inspect account billing.

This verifies a live initial stay decision. Failure-driven escalation,
cooldown, and floor enforcement across calls remain tested with scripted
responses only. It does not establish coding quality, savings, cache
retention, physical model switching, quota waiting, or Harbor performance.

The script command is `python3 verification/live-check.py --automatic`.
It consumes a live request whenever run. Subsequent runs use unique log
filenames rather than overwriting the earlier live evidence.
