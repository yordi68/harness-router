## Google and OpenAI development runs

After staging the pinned runtime below and downloading the development task,
prepare the plan. Preparation and verification are offline.

```sh
python3 eval/run_evaluation.py prepare --task-list eval/DEVELOPMENT_TASKS.md --task-root .cache/harbor-dev --purpose development --model-pool google-openai --output .cache/evaluation/google-openai-dev
python3 eval/run_evaluation.py verify .cache/evaluation/google-openai-dev
```

When ready to make live provider calls, stage credentials from the ignored
project `.env` and launch one condition.

```sh
python3 eval/stage_credentials.py --model-pool google-openai
ROUTER_ALLOW_OPENAI_API=1 python3 eval/run_evaluation.py run .cache/evaluation/google-openai-dev --configuration Best
```

A uses pinned GPT-5.4 mini, B uses pinned Gemini 3.1 Flash-Lite and Best
uses the Rules router. Each job mounts only its provider keys. After the
jobs finish, remove the three temporary credential volumes.

```sh
docker volume rm router-google-openai-a router-google-openai-b router-google-openai-best
```

The alternate profile uses two local engines. Use `--engine rules` or
`--engine failure-evidence` when preparing development plans. The latter
can recommend an early step-up after two failed test commands or one
failed test command and one failed tool in the same effort window.
The policy independently approves or denies that recommendation.

A held-out plan requires a development freeze from both engine runs and
both pinned baselines. Generate it with `eval/select_engine.py`, then pass
`--purpose heldout --model-pool google-openai --selection` with the
selection path to `eval/run_evaluation.py prepare`.
The original held-out artifacts verify with `python3 scripts/verify_submission.py`.

## December 12 evaluation setup

The live evaluation resumed. The original development B launch failed during
NVM setup before inference. Its terminal collection remains in
`verification/evaluations/`. The adapter now mounts a shared read-only
x86-64 Node and Pi runtime instead of downloading NVM for every trial.
The older paused-run notes below describe previous checkpoints.

From the repository root, with Docker running, build and stage Pi once.

```sh
docker build --platform linux/amd64 -t router-harness-learning:pi-1.8.0-amd64 .
docker run --rm --platform linux/amd64 --network none --pull never -v router-pi-1-8-0-amd64:/usr/local router-harness-learning:pi-1.8.0-amd64 --version
python3 eval/stage_credentials.py
```

The staging helper requires the original Pi Google API key in the
`model_routing_pi-agent-home` volume and Cloudflare settings in the ignored
local .env file. It refuses existing evaluation volumes. Remove only the
temporary credentials after all jobs finish using
`docker volume rm router-harness-google-credentials router-harness-cloudflare-credentials`.
Set ROUTER_PAUSE_EVALUATION=1 to block new runs before subprocess startup.

# Local Harbor evaluation setup

Harbor is pinned to 0.28.0 in pyproject.toml. uv.lock pins its dependencies.
The local environment uses Python 3.13.5; Harbor requires Python 3.12 or newer.

Install or restore the environment from the repository root:

```sh
UV_CACHE_DIR="$PWD/.cache/uv" UV_HTTP_TIMEOUT=180 UV_HTTP_RETRIES=2 UV_CONCURRENT_DOWNLOADS=2 \
  uv sync --project eval --locked --python python3 --no-python-downloads \
  --index-url https://pypi.org/simple --no-config
```

The environment and package cache are ignored by Git. The dependency lock
is intended to remain in the submission. The setup uses local Docker, not
a paid cloud sandbox. No model credentials are needed for an oracle run.

## What the oracle checks

1. Harbor resolves and downloads the task's files.
2. Docker starts the task environment.
3. The oracle executes the supplied reference solution inside that environment.
4. The verifier runs the task's checks and writes its reward.
5. We inspect the reward and error logs, not just the CLI exit status.

A reward of 1 confirms that this task's reference solution passes its
verifier in our setup. It does not show that Pi can solve the task or that
our router is loaded. A reward of 0 or an infrastructure exception needs
investigation before blaming an agent.

ASPP__pelita-875 is the development task because the supplied
caching tutorial labels it as tuning data. The five shared held-out IDs are preserved unchanged in HELDOUT.md. This check must stay separate from final RESULTS.md.

## Current execution

