# Memo: recommendation and limits

**Recommendation.** Keep `routed-harness/auto` in supervised use. Keep rules as
the default engine. Keep the shared $0.50 catalog-estimate ceiling and the
sensitive-work floor. Do not treat a successful request or a normal child stop
as task success.

**Why.** The development evidence supports the boundaries we built: policy is
separate from both engines, routed calls reserve before dispatch, Pi-level
retries stop at three attempts, an aborted run cannot create an extra decision,
and lifecycle/quota state survives reload and restart. Those checks are real-Pi
and network-disabled, not live-provider acceptance.

**What is not proven.** There are no A/B/Best runs, no held-out results and no
Harbor rerun under the current pause. We cannot claim savings, better task
success or a stronger model choice. The saved Harbor smoke trace predates the
abort-boundary fix. Live GLM-to-Google switching and live child quality remain
unverified. Cloudflare cache metadata and live token calibration are unknown.

**Before unattended use.** Close the physical-model budget bypass. Decide the
provider/SDK retry policy. Reverify a clean image build and portable install.
Then, only with explicit approval, run live acceptance and the held-out set.
Until then, keep live calls, SWE rebench, Harbor and image builds paused.

**One-line recommendation.** Use it as an explainable, budgeted assistant in
supervised development; do not yet present it as a measured performance or cost
win.
