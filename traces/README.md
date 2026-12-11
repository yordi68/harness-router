# Traces

This directory is intentionally empty. No benchmark or held-out trace exists
under the current pause.

Expected trace shape when runs are approved:

- `decisions.jsonl`: one record per routed decision with engine input/output,
  policy result, model/effort choice, estimates and accounting.
- `events.jsonl`: configuration, budget, cache, floor, quota and boundary
  events.
- `receipt.json`: session and shared-task estimates, outcome and limits.
- `run.json`: command, image digest, config digest, timestamps and verifier
  result.

Scripted offline traces used during development are stored in `verification/`
and are explicitly labelled scripted. They must never be presented as live or
benchmark traces.