Installation succeeded with uv 0.13.9 and Python 3.13.5. The longer HTTP
timeout and limited concurrent downloads above were needed on this connection.

Download the public revision and run the oracle from the repository root:

```sh
HARBOR_TELEMETRY=0 eval/.venv/bin/harbor task download \
  swe-rebench/ASPP__pelita-875@1 --output-dir .cache/harbor-dev

HARBOR_TELEMETRY=0 DOCKER_DEFAULT_PLATFORM=linux/amd64 \
  eval/.venv/bin/harbor run \
  --path .cache/harbor-dev/ASPP__pelita-875 \
  --agent oracle --env docker --n-concurrent 1 --max-retries 0 \
  --jobs-dir verification/harbor-oracle/jobs \
  --job-name oracle-pelita-875-01
```

Use a new job name for a repeat so the original evidence remains intact.
The task requests 1 CPU, 8192 MiB memory and 16384 MiB storage. OrbStack's
memory limit was increased from 5120 to 9216 MiB with user approval; Docker
reports 9435570176 bytes available. The task's resource settings were not
reduced. The platform setting selects the task's x86 image on this Apple
Silicon host. The resolved base-image digest and task metadata are saved in
verification/harbor-oracle.

The existing job `oracle-pelita-875-01` completed on 11 December 2026 at
11:45:02 Africa/Addis_Ababa (08:45:02 UTC). The job result records one
completed trial, zero errors, and no running trials. The trial result records
`reward_valid: true`, reward 1, and `exception_info: null`. The verifier's
reward.txt is 1; report.json marks the one fail-to-pass test and nine
pass-to-pass checks PASSED, with `resolved: true`. test-stdout.txt reports
10 passed. These files are under:

`verification/harbor-oracle/jobs/oracle-pelita-875-01/ASPP__pelita-875__AT8McDp/`

The trial log notes that image OS validation was skipped after docker inspect
returned 1; this did not prevent the task and verifier from completing.
Environment setup took about 22 minutes, mostly image preparation.

This run used the reference solution, not Pi, and made no model requests.
It remains development evidence outside RESULTS.md. Harbor includes the Pi
adapter at harbor.agents.installed.pi.Pi, pinned by Harbor 0.28.0, but that
adapter and our extension have not been exercised together.

## Router smoke check: preparation only

`eval/harbor_router.py:RouterSmokePi` extends Harbor 0.28.0's bundled Pi
adapter. It pins Pi 1.8.0, low initial effort and at most three completed
turns. It uploads src/, config/ and eval/harbor-smoke.ts into the task
container. The smoke loader registers the real router and selects
routed-harness/auto on session start. Harbor still supplies the task prompt,
executes Pi, applies its turn limit and collects Pi sessions. The adapter
maps Harbor's canonical provider name `gemini` to Pi's `google` name.

This check is deliberately limited to the current Google model and the
development task. Its isolated settings disable automatic retries and
compaction. The model can finish before three turns. It is not an A/B/Best
benchmark configuration, a quality evaluation, or proof of quota enforcement.
A quota rejection should stop this smoke run; automatic waiting/resume and
live eligibility checks are still unimplemented.

Preparation checked on 11 December 2026, without inference:

```sh
eval/.venv/bin/python -m unittest eval.test_harbor_router
python3 eval/check_smoke_loader.py
```

Four offline adapter checks passed, including generated command wiring for
both the router loader and Harbor's max-turns extension. The loader passed
strict TypeScript checking against the existing Pi 1.8.0 image. In real Pi,
with Docker networking disabled and a scripted provider registered, the
loader selected routed-harness/auto at low effort without a model prompt
or any inference requests. This checks startup only; the Harbor live smoke
job was subsequently launched as documented below.

For the eventual live run, evidence must include the smoke startup entry,
routed-harness-decision entries and matching physical response records in
Harbor's saved Pi session. A CLI exit or reward alone does not prove that
the router handled the requests.

## First Harbor router smoke launch

The existing Google API key was confirmed present in Docker volume
`model_routing_pi-agent-home` without printing its value. A Google-only
copy of its auth.json entry was staged in Docker volume
`router-harbor-google-smoke-01`. The original volume was mounted read-only
during that copy; no credential was written to a host .env file. The
Compose overlay in eval/harbor-smoke-credentials.compose.yaml mounts only
the staged volume read-only in the task container. configure() copies its
credential to the isolated Pi configuration with mode 600. The staging
volume should be deleted after the job finishes; the original is retained.

