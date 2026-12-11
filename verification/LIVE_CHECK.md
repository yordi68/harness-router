# One live next-call check

This check used Pi 1.8.0 from the existing local development image and the
new extension source in this repository. It did not use the old router.
The user authorized one small call using existing free-tier access.

## Sequence and evidence

The sanitized events are in `verification/live-free-tier.jsonl`.

1. Pi selected `google/gemini-3.1-flash-lite` at low effort.
2. The RPC client disabled automatic agent retry and compaction.
3. RPC `set_thinking_level` selected medium. Pi emitted the change event.
4. `get_state` reported medium before the prompt was submitted.
5. The prompt asked for exactly `OK`. No tools were enabled.
6. The read-only request observer reported
   `config.thinkingConfig.thinkingLevel: "MEDIUM"` in the serialized payload.
7. The assistant result named the expected model, stopped normally, and its
   text matched `OK`. The observer recorded one outgoing request.

Reported normalized usage: input 30, cache read 0, cache write 0, output 88,
total 118 tokens. Output usage can include reasoning; it is not the token
length of the visible `OK` response alone.

Pi's catalog-price estimate was USD 0.0001395. Its
`totalFromProvider: false` field identifies it as an estimate. No invoice or
billing dashboard was inspected; this is not evidence of that amount being
charged, nor independent proof of a zero charge.

## Isolation and limits

The check used a disposable container, a temporary in-container copy of
Pi's login file, and read-only mounts for source/configuration and the saved
login volume. The copy was needed because Pi locks its auth file. Keys,
request headers, prompts, and model reasoning are not recorded in the
sanitized event log. The saved login volume was not changed. The prompt is
a fixed public test string in `verification/live-check.py`.

`verification/live-observer.ts` observes metadata without returning a
replacement request payload. The CLI selected the initial short system
prompt; the routing plugin did not rewrite the conversation.

This proves explicit effort selection while idle affects the next live
request. It does not prove automatic engine/policy routing, changing models
or effort in the middle of an agent run, tool-result signals, cache retention,
quota pause/resume, Harbor loading, or benchmark task success. No HTTP-status
event was emitted by the inspected path, so the successful assistant result
is the response evidence available here.

The check script makes a live call whenever run. Do not rerun it as part of
the ordinary offline test suite. It refers to the existing local runtime
image and login volume, so it is not a portable install command yet.
