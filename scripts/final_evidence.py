"""Derive final-submission cost, cache and decision-economics evidence offline.

Reads the frozen Google/OpenAI held-out collection only. Writes derived artifacts
into verification/. No provider, Harbor, Docker or network call is made.
"""
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
BASE = ROOT / "verification/evaluations/heldout-d086609f9709"
TASKS = [
    "nesquena__hermes-webui-330_interface",
    "pyinfra-dev__pyinfra-1679_interface",
    "copier-org__copier-2646",
    "olofk__fusesoc-776_interface",
    "sigma67__ytmusicapi-909_interface",
]
CONDITIONS = ["A", "B", "Best"]
PRICES = {
    "gpt-5.4-mini": {"input": 0.75, "output": 4.5, "cacheRead": 0.075, "cacheWrite": 0.75},
    "gemini-3.1-flash-lite": {"input": 0.25, "output": 1.5, "cacheRead": 0.025, "cacheWrite": None},
}
MODEL_FOR_CONDITION = {"A": "gpt-5.4-mini", "B": "gemini-3.1-flash-lite"}


def load(path):
    return json.loads(Path(path).read_text())


def cost_split(model, input_tokens, cache_read, cache_write, output):
    price = PRICES[model]
    cached = cache_read * price["cacheRead"] / 1_000_000
    uncached = input_tokens * price["input"] / 1_000_000
    written = (cache_write or 0) * (price["cacheWrite"] or 0) / 1_000_000
    out = output * price["output"] / 1_000_000
    return {"cachedInput": cached, "uncachedInput": uncached, "cacheWrite": written,
            "output": out, "total": cached + uncached + written + out}


def condition_rows(condition, task):
    run = load(BASE / condition / "runs" / condition / task / "run.json")
    if condition in ("A", "B"):
        usage = run["usage"]
        total_input = usage["n_input_tokens"]
        cache = usage["n_cache_tokens"]
        output = usage["n_output_tokens"]
        model = MODEL_FOR_CONDITION[condition]
        return [{
            "model": model, "input": total_input - cache, "cacheRead": cache,
            "cacheWrite": 0, "output": output, "settled": run.get("harborReportedCostUsd"),
        }]
    receipts = load(BASE / condition / "runs" / condition / task / "receipts.json")
    mix = receipts[-1]["receipt"]["modelMix"] if receipts else []
    rows = []
    for item in mix:
        rows.append({
            "model": item["id"], "input": item["input"], "cacheRead": item["cacheRead"],
            "cacheWrite": item.get("cacheWrite", 0), "output": item["output"],
            "settled": item.get("settledEstimatedUsd"),
        })
    return rows