The adapter checks the actual installed Pi version before inference.
Harbor's credential precheck is deferred because authentication is supplied
inside Docker rather than through the Harbor host's environment. The runtime
still requires the staged file; missing credentials fail setup.

Run from the repository root after staging the credential:

```sh
PYTHONPATH="$PWD" LITELLM_LOCAL_MODEL_COST_MAP=true HARBOR_TELEMETRY=0 \
  DOCKER_DEFAULT_PLATFORM=linux/amd64 eval/.venv/bin/harbor run \
  --config eval/harbor-smoke.json
```

The dry run passed before launch. Harbor warns that LiteLLM cannot resolve
this model name; the adapter uses native Pi provider `google` and Pi's own
catalog instead. This warning is not evidence of success or failure of
provider access. Cost-map network refresh is disabled on the Harbor host;
this does not disable inference in the task container.

Job: `verification/harbor-smoke/jobs/pi-router-smoke-pelita-875-01`.
This is a single development run with at most three completed turns, zero
Harbor retries, a 240-second agent timeout and a 1200-second setup timeout.
It retains the task's original verifier and resource requirements. A low
verifier reward after the short turn budget would not by itself mean the
integration failed. Inspect session entries and physical responses too:

```sh
python3 eval/inspect_smoke.py \
  verification/harbor-smoke/jobs/pi-router-smoke-pelita-875-01
```

Final outcome: finished at 13:05:53 Africa/Addis_Ababa (10:05:53 UTC) on
11 December 2026. The trial has no Harbor exception and reward 0, but the
smoke integration did not pass. Pi 1.8.0 loaded the router and recorded one
low-effort routing decision; Google returned HTTP 503 UNAVAILABLE (high
demand), so the matching response ended in error. No successful inference
was observed and no retry occurred. See FAILURES.md F3 and
verification/harbor-smoke/smoke-summary-01.json. The original task's targeted
fail-to-pass test remained failing; nine pass-to-pass checks passed. This
is separate from the successful oracle check and from held-out evaluation.

The temporary Google-only staging volume was removed after the trial;
repeat runs must stage credentials again and use a new job name. The
original credential volume was preserved.


## Lower-model smoke attempt

At the user's request after the provider 503, the next smoke attempt uses
Google Gemini 2.5 Flash-Lite. Its model page lists a free tier and published
text prices of USD 0.10 input / 0.40 output per million tokens. Google limits
access to users with prior Gemini 2.5 usage. A model-metadata request with the
existing credential returned 200 and the expected model; this is not an
inference or remaining-quota check. Pi 1.8.0's catalog recognizes this model
and supports off, minimal, low, medium, high effort. Sources and check data:
verification/harbor-smoke/lower-model-precheck.json.

`eval/request-routing-smoke.json` selects this candidate at low effort and
labels it economy tier provisionally. configure() overlays only the smoke
container's request-routing.json and saves the effective configuration under
its agent/router-inputs directory. The repository's default routing config
and earlier offline/live evidence still refer to Gemini 3.1 Flash-Lite.
If this economy smoke task touches auth/ or payments/, the existing higher
tier floor requires a model change and blocks dispatch; it is not waived.
No automatic physical switching or cost-saving evidence is established by
this manual change of smoke configuration.

The job configuration now names `pi-router-smoke-pelita-875-02`, preserving
the failed 01 job. The adapter parses the known native model name explicitly
instead of relying on Harbor's LiteLLM metadata. Four adapter checks passed
before launch. The same three-turn budget and zero automatic retries apply.
Final outcome: finished at 13:15:48 Africa/Addis_Ababa (10:15:48 UTC),
11 December 2026. The router selected Gemini 2.5 Flash-Lite at low effort,
but its first inference returned 404 NOT_FOUND because this model is no
longer available to new users. The earlier successful model-metadata check
did not establish generation eligibility. No retry or successful inference
occurred. Harbor recorded reward 0 and no trial exception. See FAILURES.md F4
and verification/harbor-smoke/smoke-summary-02.json. The temporary staging
volume was removed afterward; the original credential volume was preserved.

