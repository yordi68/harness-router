# Policy-controlled physical-model switching

Checked 11 December 2026, Pi 1.8.0, policy 0.8.0. Final reruns are recorded
in model-switching-checks.json.
Development evidence only.
No live coding/decision requests, Harbor jobs or image builds were run for
this change. The user selected the cheaper model as the starting point.

## Implementation

- src/providers/cloudflare-coding.ts registers GLM through Pi's existing
  OpenAI-compatible transport, using the ignored .env variables already
  passed by Compose. The token remains an environment reference, not a
  literal in model config. No new credentials or packages were installed.
- config/request-routing.json starts ordinary work on GLM (economy) and
  names Gemini 3.1 Flash-Lite as the higher-tier target. Tier labels remain
  provisional until evaluated. Legacy one-model overrides remain supported.
- GLM permits unmanaged effort only: Pi's off setting sends no effort field.
  This does not establish that GLM's internal reasoning is disabled. Graded
  effort controls were not inferred from generic Pi catalog defaults.
- src/routing/model-selection.ts first evaluates source policy. If policy
  requires a model change, it considers strictly higher-tier configured
  candidates, checks the target's entry effort/floors, credential readiness,
  allowlist and full-capacity budget allowance, then selects or pauses.
  Failure escalation prefers higher supported effort on the same model.
- A successful selection records source/target models, the original engine
  advice, source/target policy results, considered candidates, chosen effort
  and stay/switch allowances before returning the selected model to Pi.
- Pi's branch routing state now includes the physical model. Model escalation
  starts new failure windows and successful-turn counts and locks early
  escalation, without clearing full failure streaks. Cooldown reduces effort
  on the selected model; it does not downgrade to GLM.
- Startup restores the active branch's committed model for status and pinning.
  /route off pins that model/effort. /route on retains the latest effort,
  avoiding accidental application of GLM's off setting to Google.

The physical selector is the production path used by both engines. The
older one-model request-boundary adapter remains for isolated engine/policy
unit checks. Both call the same evaluatePolicy and dispatch-limit gates.

## Evidence

106 unit tests passed. New cases cover startup selection, concrete upgrades,
sensitive floors, effort-first escalation, exhausted pool, missing credentials,
unknown price/ledger, budget denial, unlisted or unsupported targets, cooldown,
legacy configuration, malformed pools, fresh failure windows, token references
and active-branch restoration for off/on commands.

Strict TypeScript checking against the installed Pi 1.8.0 types passed on the
final switching implementation. All eight scenarios passed under policy
0.8.0 inside Pi with real tools, scripted providers and Docker networking
disabled. Each includes an eighth request after /route off then /route on,
checking that the latest Google model and effort survive. The earlier final
reruns were blocked by an automatic approval review credit failure; a later
retry succeeded. See model-switching-checks.json.

| Pool / engine | Scenario | First seven efforts | First seven physical providers |
| --- | --- | --- | --- |
| Single / rules | Ordinary | low low low medium medium medium low | Google ×7 |
| Single / rules | Sensitive | low low low medium medium medium medium | Google ×7 |
| Single / scripted Clef | Ordinary | medium medium medium high high high medium | Google ×7 |
| Single / scripted Clef | Sensitive | medium medium medium high high high medium | Google ×7 |
| Switching / rules | Ordinary | off off off low low low minimal | Cloudflare ×3, Google ×4 |
| Switching / rules | Sensitive | off medium medium medium high high high | Cloudflare ×1, Google ×6 |
| Switching / scripted Clef | Ordinary | low low low medium medium medium low | Google ×7 |
| Switching / scripted Clef | Sensitive | low medium medium medium high high high | Google ×7 |

In the switching sensitive case the first call reads auth/note.txt; the very
next call must use Google at medium before three test failures have occurred.
In the switching ordinary case three failed recognized tests cause the switch.
The scripted Clef cases make exactly one fake consultation each, then respect
the new-failure windows. No fake response measures decision-model quality.

The offline JSONL records include actual fixture dispatches and their routing
records. Assertions correlate model/effort, verify one physical switch in each
switching scenario, and require a nonmissing allowance. Zero-price fake models
verify gate wiring only; nonzero cost and budget-denial behavior are unit tests.

The separate cloudflare-coding-offline-check.mjs uses Pi's actual compatible
serializer and a synthetic fetch implementation. It verifies tool-call parsing,
serialization of the follow-up tool result, omitted effort fields, synthetic
cached/uncached usage parsing and no fetch on pre-abort. Its summary is
cloudflare-coding-offline-check.json. It does not exercise real Cloudflare
inference or authenticate the user's account.

## Reproduce

```sh
node --experimental-strip-types --test test/consolidated.test.mjs
python3 verification/offline-boundary-check.py
python3 verification/offline-boundary-check.py --clef-fixture
python3 verification/offline-boundary-check.py --switching-fixture
python3 verification/offline-boundary-check.py --switching-fixture --clef-fixture

docker run --rm --network none \
  -v "$PWD/src:/workspace/src:ro" -v "$PWD/verification:/workspace/verification:ro" \
  --entrypoint node trp2-routed-harness-dev:0.1.0 --experimental-strip-types \
  /workspace/verification/cloudflare-coding-offline-check.mjs

docker run --rm --network none \
  -v "$PWD/src:/workspace/src:ro" -v "$PWD/verification:/workspace/verification:ro" \
  --entrypoint sh trp2-routed-harness-dev:0.1.0 -c \
  'cd /workspace && ./node_modules/.bin/tsc --noEmit --strict --skipLibCheck --target ES2022 --module ESNext --moduleResolution bundler --allowImportingTsExtensions src/index.ts verification/offline-provider.ts verification/offline-clef-fetch.ts verification/live-observer.ts'
```

The one-model scenarios mount request-routing-single-model.json as an explicit
fixture override. The switching scenarios use production routing configuration.
All fixture credentials are dummy strings. None loads the project .env.

## Limits and source checks

This section describes the initial switching step. Cache evidence tracking
and reset hooks were added subsequently; see CACHE_TRACKING.md and
cache-tracking-checks.json for the current 124-test/eight-scenario check.

Stay/switch figures are conservative full-capacity catalog allowances, not
prefix-based cache-aware economics. Cache state is labelled unknown and no
reuse is assumed. Cache TTL, cache-write premiums, compaction invalidation,
complete context-integrity testing and price calibration remain unfinished.
Credential readiness is not a remaining-quota or billing-plan probe. Live
GLM generation, live switching and combined Clef/coding dispatch remain
unverified. Normal Pi/provider retries and live quota handling still need
independent bounding; this change does not claim a per-HTTP-request budget cap.
Provider errors/aborts retain the selected coding allowance as before.

Official sources checked 11 December 2026:

- [Cloudflare GLM schema, tool support, context and prices](https://developers.cloudflare.com/workers-ai/models/glm-4.7-flash/)
- [Cloudflare compatible endpoint](https://developers.cloudflare.com/workers-ai/configuration/open-ai-compatibility/)
- [Cloudflare prompt caching](https://developers.cloudflare.com/workers-ai/features/prompt-caching/)
- [Pi 1.8.0 virtual models and branch state](https://github.com/earendil-works/pi/blob/v1.8.0/packages/coding-agent/docs/virtual-models.md)

Also inspected the pinned image's custom-provider docs, Cloudflare auth and
stream wrappers, catalog entries and OpenAI-compatible serializer. Pi's GLM
catalog advertises generic effort levels; the public GLM request schema does
not establish that those graded levels work, so this router narrows them.
Prompt caching is model-specific; unknown cache metadata does not prove that
caching is absent or free. No third-party router code was copied.
