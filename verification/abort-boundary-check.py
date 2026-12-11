"""Real Pi, scripted provider, no network: abort at turn 3 must fence the next route call.

This reproduces the F5 boundary shape without Harbor: Pi's max-turns extension
aborts the run at turn_end, and we count routing decisions and provider
requests. The fixture starts from the single-model offline override.
"""
import json
import os
from pathlib import Path
import select
import subprocess
import time
import uuid

root = Path(__file__).resolve().parent.parent
name = "router-abort-boundary-" + uuid.uuid4().hex[:10]
setup = r"""set -eu
mkdir -p /tmp/pi-test /tmp/work
cd /tmp/work
printf '%s\n' '{"scripts":{"test":"node check.cjs"}}' > package.json
printf '%s\n' 'process.exit(0)' > check.cjs
printf '%s\n' 'Offline abort-boundary fixture.' > note.txt
exec /workspace/node_modules/.bin/pi --offline --mode rpc --no-session \
  --no-mcp --no-extensions --no-skills --no-prompt-templates --no-context-files \
  --no-themes --tools read,bash --model routed-harness/auto --thinking low \
  --system-prompt 'Offline abort-boundary test.' \
  -e /learning/src/index.ts -e /learning/verification/abort-boundary-fixture.ts
"""
command = ["docker", "run", "--rm", "-i", "--network", "none", "--name", name,
           "-e", "PI_CODING_AGENT_DIR=/tmp/pi-test",
           "-e", "ROUTER_TASK_ID=offline-abort-boundary",
           "-e", "ROUTER_BUDGET_DIR=/tmp/offline-budgets",
           "-e", "ROUTER_EVIDENCE_KIND=scripted-offline"]
for folder in ["src", "config", "verification"]:
    command += ["-v", f"{root / folder}:/learning/{folder}:ro"]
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
            raise TimeoutError("Offline Pi abort-boundary check timed out")
        chunk = os.read(child.stdout.fileno(), 65536)
        if not chunk:
            raise RuntimeError("Pi exited: " + child.stderr.read().decode()[-2000:])
        pending += chunk
    line, pending = pending.split(b"\n", 1)
    event = json.loads(line.rstrip(b"\r"))
    if event.get("type") == "extension_ui_request" and event.get("method") == "notify":
        message = event.get("message", "")
        if message.startswith("ABORT_CHECK "):
            events.append(json.loads(message[len("ABORT_CHECK "):]))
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
    ask("prompt", message="Run three scripted turns, then abort at the turn limit.")
    deadline = time.monotonic() + 45
    while True:
        event = receive(deadline)
        if event.get("type") == "agent_settled":
            break
    settled = next(e for e in reversed(events) if e["kind"] == "settled")
    boundary = [e for e in events if e["kind"] == "request_boundary_blocked"]
    result = {
        "piVersion": "1.8.0",
        "network": "none",
        "evidence": "actual Pi turn_end abort; scripted provider; no live calls",
        "scenario": "abort-at-turn-three",
        "turnEnds": [e for e in events if e["kind"] == "turn_end"],
        "providerRequests": settled["providerRequests"],
        "routingDecisions": settled["decisions"],
        "requestBoundaryEvents": settled["boundaryEvents"],
        "boundaryBlockedEvents": boundary,
        "agentSettledAborted": settled["aborted"],
        "passed": settled["providerRequests"] == 3 and settled["decisions"] == 3
                  and settled["boundaryEvents"] == 1 and settled["aborted"] is True,
    }
    (root / "verification/abort-boundary-check.json").write_text(json.dumps(result, indent=2) + "\n")
    (root / "verification/abort-boundary-events.jsonl").write_text("".join(json.dumps(e) + "\n" for e in events))
    print(json.dumps(result))
    if not result["passed"]:
        raise SystemExit("Extra provider request or routing decision after abort.")
finally:
    child.stdin.close()
    try:
        child.wait(timeout=5)
    except subprocess.TimeoutExpired:
        subprocess.run(["docker", "stop", "--time", "1", name], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        child.wait(timeout=5)
