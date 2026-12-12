# Frozen $1 Harbor runs

A pins GPT-5.4 mini at default effort. B pins Gemini 3.1 Flash-Lite at default
effort. Best uses Rules. Each configuration contains one trial for every ID
in HELDOUT.md. The raw result and verifier log give the independent outcome.
The HTTP audit and transport receipt are under raw/agent/router-budget/.
Decision exports and receipts are also available under each Best trial.

The plan and job configurations are indexed in
verification/google-openai-bundle/inputs/. Raw collected trials are in
verification/evaluations/heldout-d086609f9709/. The earlier Cloudflare
comparison is archived in verification/legacy-heldout/.
Run `python3 scripts/verify_submission.py` to verify both publications offline.
