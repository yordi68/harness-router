"""Real Pi, scripted provider, no network: the router bounds automatic retries.

Pi's default retry loop would send up to four attempts for one failed request
(initial plus three retries). Policy 0.12.0 allows three provider attempts per
decision. This check proves the fourth attempt is stopped at the route callback
with no provider dispatch and no extra decision record.
"""
import json
import os
from pathlib import Path
import select
import subprocess
import time
import uuid

root = Path(__file__).resolve().parent.parent
name = "router-retry-boundary-" + uuid.uuid4().hex[:10]
setup = r"""set -eu
mkdir -p /tmp/pi-test /tmp/work
printf '%s\n' '{"retry":{"enabled":true,"maxRetries":3,"baseDelayMs":0,"maxAgentDelayMs":0},"compaction":{"enabled":false}}' > /tmp/pi-test/settings.json
cd /tmp/work
printf '%s\n' '{"scripts":{"test":"node check.cjs"}}' > package.json
printf '%s\n' 'process.exit(0)' > check.cjs
exec /workspace/node_modules/.bin/pi --offline --mode rpc --no-session \
  --no-mcp --no-extensions --no-skills --no-prompt-templates --no-context-files \
  --no-themes --tools read,bash --model routed-harness/auto --thinking low \
  --system-prompt 'Offline retry-boundary test.' \
  -e /learning/src/index.ts -e /learning/verification/retry-boundary-fixture.ts
"""
command = ["docker", "run", "--rm", "-i", "--network", "none", "--name", name,
           "-e", "PI_CODING_AGENT_DIR=/tmp/pi-test",
           "-e", "ROUTER_TASK_ID=offline-retry-boundary",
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
            raise TimeoutError("Offline Pi retry-boundary check timed out")
        chunk = os.read(child.stdout.fileno(), 65536)
        if not chunk:
            raise RuntimeError("Pi exited: " + child.stderr.read().decode()[-2000:])
        pending += chunk
    line, pending = pending.split(b"\n", 1)
    event = json.loads(line.rstrip(b"\r"))
    if event.get("type") == "extension_ui_request" and event.get("method") == "notify":
        message = event.get("message", "")
        if message.startswith("RETRY_CHECK "):
            events.append(json.loads(message[len("RETRY_CHECK "):]))
    return event


def ask(kind, **fields):
    request_id = uuid.uuid4().hex
    child.stdin.write((json.dumps({"id": request_id, "type": kind, **fields}) + "\n").encode())
    child.stdin.flush()
    deadline = time.monotonic() + 60
    while True:
        event = receive(deadline)
        if event.get("id") == request_id and event.get("type") == "response":
            if not event.get("success"):
                raise RuntimeError(str(event))
            return event.get("data", {})


try:
    ask("set_auto_retry", enabled=True)
    ask("set_auto_compaction", enabled=False)
    ask("prompt", message="Fail every scripted provider attempt with a retryable 529.")
    deadline = time.monotonic() + 60
    while True:
        event = receive(deadline)
        if event.get("type") == "agent_settled":
            break
    settled = next(e for e in reversed(events) if e["kind"] == "settled")
    blocked = [e for e in settled["boundaryRows"] if e and e.get("code") == "provider_attempt_limit"]
    policy = json.loads((root / "config/policy.json").read_text())
    limit = policy["retries"]["maxProviderAttemptsPerDecision"]
    result = {
        "piVersion": "1.8.0",
        "policyVersion": policy["version"],
        "network": "none",
        "evidence": "actual Pi automatic retries; scripted provider; no live calls",
        "scenario": "retryable-529-bounded-at-three-attempts",
        "providerRequests": settled["providerRequests"],
        "routingDecisions": settled["decisions"],
        "requestBoundaryEvents": settled["boundaryEvents"],
        "providerAttemptLimit": limit,
        "blockedAttempts": blocked,
        "requestRows": settled["requestRows"],
        "passed": settled["providerRequests"] == limit
                  and settled["decisions"] == limit
                  and len(blocked) == 1
                  and blocked[0].get("liveRequestSent") is False,
    }
    (root / "verification/retry-boundary-check.json").write_text(json.dumps(result, indent=2) + "\n")
    (root / "verification/retry-boundary-events.jsonl").write_text("".join(json.dumps(e) + "\n" for e in events))
    print(json.dumps(result))
    if not result["passed"]:
        raise SystemExit("Provider attempt bound was not enforced as expected.")
finally:
    child.stdin.close()
    try:
        child.wait(timeout=5)
    except subprocess.TimeoutExpired:
        subprocess.run(["docker", "stop", "--time", "1", name], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        child.wait(timeout=5)
