"""Check Best and pinned B in real Pi; dummy credentials, no inference/network."""
import json
import os
from pathlib import Path
import select
import subprocess
import time
import uuid

ROOT = Path(__file__).resolve().parents[1]
IMAGE = "trp2-routed-harness-dev:0.1.0"


def check_loader(mode):
    name = "router-heldout-loader-" + uuid.uuid4().hex[:8]
    best = mode == "Best"
    provider, model = ("routed-harness", "auto") if best else ("cloudflare-workers-ai", "@cf/zai-org/glm-4.7-flash")
    extension = "harbor-heldout.ts" if best else "harbor-cloudflare.ts"
    command = ["docker", "run", "--rm", "--pull", "never", "-i", "--network", "none", "--name", name,
               "-e", "PI_CODING_AGENT_DIR=/tmp/pi-loader-check",
               "-e", "ROUTER_TASK_ID=offline-heldout-loader",
               "-e", "ROUTER_BUDGET_DIR=/tmp/pi-loader-budget",
               "-e", "ROUTER_HARBOR_INITIAL_EFFORT=off",
               "-e", "ROUTER_PI_ENTRY=/workspace/node_modules/.bin/pi",
               "-e", f"ROUTER_EVAL_CONDITION={mode}",
               "-e", "ROUTER_CLOUDFLARE_CREDENTIALS=/tmp/pi-loader-check/cloudflare.json"]
    for folder in ["src", "config", "eval"]:
        command += ["-v", f"{ROOT / folder}:/learning/{folder}:ro"]
    setup = '''
mkdir -p /tmp/pi-loader-check /tmp/pi-loader-work
node -e 'const fs=require("fs");fs.writeFileSync("/tmp/pi-loader-check/cloudflare.json",JSON.stringify({accountId:"0".repeat(32),apiToken:"offline-placeholder"}),{mode:0o600})'
cd /tmp/pi-loader-work
exec node /learning/eval/guarded-pi.mjs --offline --mode rpc --no-session \\
  --no-extensions --no-skills --no-mcp --no-context-files --no-themes \\
  --no-prompt-templates --provider PROVIDER --model MODEL \\
  --thinking off -e /learning/eval/EXTENSION
'''.replace("PROVIDER", provider).replace("MODEL", model).replace("EXTENSION", extension)
    command += ["--entrypoint", "sh", IMAGE, "-c", setup]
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
            assert state["model"]["provider"] == provider, state
            assert state["model"]["id"] == model, state
            assert state["thinkingLevel"] == "off", state
            if not best:
                assert state["model"]["baseUrl"] == "https://api.cloudflare.com/client/v4/accounts/" + "0" * 32 + "/ai/v1"
                assert state["model"]["compat"]["supportsReasoningEffort"] is False
            break
    finally:
        child.stdin.close()
        subprocess.run(["docker", "stop", "--time", "1", name], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        child.wait(timeout=10)
    result = {"condition": mode, "selectedModel": f"{provider}/{model}", "effort": "off", "inferenceRequests": 0, "network": "none", "passed": True, "guardedLauncher": True}
    if best:
        negative_command = command.copy()
        negative_command[negative_command.index(name)] = name + "-missing"
        negative_command[-1] = setup.replace("-e /learning/eval/harbor-heldout.ts", "")
        try:
            negative = subprocess.run(negative_command, input=b'{"id":"state","type":"get_state"}\n', capture_output=True, timeout=45)
            assert negative.returncode != 0, "Missing router extension silently selected a fallback"
            assert "routed-harness" in (negative.stdout + negative.stderr).decode()
            result["missingExtensionRejected"] = True
        finally:
            subprocess.run(["docker", "stop", "--time", "1", name + "-missing"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    return result


if __name__ == "__main__":
    results = [check_loader(mode) for mode in ["Best", "B"]]
    summary = {"evidence": "real-Pi offline bootstrap; no inference prompts", "realCredentialsLoaded": False, "scenarios": results, "passed": True}
    (ROOT / "verification/heldout-loader-check.json").write_text(json.dumps(summary, indent=2) + "\n")
    print(json.dumps(summary))
