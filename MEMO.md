# To Copperline’s VP of Engineering

**Keep the router opt-in for supervised work.** In the revised $1 comparison,
the Rules router and pinned Gemini each solved one of five tasks. Pinned
GPT-5.4 mini solved three, including Pyinfra and Copier, which Rules missed.
Rules ran Gemini for every held-out decision. Its median coding call took
1.57 seconds versus 1.75 for pinned Gemini and 5.16 for pinned GPT. Four
router trials encountered an HTTP 429. Early stops limit the latency
comparison.

Pinned GPT's complete catalog estimate was $0.224 per successful task.
Rules had $0.112 in settled estimates across five trials and $1.442 in
retained allowances. We cannot price all Rules calls or establish paid
cost per pass. The comparison cannot demonstrate dollar savings.

**What engineers see.** Rules starts on Gemini at minimal effort. A tool
access to a recognized auth or payments path raises the minimum tier. A live
read-tool check confirmed GPT-5.4 mini can continue on the next call at
medium effort. Use `/route receipt` to review model mix, usage, estimates
and allowances. Check the result with tests.

**How to opt out.** Use `/route off` to keep the most recent model and
effort, subject to the sensitive-work floor. Ordinary physical selection
bypasses the plugin's ledger. The Harbor launcher independently enforces a
request limit and estimated budget for all three evaluated configurations.
