"""Check smoke bootstrap in real Pi without inference or network access."""
import json
import os
from pathlib import Path
import select
import subprocess
import time
import uuid

root = Path(__file__).resolve().parents[1]
name = "router-smoke-loader-" + uuid.uuid4().hex[:8]
command = ["docker", "run", "--rm", "-i", "--network", "none", "--name", name,
           "-e", "PI_CODING_AGENT_DIR=/tmp/pi-loader-check"]
for folder in ["src", "config", "eval", "verification"]:
    command += ["-v", f"{root / folder}:/learning/{folder}:ro"]
command += ["--entrypoint", "sh", "trp2-routed-harness-dev:0.1.0", "-c", """
mkdir -p /tmp/pi-loader-check /tmp/pi-loader-work
cd /tmp/pi-loader-work
exec /workspace/node_modules/.bin/pi --offline --mode rpc --no-session \
  --no-extensions --no-skills --no-mcp --no-context-files --no-themes \
  --no-prompt-templates --provider google --model gemini-3.1-flash-lite \
  --thinking low -e /learning/eval/harbor-smoke.ts \
  -e /learning/verification/offline-provider.ts
"""]
child = subprocess.Popen(command, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
try:
    child.stdin.write(b'{"id":"loader-state","type":"get_state"}\n')
    child.stdin.flush()
    pending = b""
    deadline = time.monotonic() + 45
    while True:
        if b"\n" not in pending:
            remaining = deadline - time.monotonic()
            if remaining <= 0 or not select.select([child.stdout], [], [], remaining)[0]:
                raise TimeoutError("Pi loader check timed out")
            chunk = os.read(child.stdout.fileno(), 65536)
            if not chunk:
                raise RuntimeError("Pi loader exited: " + child.stderr.read().decode()[-2000:])
            pending += chunk
            continue
        line, pending = pending.split(b"\n", 1)
        event = json.loads(line)
        if event.get("id") != "loader-state":
            continue
        assert event["success"], event
        state = event["data"]
        assert state["model"]["provider"] == "routed-harness", state
        assert state["model"]["id"] == "auto", state
        assert state["thinkingLevel"] == "low", state
        print(json.dumps({"loaderPassed": True, "selectedModel": "routed-harness/auto", "effort": "low", "inferenceRequests": 0, "network": "none"}))
        break
finally:
    child.stdin.close()
    subprocess.run(["docker", "stop", "--time", "1", name], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    child.wait(timeout=10)
