# Runs

This directory is intentionally empty. No benchmark or held-out run has been
executed under the current pause.

When a run is approved, create one directory per run with:

- `command.txt`: exact command, image digest and environment variable names
  (never credential values).
- `config/`: copies of policy, routing, signal, reporting and model config.
- `session/`: raw Pi session and event logs.
- `trace/`: joined decision, response and receipt JSONL.
- `result.json`: verifier output, reward and exception state.
- `notes.md`: what was observed, including failures.

Do not add development fixtures here. They belong in `verification/`.
