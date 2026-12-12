# Best decisions

One JSONL file per held-out ID, with 52 Hermes decisions and one on each
other task. Use decisionId to join to runs/Best/<id>/decisions.jsonl.
The plugin's evidenceKind field retains its original development label.
The collector's evaluation object identifies the frozen held-out run and
verifierOutcome supplies the independent result. Pi zeroes on failed calls
are not measured usage. See verification/INTERVIEW.md for worked examples.