The suggested replacement, Gemini 3.5 Flash-Lite, lists a free tier but
higher standard published text rates (USD 0.30 input / 2.50 output per
million tokens) than 3.1 Flash-Lite. It was not selected or called by this
change. Source: https://aistudio.google.com/docs/models/gemini-3.5-flash-lite


## Gemini 3.5 Flash-Lite smoke attempt

The user explicitly authorized Gemini 3.5 Flash-Lite with the same free-tier
key and three-turn smoke budget. The current eval/harbor-smoke.json names
job pi-router-smoke-pelita-875-03; earlier 01 and 02 evidence is retained.
Pi 1.8.0's offline catalog recognizes this model with minimal, low, medium
and high effort. All four adapter checks passed before launch. See
verification/harbor-smoke/model-35-precheck.json.

The per-run override selects 3.5 at low effort and retains the provisional
economy label, so sensitive paths still block dispatch pending a model
meeting the higher-tier floor. The repository's main routing model remains
3.1 Flash-Lite. The Google-only credential is staged and mounted using the
same workflow; no host .env file is used. Automatic retries remain disabled.

Final outcome: finished at 13:21:26 Africa/Addis_Ababa (10:21:26 UTC),
11 December 2026. Three successful Google responses used low effort through
our router, each requesting a bash tool. A fourth routing decision/response
was aborted as the turn limit took effect, with zero reported usage. The
strict at-most-three-decision check therefore fails; successful routing is
verified separately from the unresolved stop-boundary behavior. See
FAILURES.md F5 and verification/harbor-smoke/smoke-summary-03.json.

A later real-Pi offline reproduction reproduced the post-abort callback and
now blocks it before engine, budget or provider work (verification/
abort-boundary-check.json). This does not rewrite the saved Harbor trace or
prove a clean Harbor run; that rerun remains paused.

Harbor recorded reward 0 and no trial exception. The target test remained
failing, with nine regression checks passing; no code fix was produced in
the short run. This is integration evidence, not quality or savings evidence.
The temporary Google-only staging volume was removed after completion; the
original credential volume remains intact. No automatic retry occurred.

## Held-out adapter: offline preparation

`eval.harbor_heldout:HeldoutPi` is work in progress, separate from the old smoke
adapter. A and B keep their physical model pinned; Best selects the virtual
`routed-harness/auto` model on the command line. It cannot silently continue
on the outer Google model if session-start activation fails. The loader checks
that selection and applies the configured initial effort. Harbor retains its
original task prompt, tools, timeout and verifier.

Offline checks (no provider calls):

```sh
LITELLM_LOCAL_MODEL_COST_MAP=true eval/.venv/bin/python -m unittest eval.test_harbor_heldout eval.test_harbor_router
python3 eval/check_heldout_loader.py
```

The first command runs two consolidated adapter tests covering 15 checks. The second uses the existing Pi
1.8.0 image, dummy credentials, no inference prompt and Docker networking disabled.
It confirms Best's virtual-model selection, rejects a missing router extension,
and checks pinned B's physical GLM registration, account endpoint and unmanaged
effort mapping. These are bootstrap checks, not task results. Both loaders read
a private Cloudflare JSON file inside the container; invalid/missing credentials
fail with sanitized errors. Pinned B uploads only the provider and credential
loaders plus the shared HTTP budget boundary; it does not load the router or a decision engine. Pinned A forbids an
effort override so it retains the model's default. B explicitly selects off.

`harbor-google-credentials.compose.yaml` mounts a separately staged Google auth
store at `/run/router-credentials/auth.json`; the Cloudflare overlay mounts
`cloudflare.json` at `/run/router-cloudflare`. Use Google only for A, Cloudflare
only for B, and both for Best in Harbor's `extra_docker_compose` array. These
external volumes must be staged before use. Neither existed in the latest
volume inventory; no real credential files were read or staged by these tests.
The evaluation HTTP budget boundary now covers all three conditions offline.
The runner prepares and verifies snapshots; execution remains paused. The
development selection/freeze code is tested, but no actual comparison or chosen
engine record exists. See
verification/EVALUATION_HTTP_BUDGET.md for its exact scope and evidence.

The user-started `heldout-oracle-01` job is terminal: all five trials failed
during Docker image setup with registry DNS/TLS errors. No agent or verifier
outcomes were produced. Preserve that job; it is infrastructure evidence under
verification/harbor-heldout-oracle, outside the A/B/Best results table. A host
registry probe subsequently received the expected unauthenticated HTTP 401;
image pulls and a fresh Harbor run have not been verified.

