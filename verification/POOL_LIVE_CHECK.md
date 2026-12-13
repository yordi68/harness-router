# Bounded live model-pool check — partial failure

11 December 2026. Existing Pi 1.8.0 runtime; production pool, rules engine,
real providers, public synthetic fixture. No Harbor jobs, image builds,
held-out tasks, or Clef consultations. Billing plans were not independently
inspected; existing user confirmation of free-tier access was retained.

## GLM tool use

Both saved attempts show Cloudflare GLM-4.7-Flash producing a valid `read`
tool call for `auth/note.txt`. Pi executed the read successfully. The fixture
contained only `POOL_OK_17`; it was created in the disposable container.
GLM's visible text was empty in these tool-use responses. These prove live
structured tool generation and execution, not standalone prose or coding quality.

- `pool-live-8983ed5658/`: 333 input + 88 output tokens, estimated $0.0000553465.
- `pool-live-ca75998010/`: 333 input + 51 output tokens, estimated $0.0000405465.

Pi reported zero cache reads/writes. Costs are catalog estimates, not bills.
Each directory preserves observations.jsonl, decisions.jsonl, events.jsonl,
receipt.json, and summary.json. The second also preserves http.jsonl.

## Controlled switch

Reading the synthetic `auth/` path raised the sensitive-work floor. On the
next continuation, policy committed Google Gemini 3.1 Flash-Lite at medium.
Google returned an assistant error with no successful reply or usable usage.
The second observer classified the error as `signature_error` from the error
message. Raw provider errors were excluded to avoid copying credentials.
This does not establish the exact server rejection or a successful Google
HTTP request. Cross-provider tool-history/signature compatibility needs
investigation. No transcript rewriting or signature workaround was added.

The first check's Google failure was unclassified. The second check added
classification; it did not repair the continuation. Google availability in a
fresh live context was not rechecked. Prior Google live checks are separate
historical evidence.

## Request cap failure and accounting

The preloaded HTTP guard was replaced by Pi's startup HTTP dispatcher.
Neither run recorded HTTP attempts despite successful GLM responses. The
second run's file proves only that the preload loaded. Actual HTTP request
counts, retry counts, and wire output caps are unverified. Zero recorded
attempts must not be read as zero network requests. Payload hooks requested
2,048 output tokens; automatic Pi retries and compaction were disabled.

Each Pi session enforced its $0.50 routing allowance independently. Running
the second session without reconciling the first failed Google reservation
was an error: combined retained Google allowances are $0.720896, and the
combined ledger total is $0.720991893. Settled GLM estimates total
$0.000095893. These retained amounts are conservative allowances, not
verified charges, and cannot be treated as settled spend or savings.
The intended shared ceiling was not established across these attempts.

Live work is stopped. The driver now refuses any further live attempt while
an earlier pool receipt has an unresolved allowance. Execution also requires
`--execute-live`; ordinary invocation makes no live call. It checks for a
`guard_installed` audit before submitting the inference prompt.

The guard now installs in session_start, after Pi's dispatcher initialization.
An offline mocked-transport test simulates startup replacing fetch and checks
installation, destination restrictions, duplicate rejection, output caps,
and the retained-capacity ceiling. This repair has not been live verified.
Do not rerun by deleting receipts or clearing reservations to bypass the block.
Resolve accounting and cross-provider compatibility before authorizing another
bounded development run with a shared ledger.

```sh
node --experimental-strip-types --test --test-name-pattern='^guard:' test/consolidated.test.mjs
python3 -m py_compile verification/pool-live-check.py
```

No benchmark outcomes were recorded. Receipt outcome remains unknown and
no development evidence was added to RESULTS.md.

## Subsequent offline repair

The [Google continuation adapter](GOOGLE_TOOL_CONTINUATION.md) now marks
imported GLM function calls in Gemini 3 payloads. A network-disabled real-Pi
regression exercises both the unsigned negative control and fixed continuation,
including native Google signature replay. This does not retroactively change
these live failures, settle their allowances, or lift the live-work pause.

## Subsequent shared-budget and HTTP-cap repair

[The offline shared-budget checks](SHARED_BUDGET_HTTP_CAP.md) now verify a
persistent task ledger and the HTTP guard in real Pi against a loopback server.
The two historical live ledgers were imported without releasing their retained
allowances. The live driver is explicitly paused before starting Docker.
This repair does not retroactively establish the old runs' HTTP counts or bills.
