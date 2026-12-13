# GLM-to-Google tool continuation: offline repair

11 December 2026. Pi 1.8.0, installed @google/genai 3.6.1.
Live calls, Harbor and image builds remain paused. No real credentials were
loaded. All Docker checks used the existing image with `--network none`.

## Finding and scope

The installed Pi converter (`pi-ai/dist/api/google-shared.js`, convertMessages)
strips signatures from foreign models and emits their tool calls as Gemini
functionCall parts without thoughtSignature. GLM emits a valid tool call but
cannot supply a Google-generated signature. The saved live error was classified
as signature_error; its full provider error was deliberately not retained.
Offline inspection therefore identifies a matching serialization defect, not
proof of the exact original server error or status.

The new src/providers/google-tool-continuation.ts adapter adds the protocol
marker `skip_thought_signature_validator` to unsigned imported GLM functionCall
parts for routed Google Gemini 3 requests. This explicitly labels imported
history; it does not manufacture a genuine Google signature. It is a narrow
compatibility repair for pinned Pi 1.8.0, not a general transcript converter.
No dependency or installed package was modified.

The router builds the adapter from each request's actual messages and selected
physical model, including direct requests, and invokes it in before_provider_request.
It clears the adapter on a new route or cache/context reset. The virtual model
in ctx.model is not used to infer the target.

Provenance must identify cloudflare-workers-ai/@cf/zai-org/glm-4.7-flash with
openai-completions. The serialized call must match its ID (using Pi's normalized
ID rules), name and arguments. Duplicate/ambiguous IDs are left untouched.
Errored/aborted history, other providers/models, mismatched payloads and native
Google calls receive no marker. Existing signatures are never overwritten.
The adapter copies only changed payload containers. Stored messages, reasoning,
arguments, results, thinking settings and budget/accounting entries are unchanged.
If Pi later marks imported calls itself, existing markers are left untouched.

## Regression evidence

`google-tool-continuation-offline-check.py` starts real Pi RPC twice with
production routing/policy and a test-only synthetic HTTP transport. It exercises
the real Cloudflare-compatible serializer, Google serializer, Google SDK,
read tool, sensitive-path floor and provider-payload hook. No provider stream
implementation is replaced; synthetic fetch responses supply the server contract.

- Negative control: remove the imported marker to reproduce pinned Pi's
  unsigned history. The mock rejects it with HTTP 400 and a synthetic missing
  thought_signature error. Two mock HTTP requests; Pi reports the expected error.
- Fixed flow: GLM read-tool call → actual successful file read → policy chooses
  Google at medium → Google returns a signed tool call → actual file read →
  Google continuation returns POOL_OK_17. Three mock requests, no retries.
  The mock inspects serialized args, IDs, tool results, imported marker, medium
  effort, and exact preservation of the native Google signature on replay.

Summary: google-tool-continuation-offline-check.json. Records:
google-signature-offline-baseline.jsonl and google-signature-offline-fixed.jsonl.
These are synthetic development evidence, not held-out results or live Google
acceptance. The negative-control rejection implements the expected signature
contract; it does not recreate the original provider server. Live success,
account availability and billing remain unverified. Earlier retained allowances
remain untouched and the live driver stays blocked.

Four new unit tests cover payload/transcript immutability, native signed and
unsigned history, strict provenance/argument matching, rejected targets and
normalization collisions. At the original repair, all 146 unit tests passed; current suite counts are
recorded in offline-review.json.

```sh
node --experimental-strip-types --test test/consolidated.test.mjs
python3 verification/google-tool-continuation-offline-check.py
```

Strict checks use the existing Pi image and include src/index.ts and
verification/google-continuation-fixture.ts; strict checking passed. Both existing
rules switching scenarios (ordinary and sensitive) also passed. The test fixture is explicitly
loaded only by the offline check; production does not install its mock fetch.


## Guarded evaluation launcher integration

The same negative and fixed contracts now also pass through
`eval/guarded-pi.mjs` and its independent HTTP budget boundary. Run:

```sh
python3 verification/google-tool-continuation-offline-check.py --guarded
```

Both cases run actual Pi 1.8.0 with `--network none`, dummy credentials and a
loopback HTTP server. The fixture no longer replaces locked fetch in a Pi
extension; it injects the synthetic transport through the launcher's explicit
test interface. Its three-request fixture cap is stricter than the evaluation
policy's 200-request cap. The model serializers, signature adapter, policy,
file reads, SDK and transport accounting all remain real.

The fixed case admits GLM, Google, Google, exactly matching the server's three
requests. Both successful Google requests settle from their synthetic reported
usage. The final transport estimate is $0.0003255465 with no retained allowance.
The negative control admits GLM then Google, retains Google's $0.360448
allowance after the synthetic 400, and ends at $0.3604885465 including the
settled GLM estimate. These are synthetic catalog estimates, not bills or live
provider measurements. Router and transport estimates bound the same work and
must not be added together.

Saved raw Pi session histories confirm that the imported GLM tool call does
not acquire the wire-only validator marker, while the Google tool call retains
its native signature. Separate server observations, transport audits and
receipts are preserved under `google-signature-guarded-{baseline,fixed}*`.
Summary: [google-tool-continuation-guarded-check.json](google-tool-continuation-guarded-check.json).
The unguarded original controls also pass after extracting their common
synthetic contract into signature-transport.ts. Strict Pi typechecking passes.

This closes guarded-launcher continuation coverage. Live acceptance, guarded
child/compaction integration, and transport-quota recovery through `/route
resume` remain separate unverified or incomplete work.


## December 12 live follow-up

The earlier live acceptance gap is closed for the public read-tool fixture.
Both Rules and Clef selected GLM, executed read on auth/note.txt and then
used Google at medium. Gemini returned SWITCH_OK_84 in both cases. See
[Rules](guarded-live-switch/summary.json) and [Clef](guarded-live-clef/summary.json).
The negative control remains synthetic. The earlier failed run is preserved.
Guarded children, compaction and quota recovery have since passed offline.
