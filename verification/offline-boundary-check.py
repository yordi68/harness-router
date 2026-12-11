"""Real Pi loop and real tools; scripted provider; no network or credentials."""
import argparse
import json
import os
from pathlib import Path
import select
import subprocess
import time
import uuid

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("--clef-fixture", action="store_true", help="Use a scripted Cloudflare response; still no network/real credentials.")
parser.add_argument("--switching-fixture", action="store_true", help="Exercise the production two-model pool with scripted providers.")
parser.add_argument("--reporting-fixture", action="store_true", help="Verify receipt/outcome/export commands and copy synthetic artifacts to verification/reporting-fixtures.")
parser.add_argument("--engine-error-fixture", action="store_true", help="Export a blocked Clef HTTP-429 trace; requires --clef-fixture.")
args = parser.parse_args()
if args.engine_error_fixture and not args.clef_fixture:
    parser.error("--engine-error-fixture requires --clef-fixture")
root = Path(__file__).resolve().parent.parent
setup = r"""set -eu
mkdir -p /tmp/pi-test /tmp/work/auth
cd /tmp/work
printf '%s\n' '{"scripts":{"test":"node check.cjs"}}' > package.json
printf '%s\n' 'const fs=require("fs");const n=fs.existsSync("/tmp/offline-test-attempt")?Number(fs.readFileSync("/tmp/offline-test-attempt")):0;fs.writeFileSync("/tmp/offline-test-attempt",String(n+1));process.exit(n<3?1:0);' > check.cjs
printf '%s\n' 'Offline fixture file.' > note.txt
cp note.txt auth/note.txt
router_fixture_extension=""
if [ "${ROUTER_CLEF_FIXTURE:-0}" = "1" ]; then
  router_fixture_extension="-e /learning/verification/offline-clef-fetch.ts"
fi
exec /workspace/node_modules/.bin/pi --offline --mode rpc --no-session \
  --no-mcp --no-extensions --no-skills --no-prompt-templates --no-context-files \
  --no-themes --tools read,bash --model routed-harness/auto --thinking low \
  --system-prompt 'Offline routing test.' \
  -e /learning/src/index.ts -e /learning/verification/offline-provider.ts $router_fixture_extension
"""

