# Decision economics

Derived from the frozen Best decisions. `stayReservedUsd` is the full-capacity
catalog allowance, not a bill. `actualCatalogCost` is the settled catalog
estimate for the correlated response. `sameTokensAtGptUsd` prices the same
reported tokens at GPT-5.4 mini rates; it is a counterfactual, not a forecast.

## First Best decision on each task

| Task | Decision | Model / effort | Policy rule | Cache | Stay reserve | Actual catalog | GPT same tokens | Outcome |
|---|---|---|---|---|---:|---:|---:|---|
| nesquena__hermes-webui-330_interface | `f98341f5` | gemini-3.1-flash-lite / minimal | default_floor | cold | 0.360448 | 0.00046175 | 0.00138525 | failed |
| pyinfra-dev__pyinfra-1679_interface | `8ad74f81` | gemini-3.1-flash-lite / minimal | default_floor | cold | 0.360448 | 0.00064125 | 0.00192375 | failed |
| copier-org__copier-2646 | `4a112d7b` | gemini-3.1-flash-lite / minimal | default_floor | cold | 0.360448 | 0.00047850 | 0.00143550 | failed |
| olofk__fusesoc-776_interface | `2c253874` | gemini-3.1-flash-lite / minimal | default_floor | cold | 0.360448 | 0.00051925 | 0.00155775 | passed |
| sigma67__ytmusicapi-909_interface | `1968224d` | gemini-3.1-flash-lite / minimal | default_floor | cold | 0.360448 | 0.00055875 | 0.00167625 | failed |

## Does a switch pay?

The router's full-capacity reserve for Gemini 3.1 Flash-Lite at minimal effort was
$0.360448; the GPT-5.4 mini reserve at medium effort was $0.373728, a +$0.013280
full-capacity difference. The same first-call tokens cost about three times more at
GPT rates. A switch therefore pays only if it avoids enough extra turns or a failed
pass to recover that per-call premium. In the frozen Best traces all 94 decisions
stayed on Gemini, and every optional switch was denied with `cache_lifetime_unknown`
because reuse and retention could not be bounded. The pinned A run, which started on
GPT-5.4 mini, passed 3/5 versus Best's 1/5; on these tasks the quality gap was larger
than the per-call premium, but the router did not have a cost-aware reason to switch.

The complete per-decision stream is in `verification/decision-economics.jsonl`; it
includes the stay/switch estimates, the correlation of each decision to its actual
response usage and the resulting catalog cost split.

## Calibration and cache-price scope

- **Token calibration:** the serialized-transcript/4 forecast undercounted reported
  input by 15.6% on two saved live samples (`KNOWN_GAPS.md`, `DESIGN.md`). The router
  does not apply a universal correction; each decision records `estimatedInputTokens`
  against `reportedInputTokens`. The actual catalog cost in this table uses reported
  tokens, so the 15.6% affects the forecast, not the settled cost.
- **GLM cache metadata:** the frozen A/B/Best matrix contains no Cloudflare GLM calls.
  The final cost table is Gemini/GPT only. The older GLM profile still has unknown
  cache lifetime, read/write prices and effort-cache behavior; that limitation is
  documented in `KNOWN_GAPS.md` and `verification/CACHE_SWITCH_POLICY.md` and is not
  silently applied to these rows.
- **Cache price uncertainty:** each row carries the decision's `cachePrices`. A null
  read/write price or lifetime is an explicit unknown; the router does not invent a
  cache discount, and unknown cache economics deny discretionary switches.
- **Paid cost:** every `actualCatalogCost` is a published-catalog estimate from
  reported tokens. `paidCostUsd` is null for every row because no provider bill is
  available; the field is present rather than hidden.
