"""Collect a completed Harbor Pi trial without running an agent or verifier.

Raw files remain byte-for-byte copies. Independent verifier outcomes are added
as separate fields; the router's user-reported outcomes are never relabelled.
"""
import argparse
from datetime import datetime
import hashlib
import json
import re
import math
from pathlib import Path
import shutil
import tempfile

ROOT = Path(__file__).resolve().parents[1]


def expected_model(condition, purpose, model_pool):
    """Resolve the outer adapter identity from the recorded job, never the host env."""
    if model_pool is None:
        return "cloudflare-workers-ai/@cf/zai-org/glm-4.7-flash" if condition == "B" else "google/gemini-3.1-flash-lite"
    if model_pool == "openai-mini" and (purpose == "development" or purpose == "heldout-followup" and condition == "Best"):
        return "openai/gpt-5.4-mini" if condition == "A" else "openai/gpt-4o-mini"
    if model_pool != "google-openai" or purpose not in ("development", "heldout", "heldout-followup"):
        raise ValueError("Unsupported model pool for this evaluation purpose")
    return "openai/gpt-5.4-mini" if condition == "A" else "google/gemini-3.1-flash-lite"


def expected_effort(condition, model_pool):
    if model_pool == "openai-mini":
        return {"A": "low", "B": "off", "Best": None}[condition]
    return None


def matches_task_name(name, task_id, purpose):
    return name == f"swe-rebench/{task_id}" or purpose == "development" and name == f"router-dev/{task_id}"


def read_json(path):
    return json.loads(path.read_text())


