# Submission audit

The revised Google/OpenAI comparison completed all 15 trials on the five
shared IDs with policy 0.14.0 and the $1 estimated task ceiling. A passed
3/5. B and Best passed 1/5 each. Rules remained Best after both local
engines passed the development task and the tie rule encountered incomplete
cost evidence. No configuration had a Harbor trial exception.

- RESULTS.md, runs/ and traces/ contain the final matrix and 94 Best decisions.
  RESULTS.md also contains the per-task catalog/cache breakdown, decision
  economics, context-integrity note and Brier-score explanation; these are
  derived from the same frozen runs and do not change the original result.
  See verification/FINAL_REVIEW.md for the evidence map,
  verification/POLICY_CODE_MAP.md for the policy-to-code cross-check and
  verification/DOC_FINDINGS.md for the documentation corrections.
- verification/google-openai-dollar-audit.json records all four development
  and 15 held-out runs under the revised policy. The peak per-trial estimated
  commitment was $0.783403525. Across all 19, terminal commitments totalled
  $7.5104843, including $6.488064 in retained allowances.
- The interrupted $0.50 Google/OpenAI matrix and complete original
  Cloudflare/Google matrix remain archived separately. The final matrix
  reused the same official IDs with one revised configuration freeze.
- The unchanged interim forecasts and source proof verify. Brier score
  remains 0.148333 rounded.
- Repeat offline integrity verification with
  `python3 scripts/verify_submission.py`. Paid account totals, complete
  Gemini cache rates and the official interim upload identity remain unknown.

The owner will push and submit the repository URL and commit.
