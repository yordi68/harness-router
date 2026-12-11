"""One minimal live Pi call. Never reads credential contents into this process."""

import json
import argparse
import os
from pathlib import Path
import select
import subprocess
import time
import uuid

root = Path(__file__).resolve().parent.parent
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("--automatic", action="store_true", help="Select the router and let its callback choose effort.")
args = parser.parse_args()
output = root / "verification" / ("live-automatic.jsonl" if args.automatic else "live-free-tier.jsonl")
if output.exists():
    output = output.with_name(f"{output.stem}-{uuid.uuid4().hex[:8]}{output.suffix}")
container = "router-harness-live-" + uuid.uuid4().hex[:10]
setup = """set -eu
mkdir -p /tmp/pi-live /tmp/pi-check
cp /credentials/auth.json /tmp/pi-live/auth.json
chmod 600 /tmp/pi-live/auth.json
cd /tmp/pi-check
exec /workspace/node_modules/.bin/pi --offline --mode rpc --no-session \
  --no-tools --no-mcp --no-extensions --no-skills --no-prompt-templates \
  --no-context-files --no-themes --provider google --model gemini-3.1-flash-lite \
  --thinking low --system-prompt 'You are a connection check. Answer briefly.' \
  -e /learning/src/index.ts -e /learning/verification/live-observer.ts
"""
command = [
    "docker", "run", "--rm", "-i", "--name", container,
    "-e", "PI_CODING_AGENT_DIR=/tmp/pi-live",
    "-v", "model_routing_pi-agent-home:/credentials:ro",
    "-v", f"{root / 'src'}:/learning/src:ro",
    "-v", f"{root / 'config'}:/learning/config:ro",
    "-v", f"{root / 'verification'}:/learning/verification:ro",
    "--entrypoint", "sh", "trp2-routed-harness-dev:0.1.0", "-c", setup,
]
process = subprocess.Popen(command, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
pending = b""
records = []


def keep(record):
    records.append(record)
    output.write_text("".join(json.dumps(item) + "\n" for item in records))


def receive(deadline):
    global pending
    while b"\n" not in pending:
        remaining = deadline - time.monotonic()
        if remaining <= 0 or not select.select([process.stdout], [], [], max(0, remaining))[0]:
            raise TimeoutError("Live check timed out; no automatic retry.")
        chunk = os.read(process.stdout.fileno(), 65536)
        if not chunk:
            raise RuntimeError("Pi exited before the check completed; no automatic retry.")
        pending += chunk
    line, pending = pending.split(b"\n", 1)
    event = json.loads(line.rstrip(b"\r"))
    if event.get("type") == "extension_ui_request":
        message = event.get("message", "")
        if message.startswith("LIVE_CHECK "):
            keep(json.loads(message[len("LIVE_CHECK "):]))
        elif message.startswith(("Observer only.", "Routed Harness", "Route:", "Routing ", "Effort routing", "Latest committed request decision:")):
            keep({"kind": "plugin_status", "message": message})
    elif event.get("type") in ("agent_start", "turn_start", "turn_end", "agent_settled"):
        keep({"kind": event["type"], "outcome": event.get("outcome"), "aborted": event.get("aborted")})
    return event


def ask(kind, **fields):
    request_id = uuid.uuid4().hex
    request = {"id": request_id, "type": kind, **fields}
    process.stdin.write((json.dumps(request) + "\n").encode())
    process.stdin.flush()
    deadline = time.monotonic() + 60
    while True:
        event = receive(deadline)
        if event.get("id") == request_id and event.get("type") == "response":
            keep({"kind": "rpc_ack", "command": kind, "success": event.get("success")})
            if not event.get("success"):
                raise RuntimeError(f"RPC {kind} failed. Remote error text omitted to protect credentials.")
            return event.get("data", {})


try:
    ask("set_auto_retry", enabled=False)
    ask("set_auto_compaction", enabled=False)
    before = ask("get_state")
    keep({"kind": "state_before", "provider": before["model"]["provider"], "model": before["model"]["id"], "effort": before["thinkingLevel"]})
    if before["model"]["provider"] != "google" or before["model"]["id"] != "gemini-3.1-flash-lite":
        raise RuntimeError("Unexpected model; refusing the live call.")
    if args.automatic:
        ask("prompt", message="/route on")
    else:
        ask("set_thinking_level", level="medium")
    after = ask("get_state")
    keep({"kind": "state_after", "provider": after["model"]["provider"], "model": after["model"]["id"], "effort": after["thinkingLevel"]})
    expected_effort = "low" if args.automatic else "medium"
    if after["thinkingLevel"] != expected_effort:
        raise RuntimeError("Unexpected effort selection; refusing the live call.")
    if args.automatic and (after["model"]["provider"] != "routed-harness" or after["model"]["id"] != "auto"):
        raise RuntimeError("Router is not selected; refusing the live call.")
    ask("prompt", message="Reply exactly OK.")
    if not any(item["kind"] == "agent_settled" for item in records):
        deadline = time.monotonic() + 60
        while receive(deadline).get("type") != "agent_settled":
            pass
    ask("prompt", message="/route")
    result = next((item for item in reversed(records) if item["kind"] == "assistant_result"), None)
    if not result:
        raise RuntimeError("No assistant result was reported.")
    outgoing = [item for item in records if item["kind"] == "outgoing_request"]
    if len(outgoing) != 1:
        raise RuntimeError("Unexpected outgoing request count; inspect the sanitized log.")
    wire_effort = outgoing[0]["effortFields"].get("config.thinkingConfig.thinkingLevel")
    assert wire_effort == expected_effort.upper(), "Serialized effort did not match the expected choice."
    if args.automatic:
        assert any(item.get("message", "").startswith("Route:") for item in records), "No router decision was observed."
    print(json.dumps({"routingVerified": True, "exactReplyPassed": result["responseMatchesOK"], "result": result, "outgoingRequests": len(outgoing), "log": str(output)}))
finally:
    process.stdin.close()
    try:
        process.wait(timeout=5)
    except subprocess.TimeoutExpired:
        subprocess.run(["docker", "stop", "--time", "1", container], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        process.wait(timeout=5)