for scenario in (["engine-error"] if args.engine_error_fixture else ["ordinary", "sensitive"]):
    name = "router-boundary-" + uuid.uuid4().hex[:10]
    command = ["docker", "run", "--rm", "-i", "--network", "none", "--name", name,
               "-e", "PI_CODING_AGENT_DIR=/tmp/pi-test", "-e", f"ROUTER_TASK_ID=offline-{scenario}", "-e", "ROUTER_BUDGET_DIR=/tmp/offline-budgets", "-e", "ROUTER_EVIDENCE_KIND=scripted-offline", "-e", f"OFFLINE_SCENARIO={scenario}"]
    if args.engine_error_fixture:
        command += ["-e", "ROUTER_CLEF_ERROR_FIXTURE=1"]
    if args.switching_fixture:
        command += ["-e", "ROUTER_SWITCHING_FIXTURE=1"]
    if args.clef_fixture or args.switching_fixture:
        command += ["-e", "ROUTER_CLEF_FIXTURE=1", "-e", "CLOUDFLARE_ACCOUNT_ID=" + "0" * 32,
                    "-e", "CLOUDFLARE_API_TOKEN=offline-placeholder"]
    for folder in ["src", "config", "verification"]:
        command += ["-v", f"{root / folder}:/learning/{folder}:ro"]
    if not args.switching_fixture:
        command += ["-v", f"{root / 'verification/request-routing-single-model.json'}:/learning/config/request-routing.json:ro"]
    command += ["--entrypoint", "sh", "trp2-routed-harness-dev:0.1.0", "-c", setup]
    child = subprocess.Popen(command, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    pending = b""
    events = []

    def receive(deadline):
        global pending
        while b"\n" not in pending:
            remaining = deadline - time.monotonic()
            if remaining <= 0 or not select.select([child.stdout], [], [], max(0, remaining))[0]:
                raise TimeoutError("Offline Pi check timed out")
            chunk = os.read(child.stdout.fileno(), 65536)
            if not chunk:
                raise RuntimeError("Pi exited: " + child.stderr.read().decode()[-2000:])
            pending += chunk
        line, pending = pending.split(b"\n", 1)
        event = json.loads(line.rstrip(b"\r"))
        if event.get("type") == "extension_ui_request" and event.get("method") == "notify":
            message = event.get("message", "")
            if message.startswith("OFFLINE_CHECK "):
                events.append(json.loads(message[len("OFFLINE_CHECK "):]))
            else:
                events.append({"kind": "plugin_status", "message": message})
        return event

    def ask(kind, **fields):
        request_id = uuid.uuid4().hex
        child.stdin.write((json.dumps({"id": request_id, "type": kind, **fields}) + "\n").encode())
        child.stdin.flush()
        deadline = time.monotonic() + 45
        while True:
            event = receive(deadline)
            if event.get("id") == request_id and event.get("type") == "response":
                if not event.get("success"):
                    raise RuntimeError(str(event))
                return event.get("data", {})

    try:
        ask("set_auto_retry", enabled=False)
        ask("set_auto_compaction", enabled=False)
        if args.clef_fixture:
            ask("prompt", message="/route engine clef-flash")
        ask("prompt", message="Run the scripted offline fixture.")
        deadline = time.monotonic() + 45
        while receive(deadline).get("type") != "agent_settled":
            pass
        ask("prompt", message="/route")
        if args.engine_error_fixture:
            import math
            target = root / "verification/reporting-fixtures/offline-engine-error"
            target.mkdir(parents=True, exist_ok=True)
            ask("prompt", message="/route export /tmp/offline-error-exports")
            notices = [e["message"] for e in events if e["kind"] == "plugin_status" and e["message"].startswith("Routing evidence exported: ")]
            directory = notices[-1].split("Routing evidence exported: ", 1)[1].split(" (decisions.jsonl", 1)[0]
            subprocess.run(["docker", "cp", f"{name}:{directory}/.", str(target)], check=True, capture_output=True)
            receipt = json.loads((target / "receipt.json").read_text())
            trace = [json.loads(line) for line in (target / "decisions.jsonl").read_text().splitlines()]
            assert receipt["decisions"]["dispatched"] == 0 and receipt["decisions"]["blocked"] == 1, receipt
            assert receipt["accounting"]["retainedCalls"] == 1 and receipt["accounting"]["settledEstimatedUsd"] == 0, receipt
            assert math.isclose(receipt["accounting"]["ledgerTotalUsd"], 24576 * 0.038 / 1e6, abs_tol=1e-12), receipt
            assert receipt["outcome"]["status"] == "unknown", receipt
            assert len(trace) == 1 and trace[0]["decision"]["phase"] == "engine", trace
            assert trace[0]["engineCalls"][0]["errorCode"] == "quota_or_rate_limit", trace
            assert len(trace[0]["accounting"]["hostedDecisionCalls"]) == 1, trace
            assert not any(e["kind"] == "dispatch" for e in events), events
            assert len([e for e in events if e["kind"] == "clef_fixture"]) == 1, events
            (root / "verification/offline-engine-error.jsonl").write_text("".join(json.dumps(event) + "\n" for event in events))
            print(json.dumps({"engine": "clef-error-fixture", "scenario": scenario, "codingDispatches": 0, "blockedDecisions": 1, "retainedDecisionAllowanceUsd": receipt["accounting"]["retainedAllowanceUsd"], "passed": True}), flush=True)
            continue
        ask("prompt", message="/route off")
        pinned = ask("get_state")
        assert pinned["model"]["provider"] == "google" and pinned["model"]["id"] == "gemini-3.1-flash-lite"
        expected_pinned = "medium" if scenario == "sensitive" or args.clef_fixture else "low"
        if args.switching_fixture:
            expected_pinned = "high" if scenario == "sensitive" else "minimal"
        assert pinned["thinkingLevel"] == expected_pinned
        ask("prompt", message="/route on")
        routed = ask("get_state")
        assert routed["model"]["provider"] == "routed-harness" and routed["model"]["id"] == "auto"
        dispatches = [event for event in events if event["kind"] == "dispatch"]
        prefix = "offline-clef-boundary" if args.clef_fixture else "offline-boundary"
        if args.switching_fixture:
            prefix = "offline-clef-switching" if args.clef_fixture else "offline-switching"
        output = root / "verification" / f"{prefix}-{scenario}.jsonl"
        output.write_text("".join(json.dumps(event) + "\n" for event in events))
        actual = [event["effort"] for event in dispatches]
        expected = ["low", "low", "low", "medium", "medium", "medium", "medium" if scenario == "sensitive" else "low"]
        if args.clef_fixture:
            expected = ["medium", "medium", "medium", "high", "high", "high", "medium"]
            consultations = (2 if scenario == "sensitive" else 3) if args.switching_fixture else 1
            assert len([event for event in events if event["kind"] == "clef_fixture"]) == consultations, events
        if args.switching_fixture:
            expected = ["off", "medium", "medium", "medium", "high", "high", "high"] if scenario == "sensitive" else ["off", "off", "off", "low", "low", "low", "minimal"]
            providers = [e["provider"] for e in dispatches]
            cheap_calls = 1 if scenario == "sensitive" else 3
            assert providers == ["cloudflare-workers-ai"] * cheap_calls + ["google"] * (7 - cheap_calls), providers
            decisions = [e["decision"] for e in events if e["kind"] == "routing_evidence"]
            assert len(decisions) == 7, decisions
            assert sum(d["switched"] for d in decisions) == 1, decisions
            for decision, dispatch in zip(decisions, dispatches):
                assert decision["model"] == {"provider": dispatch["provider"], "id": dispatch["model"]}
                assert decision["chosenEffort"] == dispatch["effort"]
                assert decision["budget"]["nextCallReservedUsd"] is not None
        cache_decisions = [e["decision"] for e in events if e["kind"] == "routing_evidence"]
        assert len(cache_decisions) == 7, cache_decisions
        cache_responses = [e["response"] for e in events if e["kind"] == "response_evidence"]
        assert len(cache_responses) == 7, cache_responses
        for response in cache_responses:
            assert response["cacheObservation"]["accepted"] is True, response
            assert response["cacheObservation"]["cacheRead"] == 0
        for decision in cache_decisions:
            comparison = decision["cacheComparison"]
            assert comparison["affectsDispatch"] is True
            assert comparison["selected"]["cache"]["state"] == ("unavailable" if decision["model"]["provider"] == "google" else "unknown")
            assert comparison["selected"]["cacheAwareInputUsd"] == (comparison["selected"]["ordinaryInputUsd"] if decision["model"]["provider"] == "google" else None)
            assert comparison["selected"]["ordinaryInputUsd"] is not None
            assert comparison["selected"]["cache"]["prefixTokensEstimate"] > 0
        # Turning routing off and on must not reset a stronger physical model
        # or apply the economy model's unmanaged effort to Google.
        ask("prompt", message="Continue the offline fixture after routing is toggled.")
        deadline = time.monotonic() + 45
        while receive(deadline).get("type") != "agent_settled":
            pass
        resumed = [event for event in events if event["kind"] == "dispatch"]
        assert len(resumed) == 8, resumed
        assert resumed[-1]["model"] == "gemini-3.1-flash-lite", resumed[-1]
        assert resumed[-1]["effort"] == expected_pinned, resumed[-1]
        if args.reporting_fixture:
            import math
            import shutil
            target = root / "verification/reporting-fixtures" / f"{prefix}-{scenario}"
            target.mkdir(parents=True, exist_ok=True)

            def export_bundle(destination):
                ask("prompt", message="/route export /tmp/offline-routing-exports")
                messages = [e["message"] for e in events if e["kind"] == "plugin_status" and e["message"].startswith("Routing evidence exported: ")]
                assert messages, events
                directory = messages[-1].split("Routing evidence exported: ", 1)[1].split(" (decisions.jsonl", 1)[0]
                subprocess.run(["docker", "cp", f"{name}:{directory}/.", str(destination)], check=True, capture_output=True)
                return json.loads((destination / "receipt.json").read_text())

            before = export_bundle(target)
            assert before["outcome"]["status"] == "unknown", before
            shutil.copyfile(target / "receipt.json", target / "receipt-before-outcome.json")
            ask("prompt", message="/route outcome failed")
            receipt = export_bundle(target)
            assert receipt["outcome"]["status"] == "failed" and receipt["outcome"]["source"] == "user-reported", receipt
            assert receipt["evidenceKind"] == "scripted-offline", receipt
            assert receipt["decisions"]["dispatched"] == 8 and receipt["decisions"]["blocked"] == 0, receipt
            assert sum(model["requests"] for model in receipt["modelMix"]) == 8, receipt
            assert receipt["pinnedBaseline"]["estimatedUsd"] == 0, receipt
            assert receipt["usage"]["cacheHitRate"] is None, receipt
            assert receipt["usage"]["missingOrUntrustedCalls"] == 0, receipt
            assert receipt["accounting"]["retainedCalls"] == 0, receipt
            assert math.isclose(receipt["accounting"]["ledgerTotalUsd"], consultations * 100 * 0.038 / 1e6 if args.clef_fixture else 0, abs_tol=1e-12), receipt
            trace = [json.loads(line) for line in (target / "decisions.jsonl").read_text().splitlines()]
            assert len(trace) == 8 and all(row["outcome"]["status"] == "failed" for row in trace), trace
            assert all(row["engineCalls"] and len(row["responses"]) == 1 for row in trace), trace
            assert len([e for e in events if e["kind"] == "dispatch"]) == 8, events
            assert all(row["decision"]["baselinePriceSnapshot"] is not None and row["decision"]["dispatchPriceSnapshot"] is not None for row in trace), trace
            assert receipt["coverage"]["configurationRecords"] >= 1, receipt
            assert receipt["coverage"]["hostedCallsMissingParent"] == 0, receipt
            serialized = (target / "events.jsonl").read_text()
            assert "offline-placeholder" not in serialized, "Credential placeholder leaked into routing export"
            events.append({"kind": "reporting_verified", "artifactDirectory": str(target.relative_to(root)), "outcome": "failed (synthetic user-report fixture, not a verifier result)", "providerCallsFromCommands": 0})
        output.write_text("".join(json.dumps(event) + "\n" for event in events))
        assert actual == expected, {"scenario": scenario, "expected": expected, "actual": actual, "events": events}
        print(json.dumps({"engine": "clef-fixture" if args.clef_fixture else "rules", "scenario": scenario, "effortsReceivedByScriptedProvider": actual, "passed": True}), flush=True)
    finally:
        child.stdin.close()
        try:
            child.wait(timeout=5)
        except subprocess.TimeoutExpired:
            subprocess.run(["docker", "stop", "--time", "1", name], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            child.wait(timeout=5)