def main():
    task_rows, totals = [], {condition: {"input": 0, "cacheRead": 0, "cacheWrite": 0, "output": 0,
                                         "cachedInput": 0, "uncachedInput": 0, "cacheWriteUsd": 0,
                                         "outputUsd": 0, "total": 0, "reported": 0} for condition in CONDITIONS}
    for condition in CONDITIONS:
        for task in TASKS:
            run = load(BASE / condition / "runs" / condition / task / "run.json")
            pieces = condition_rows(condition, task)
            input_tokens = sum(p["input"] for p in pieces)
            cache_read = sum(p["cacheRead"] for p in pieces)
            cache_write = sum(p["cacheWrite"] for p in pieces)
            output = sum(p["output"] for p in pieces)
            split = {key: 0 for key in ("cachedInput", "uncachedInput", "cacheWrite", "output", "total")}
            for piece in pieces:
                part = cost_split(piece["model"], piece["input"], piece["cacheRead"], piece["cacheWrite"], piece["output"])
                for key in split:
                    split[key] += part[key]
            reported = run.get("harborReportedCostUsd")
            if reported is not None and abs(split["total"] - reported) > 1e-9:
                raise AssertionError(f"{condition}/{task} cost split {split['total']} != reported {reported}")
            task_rows.append({
                "condition": condition, "taskId": task,
                "outcome": run["verifierOutcome"]["status"],
                "input": input_tokens, "cacheRead": cache_read, "cacheWrite": cache_write, "output": output,
                "totalInput": input_tokens + cache_read,
                "cacheHitRate": cache_read / (input_tokens + cache_read) if input_tokens + cache_read else None,
                "cost": split, "reportedCostUsd": reported, "paidCostUsd": None,
                "paidCostBasis": "not available; provider did not return a billed amount",
                "models": [p["model"] for p in pieces],
            })
            total = totals[condition]
            for key in ("input", "cacheRead", "cacheWrite", "output"):
                total[key] += {"input": input_tokens, "cacheRead": cache_read, "cacheWrite": cache_write, "output": output}[key]
            total["cachedInput"] += split["cachedInput"]
            total["uncachedInput"] += split["uncachedInput"]
            total["cacheWriteUsd"] += split["cacheWrite"]
            total["outputUsd"] += split["output"]
            total["total"] += split["total"]
            total["reported"] += reported or 0

    (ROOT / "verification/results-breakdown.json").write_text(json.dumps({
        "schemaVersion": 1,
        "basis": "published catalog prices applied to Pi-normalized provider token counts; not a provider bill",
        "taskRows": task_rows,
        "totals": totals,
    }, indent=1) + "\n")

    lines = [
        "# Per-task catalog breakdown",
        "",
        "Derived from the frozen Google/OpenAI held-out collection. Prices are the",
        "published catalog rates in `config/google-openai.json`; these are estimates,",
        "not provider bills. `input` excludes cache reads. `cache hit` is",
        "`cacheRead / (input + cacheRead)` from Pi-normalized provider counters. A provider that",
        "omits a counter is not distinguishable from a zero counter.",
        "",
        "| Condition | Task | Outcome | Uncached input | Cached input | Output | Cache hit | Cached $ | Uncached $ | Output $ | Total $ |",
        "|---|---|---|---:|---:|---:|---:|---:|---:|---:|---:|",
    ]
    for row in task_rows:
        hit = "unknown" if row["cacheHitRate"] is None else f"{row['cacheHitRate']:.4%}"
        lines.append(f"| {row['condition']} | {row['taskId']} | {row['outcome']} | {row['input']:,} | {row['cacheRead']:,} | {row['output']:,} | {hit} | {row['cost']['cachedInput']:.8f} | {row['cost']['uncachedInput']:.8f} | {row['cost']['output']:.8f} | {row['cost']['total']:.8f} |")
    lines += ["", "## Totals", "",
              "| Condition | Passed | Uncached input | Cached input | Output | Cache hit | Cached $ | Uncached $ | Output $ | Total $ | Reported $ |",
              "|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|"]
    for condition in CONDITIONS:
        total = totals[condition]
        passed = sum(1 for row in task_rows if row["condition"] == condition and row["outcome"] == "passed")
        hit = total["cacheRead"] / (total["input"] + total["cacheRead"]) if total["input"] + total["cacheRead"] else None
        hit_text = "unknown" if hit is None else f"{hit:.4%}"
        lines.append(f"| {condition} | {passed}/5 | {total['input']:,} | {total['cacheRead']:,} | {total['output']:,} | {hit_text} | {total['cachedInput']:.8f} | {total['uncachedInput']:.8f} | {total['outputUsd']:.8f} | {total['total']:.8f} | {total['reported']:.8f} |")
    lines += ["", "Paid provider cost is not available for any row; `paidCostUsd` is null in the JSON.", "The values above are catalog estimates, not provider bills."]
    (ROOT / "verification/RESULTS_BREAKDOWN.md").write_text("\n".join(lines) + "\n")

    economics = []
    for task in TASKS:
        path = BASE / "Best" / "runs" / "Best" / task / "decisions.jsonl"
        for line in path.read_text().splitlines():
            if not line.strip():
                continue
            row = json.loads(line)
            decision = row["decision"]
            responses = row.get("responses") or []
            response = responses[0] if responses else None
            usage = response.get("usage") if response else None
            model = decision["model"]["id"]
            actual = None
            if usage:
                actual = cost_split(model, usage.get("input", 0), usage.get("cacheRead", 0),
                                    usage.get("cacheWrite", 0), usage.get("output", 0))
            same_tokens_gpt = cost_split("gpt-5.4-mini", usage.get("input", 0), usage.get("cacheRead", 0),
                                         usage.get("cacheWrite", 0), usage.get("output", 0)) if usage else None
            stay = decision["cacheComparison"]["stay"]
            economics.append({
                "taskId": task, "condition": "Best", "decisionId": row["decisionId"],
                "model": model, "effort": decision.get("chosenEffort"),
                "switched": decision.get("switched"),
                "policyRule": (decision.get("policyDecision") or {}).get("rule"),
                "reason": ((decision.get("policyDecision") or {}).get("advice") or {}).get("reason"),
                "cacheState": (stay.get("cache") or {}).get("state"),
                "cacheReason": (stay.get("cache") or {}).get("reason"),
                "cachePrices": (decision.get("dispatchPriceSnapshot") or {}).get("cache"),
                "usageSource": "Pi-normalized provider usage in the correlated response",
                "costBasis": "published catalog prices applied to reported tokens; not a provider bill",
                "paidCostUsd": None,
                "stayReservedUsd": (decision.get("estimates") or {}).get("stayReservedUsd"),
                "switchReservedUsd": (decision.get("estimates") or {}).get("switchReservedUsd"),
                "nextCallEstimatedUsd": stay.get("nextCallEstimatedUsd"),
                "ordinaryInputEstimateUsd": stay.get("ordinaryInputUsd"),
                "estimatedInputTokens": (response or {}).get("tokenCalibration", {}).get("estimatedInputTokens"),
                "reportedInputTokens": (response or {}).get("tokenCalibration", {}).get("reportedInputTokens"),
                "usage": usage, "actualCatalogCost": actual,
                "sameTokensAtGptUsd": same_tokens_gpt,
                "verifierOutcome": (row.get("verifierOutcome") or {}).get("status"),
            })
    (ROOT / "verification/decision-economics.jsonl").write_text(
        "".join(json.dumps(row) + "\n" for row in economics))

    first = {}
    for row in economics:
        first.setdefault(row["taskId"], row)
    lines = [
        "# Decision economics",
        "",
        "Derived from the frozen Best decisions. `stayReservedUsd` is the full-capacity",
        "catalog allowance, not a bill. `actualCatalogCost` is the settled catalog",
        "estimate for the correlated response. `sameTokensAtGptUsd` prices the same",
        "reported tokens at GPT-5.4 mini rates; it is a counterfactual, not a forecast.",
        "",
        "## First Best decision on each task",
        "",
        "| Task | Decision | Model / effort | Policy rule | Cache | Stay reserve | Actual catalog | GPT same tokens | Outcome |",
        "|---|---|---|---|---|---:|---:|---:|---|",
    ]
    for task in TASKS:
        row = first[task]
        actual = row["actualCatalogCost"]["total"] if row["actualCatalogCost"] else None
        gpt = row["sameTokensAtGptUsd"]["total"] if row["sameTokensAtGptUsd"] else None
        lines.append(f"| {task} | `{row['decisionId'][:8]}` | {row['model']} / {row['effort']} | {row['policyRule']} | {row['cacheState']} | {row['stayReservedUsd']:.6f} | {actual:.8f} | {gpt:.8f} | {row['verifierOutcome']} |")
    lines += [
        "", "## Does a switch pay?",
        "",
        "The router's full-capacity reserve for Gemini 3.1 Flash-Lite at minimal effort was",
        "$0.360448; the GPT-5.4 mini reserve at medium effort was $0.373728, a +$0.013280",
        "full-capacity difference. The same first-call tokens cost about three times more at",
        "GPT rates. A switch therefore pays only if it avoids enough extra turns or a failed",
        "pass to recover that per-call premium. In the frozen Best traces all 94 decisions",
        "stayed on Gemini, and every optional switch was denied with `cache_lifetime_unknown`",
        "because reuse and retention could not be bounded. The pinned A run, which started on",
        "GPT-5.4 mini, passed 3/5 versus Best's 1/5; on these tasks the quality gap was larger",
        "than the per-call premium, but the router did not have a cost-aware reason to switch.",
        "",
        "The complete per-decision stream is in `verification/decision-economics.jsonl`; it",
        "includes the stay/switch estimates, the correlation of each decision to its actual",
        "response usage and the resulting catalog cost split.",
        "", "## Calibration and cache-price scope",
        "",
        "- **Token calibration:** the serialized-transcript/4 forecast undercounted reported",
        "  input by 15.6% on two saved live samples (`KNOWN_GAPS.md`, `DESIGN.md`). The router",
        "  does not apply a universal correction; each decision records `estimatedInputTokens`",
        "  against `reportedInputTokens`. The actual catalog cost in this table uses reported",
        "  tokens, so the 15.6% affects the forecast, not the settled cost.",
        "- **GLM cache metadata:** the frozen A/B/Best matrix contains no Cloudflare GLM calls.",
        "  The final cost table is Gemini/GPT only. The older GLM profile still has unknown",
        "  cache lifetime, read/write prices and effort-cache behavior; that limitation is",
        "  documented in `KNOWN_GAPS.md` and `verification/CACHE_SWITCH_POLICY.md` and is not",
        "  silently applied to these rows.",
        "- **Cache price uncertainty:** each row carries the decision's `cachePrices`. A null",
        "  read/write price or lifetime is an explicit unknown; the router does not invent a",
        "  cache discount, and unknown cache economics deny discretionary switches.",
        "- **Paid cost:** every `actualCatalogCost` is a published-catalog estimate from",
        "  reported tokens. `paidCostUsd` is null for every row because no provider bill is",
        "  available; the field is present rather than hidden.",
    ]
    (ROOT / "verification/DECISION_ECONOMICS.md").write_text("\n".join(lines) + "\n")
    print(json.dumps({"taskRows": len(task_rows), "decisions": len(economics),
                      "files": ["verification/results-breakdown.json", "verification/RESULTS_BREAKDOWN.md",
                                "verification/decision-economics.jsonl", "verification/DECISION_ECONOMICS.md"]}))


if __name__ == "__main__":
    main()
