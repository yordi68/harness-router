# Cache access-plan review

Checked 11 December 2026 from public provider documentation only. No account,
provider inference, benchmark, or Harbor request was made.

Google's Standard pricing table for Gemini 3.1 Flash-Lite lists context caching
as unavailable on Free Tier. The configured access is free-only, so its cache
profile now says unavailable. Paid-tier cache rates are not substituted for
free-tier access. Lifetime and effort-change preservation stay null because
there is no usable cache to forecast for that access plan. The paid catalog
input/output prices remain the router's declared budget-estimate basis; they
are not amounts charged on a free account.
[Google pricing](https://aistudio.google.com/docs/pricing#gemini-3.1-flash-lite).

Cloudflare describes prefix caching for selected models and directs users to
each model page for compatibility and prices. The inspected GLM-4.7-Flash page
does not specify cache support, a cache rate or lifetime. Its profile remains
unknown. This absence does not establish that caching is disabled or free.
Effort-change cache preservation is also unverified; GLM's effort is unmanaged.
[Cloudflare prompt caching](https://developers.cloudflare.com/workers-ai/features/prompt-caching/),
[GLM model page](https://developers.cloudflare.com/workers-ai/models/glm-4.7-flash/).

These are documentation-backed access assumptions, not live cache measurements
or verification of account eligibility. Real token calibration, Cloudflare
metadata and cache-aware dispatch safeguards remain separate open work in
SUBMISSION_STATUS.md. Synthetic cache/TTL tests establish arithmetic only.