def sha256(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def verifier_outcome(result):
    rewards = (result.get("verifier_result") or {}).get("rewards") or {}
    reward = rewards.get("reward")
    valid = result.get("reward_valid") is True and type(reward) in (int, float) and reward in (0, 1)
    return {"status": ("passed" if reward == 1 else "failed") if valid else "unknown",
            "source": "harbor-verifier", "reward": reward, "rewardValid": result.get("reward_valid"),
            "exceptionType": (result.get("exception_info") or {}).get("exception_type")}


def elapsed_ms(start, end):
    try:
        a, b = (datetime.fromisoformat(v.replace("Z", "+00:00")) for v in (start, end))
        if a.tzinfo is None or b.tzinfo is None or b < a:
            return None
        return round((b - a).total_seconds() * 1000, 3)
    except (TypeError, ValueError, AttributeError):
        return None


def reject_symlink(trial, path):
    relative = path.relative_to(trial)
    current = trial
    for part in relative.parts:
        current = current / part
        if current.is_symlink():
            raise ValueError("Refusing a symlink in collected evidence")


def transport_ledger_summary(path, task_id):
    try:
        ledger = read_json(path)
        calls = ledger['calls']
        valid_amount = lambda value: type(value) in (int, float) and math.isfinite(value) and value >= 0
        if ledger.get('version') != 1 or ledger.get('taskId') != task_id or not isinstance(calls, list):
            return None
        ids = set()
        for call in calls:
            if not isinstance(call.get('id'), str) or not call['id'] or call['id'] in ids or not isinstance(call.get('sessionId'), str) or not call['sessionId'] or type(call.get('request')) is not bool or not valid_amount(call.get('reservedUsd')):
                return None
            ids.add(call['id'])
            if 'settledUsd' in call and not valid_amount(call['settledUsd']):
                return None
        if not valid_amount(ledger.get('limitUsd')) or type(ledger.get('maxRequests')) is not int or ledger['maxRequests'] < 1:
            return None
        if not valid_amount(sum(call.get('settledUsd', call['reservedUsd']) for call in calls)):
            return None
        return {'taskId': task_id, 'limitUsd': ledger['limitUsd'], 'maxRequests': ledger['maxRequests'],
                'usedUsd': sum(call.get('settledUsd', call['reservedUsd']) for call in calls),
                'retainedUsd': sum(call['reservedUsd'] for call in calls if 'settledUsd' not in call),
                'requests': sum(call['request'] for call in calls)}
    except (ValueError, KeyError, TypeError, AttributeError):
        return None


def latest_bundles(trial):
    by_session = {}
    for path in sorted((trial / "agent/router-budget/evidence").glob("*/route-*/receipt.json")):
        reject_symlink(trial, path)
        receipt = read_json(path)
        session, at = receipt.get("taskId"), receipt.get("generatedAtMs")
        if not isinstance(session, str) or type(at) not in (int, float):
            raise ValueError("Invalid exported receipt identity or timestamp")
        prior = by_session.get(session)
        if prior is None or at > prior[0]:
            by_session[session] = (at, path)
        elif at == prior[0] and path.read_bytes() != prior[1].read_bytes():
            raise ValueError("Ambiguous final receipt snapshots")
    return [path for _, path in sorted(by_session.values(), key=lambda item: str(item[1]))]


def collect(trial, destination, *, condition, task_id, purpose, heldout=ROOT / "HELDOUT.md"):
    trial, destination = Path(trial), Path(destination)
    if condition not in ("A", "B", "Best") or purpose not in ("development", "heldout", "heldout-followup"):
        raise ValueError("Explicit evaluation condition and purpose required")
    if destination.exists():
        raise FileExistsError("Collection destination already exists; preserve prior evidence")
    if purpose in ("heldout", "heldout-followup"):
        official = {line.split(":", 1)[0] for line in Path(heldout).read_text().splitlines() if line.strip()}
        if task_id not in official:
            raise ValueError("Task is not in the unchanged official held-out list")
    reject_symlink(trial, trial / "result.json")
    result = read_json(trial / "result.json")
    if not matches_task_name(result.get("task_name"), task_id, purpose):
        raise ValueError("Requested task does not match Harbor trial identity")
    if not result.get("finished_at"):
        raise ValueError("Trial is still incomplete; collection requires terminal evidence")
    if (result.get("config") or {}).get("agent", {}).get("name") == "oracle" or (result.get("agent_info") or {}).get("name") == "oracle":
        raise ValueError("Oracle is infrastructure evidence, not an A/B/Best Pi run")
    config = (result.get("config") or {}).get("agent") or {}
    kwargs = config.get("kwargs") or {}
    model_pool = kwargs.get("model_pool")
    if purpose == "heldout" and model_pool == "google-openai" and not re.fullmatch(
        r"[a-f0-9]{64}", str(kwargs.get("selection_id", "")),
    ):
        raise ValueError("Google/OpenAI held-out collection requires a development freeze")
    if purpose == "heldout-followup" and (model_pool not in ("google-openai", "openai-mini") or condition != "Best" or kwargs.get("selection_id") is not None):
        raise ValueError("Follow-up evidence requires an API model pool with routing without a formal selection")
    if purpose in ("heldout", "heldout-followup") or model_pool is not None:
        expected = expected_model(condition, purpose, model_pool)
        if (config.get("import_path") != "eval.harbor_heldout:HeldoutPi"
                or config.get("model_name") != expected
                or kwargs.get("evaluation_purpose") != purpose
                or kwargs.get("routing", False) is not (condition == "Best")
                or kwargs.get("max_turns") is not None
                or ((condition == "A" or model_pool is not None) and kwargs.get("reasoning_effort") != expected_effort(condition, model_pool))):
            raise ValueError("Evaluation condition does not match its pinned adapter configuration")
    recorded_purpose = kwargs.get("evaluation_purpose")
    if recorded_purpose is not None and recorded_purpose != purpose:
        raise ValueError("Collection purpose does not match recorded run purpose")
    outcome = verifier_outcome(result)
    bundles = latest_bundles(trial) if condition == "Best" else []
    traces, receipts, decisions = [], [], set()
    for path in bundles:
        receipt = read_json(path)
        receipts.append({"source": str(path.relative_to(trial)), "receipt": receipt})
        reject_symlink(trial, path.parent / "decisions.jsonl")
        for line in (path.parent / "decisions.jsonl").read_text().splitlines():
            if not line.strip():
                continue
            row = json.loads(line)
            decision = row.get("decisionId")
            if not isinstance(decision, str) or decision in decisions or row.get("taskId") != receipt["taskId"]:
                raise ValueError("Duplicate decision or mismatched export identity")
            decisions.add(decision)
            traces.append({**row, "evaluation": {"taskId": task_id, "condition": condition, "purpose": purpose},
                           "verifierOutcome": outcome, "verifierResultSha256": sha256(trial / "result.json")})
    transport_path = trial / "agent/router-budget/transport-receipt.json"
    transport = None
    if transport_path.exists():
        reject_symlink(trial, transport_path)
        transport = read_json(transport_path)
        if transport.get("condition") != condition or transport.get("taskId") != str(result.get("trial_name")) + ":transport":
            raise ValueError("Transport accounting does not match the trial/condition")
    transport_id = str(result.get("trial_name")) + ":transport"
    transport_relative = "agent/router-budget/" + hashlib.sha256(transport_id.encode()).hexdigest() + ".json"
    ledger_path = trial / transport_relative
    ledger_summary = None
    if ledger_path.exists():
        reject_symlink(trial, ledger_path)
        ledger_summary = transport_ledger_summary(ledger_path, transport_id)
    receipt_reconciled = ledger_summary is not None and transport is not None and all(transport.get(key) == value for key, value in ledger_summary.items())
    agent = result.get("agent_result") or {}
    timing = result.get("agent_execution") or {}
    manifest = {"schemaVersion": 1, "taskId": task_id, "condition": condition, "purpose": purpose,
                "trialName": result.get("trial_name"), "verifierOutcome": outcome,
                "usage": {key: agent.get(key) for key in ("n_input_tokens", "n_cache_tokens", "n_output_tokens")},
                "harborReportedCostUsd": agent.get("cost_usd"), "billedUsd": None,
                "costBasis": "Harbor/Pi catalog estimate; not a verified provider bill",
                "transportAccounting": transport, "transportReceiptMissing": transport is None,
                "transportLedger": ledger_summary, "transportReceiptReconciled": receipt_reconciled,
                "taskWallClockMs": elapsed_ms(result.get("started_at"), result.get("finished_at")),
                "agentWallClockMs": elapsed_ms(timing.get("started_at"), timing.get("finished_at")),
                "traceCoverage": {"sessionsExported": len(receipts), "decisions": len(traces),
                                  "bestReceiptMissing": condition == "Best" and not receipts},
                "sourceFiles": {}}
    destination.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix=".collect-", dir=destination.parent) as temporary:
        pending = Path(temporary) / "run"
        pending.mkdir()
        # Copy only the selected transport ledger for crash reconciliation. Never
        # copy auth stores, reference solutions or the router/checkpoint store.
        sources_to_copy=["result.json", "agent/pi", "agent/router-inputs", "agent/router-budget/evidence", "agent/router-budget/transport-receipt.json", "agent/router-budget/http-events.jsonl", transport_relative, "verifier"]
        subtasks=trial / "agent/router-budget/subtasks"
        if subtasks.exists():
            reject_symlink(trial,subtasks)
            for child in sorted(subtasks.iterdir()):
                reject_symlink(trial,child)
                if child.is_dir():
                    sources_to_copy.extend(str((child/name).relative_to(trial)) for name in ('spec.json','result.json','sessions'))
        for relative in sources_to_copy:
            source = trial / relative
            if not source.exists():
                continue
            reject_symlink(trial, source)
            sources = [source] if source.is_file() else list(source.rglob("*"))
            for file in sources:
                reject_symlink(trial, file)
                if not file.is_file():
                    continue
                relative_file = file.relative_to(trial)
                target = pending / "raw" / relative_file
                target.parent.mkdir(parents=True, exist_ok=True)
                shutil.copyfile(file, target)
                manifest["sourceFiles"][str(relative_file)] = sha256(target)
        (pending / "run.json").write_text(json.dumps(manifest, indent=2) + "\n")
        (pending / "receipts.json").write_text(json.dumps(receipts, indent=2) + "\n")
        (pending / "decisions.jsonl").write_text("".join(json.dumps(row) + "\n" for row in traces))
        # Refuse overwrite even if another collector created the destination.
        destination.mkdir()
        for file in pending.iterdir():
            shutil.move(str(file), destination / file.name)
    return manifest


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("trial", type=Path)
    parser.add_argument("destination", type=Path)
    parser.add_argument("--condition", choices=["A", "B", "Best"], required=True)
    parser.add_argument("--task-id", required=True)
    parser.add_argument("--purpose", choices=["development", "heldout"], required=True)
    args = parser.parse_args()
    print(json.dumps(collect(args.trial, args.destination, condition=args.condition, task_id=args.task_id, purpose=args.purpose)))


if __name__ == "__main__":
    main()