## Collect saved runs without inference

The collector accepts a terminal Pi trial, an explicit purpose and condition,
and a new output directory. For example, the saved development smoke run was
collected with:

```sh
python3 eval/collect_run.py \
  verification/harbor-smoke/jobs/pi-router-smoke-pelita-875-03/ASPP__pelita-875__j5qhUWD \
  verification/collected-smoke-03 \
  --condition Best --task-id ASPP__pelita-875 --purpose development
```

That destination now exists; repeats require a new directory. No agent,
Docker process or verifier is started by collection. `raw/` preserves selected
Harbor result, Pi session, config snapshot, export and verifier files byte for
byte. `run.json` hashes each copied file and records Harbor token totals,
catalog cost estimate, wall times and independent reward. Billed cost remains
unknown. `decisions.jsonl` joins the latest snapshot from each exported session
to `verifierOutcome`, retaining the original user-reported `outcome` unchanged.
`receipts.json` preserves the original receipt snapshots. Missing Best receipts
are flagged; they are not invented. Incomplete/mismatched trials, oracle runs,
ambiguous snapshots, duplicate decision IDs, symlinks and overwrites are rejected.
Held-out collection additionally checks official task membership and the matching
adapter/model/effort configuration. This records provenance; it does not prove
that a labelled Best run has complete router coverage.

`python3 -m unittest eval.test_collect_run` passes thirteen synthetic collection
regressions. The actual development collection has independent reward 0 and
`bestReceiptMissing: true`; it remains under verification/, outside RESULTS.md.
Combined live Best export/collection and final metric aggregation remain unverified.


Offline evaluation preparation (creates no job or provider request):

```sh
python3 eval/run_evaluation.py prepare \
  --task-list eval/DEVELOPMENT_TASKS.md --task-root .cache/harbor-dev \
  --output .cache/evaluation/development-rules-03 --purpose development --engine rules
python3 eval/run_evaluation.py verify .cache/evaluation/development-rules-03
```

Use a new output path. Nine plan regressions cover task/engine separation,
input/config/task-byte hashes, invalid IDs and the execution pause. All three
generated development configs passed Harbor 0.28.0 schema validation. Actual
execution is deliberately blocked before spawning Harbor:
`python3 eval/run_evaluation.py run PLAN --configuration Best`.
The adapter invokes Pi 1.8.0's shipped source CLI with an HTTP guard installed
after native HTTP initialization; model/effort/prompt serialization stays native.
The gate supplies a separate transport receipt and audit in `agent/router-budget`.
Do not add its estimates to the router ledger: they bound the same requests.
The collector now preserves both and validates their trial/condition identity.

The collector also archives the selected transport ledger and reconciles its
terminal totals against the last exported receipt. A crash-stale receipt is
flagged, with retained allowances preserved in the derived ledger summary.


Saved-run metrics and development selection are implemented in `metrics.py`
and `select_engine.py`. They validate raw source hashes, keep paid prices unknown,
require explicit cache counters, pool coding-call and HTTP-attempt latencies,
and distinguish model switches from routing effort changes. Selection requires
real development A/B and both routed engines; it cannot use scripted or held-out
runs. An attached selection record freezes the runtime used for held-out plans.
No real selection record exists yet. See verification/EVALUATION_METRICS.md for
commands, definitions, evidence and remaining publication/billing gaps.


Terminal planned jobs can now be collected and published using the filesystem-only
`outputs.py` commands described in
[the publication guide](../verification/EVALUATION_PUBLICATION.md). After an
explicit future execution resume, `run_evaluation.py run` automatically collects
the terminal condition under `verification/evaluations/` (or a new
`--collection-output` destination). An existing job or collection is refused;
Harbor 0.28.0 is checked before execution. The current execution pause stays on.
The portable bundle binds all A/B/Best task revisions to the development freeze
and can be verified after relocation without Docker or the original task cache.
No actual development winner or held-out bundle has been produced.


The guarded launcher also passes both GLM-to-Google signature continuation
controls in actual Pi offline, including two real read-tool executions in the
fixed flow and per-request accounting. See
[the signature regression evidence](../verification/GOOGLE_TOOL_CONTINUATION.md).
This does not establish live Google acceptance or guarded child/compaction flow.
