#!/usr/bin/env python3
"""Save Cloudflare credentials to a Docker volume; never to repository files."""
import argparse
import getpass
import json
import re
import subprocess
import sys

IMAGE = "node:22.23.5-slim"
VOLUME = "router-harness-cloudflare-credentials"
FILENAME = "/credentials/cloudflare.json"

WRITE_SCRIPT = r'''
const fs = require("node:fs");
const data = JSON.parse(fs.readFileSync(0, "utf8"));
if (!/^[a-fA-F0-9]{32}$/.test(data.accountId) ||
    typeof data.apiToken !== "string" || !data.apiToken || /\s/.test(data.apiToken)) {
  throw new Error("Invalid credential fields");
}
const pending = `/credentials/.cloudflare-${process.pid}.json`;
try {
  fs.writeFileSync(pending, JSON.stringify(data), {mode: 0o600, flag: "wx"});
  // The local Pi runtime's node user is UID/GID 1000; root task runtimes
  // can also read this file. No group/world access is granted.
  fs.chownSync(pending, 1000, 1000);
  fs.renameSync(pending, "/credentials/cloudflare.json");
} finally {
  if (fs.existsSync(pending)) fs.unlinkSync(pending);
}
console.log(JSON.stringify({saved: true}));
'''

CHECK_SCRIPT = r'''
const fs = require("node:fs");
const path = "/credentials/cloudflare.json";
if (!fs.existsSync(path)) {
  console.log(JSON.stringify({stored: false}));
  process.exitCode = 1;
} else {
  const data = JSON.parse(fs.readFileSync(path, "utf8"));
  const stat = fs.statSync(path);
  const valid = /^[a-fA-F0-9]{32}$/.test(data.accountId) &&
    typeof data.apiToken === "string" && !!data.apiToken && !/\s/.test(data.apiToken);
  const privateFile = (stat.mode & 0o777) === 0o600 && stat.uid === 1000;
  console.log(JSON.stringify({stored: valid, privateFile, readableByPiUser: true}));
  if (!valid || !privateFile) process.exitCode = 1;
}
'''


def execute(args, *, input_text=None):
    try:
        result = subprocess.run(args, input=input_text, text=True,
                                capture_output=True, timeout=30)
    except (FileNotFoundError, subprocess.TimeoutExpired):
        raise RuntimeError("Docker was unavailable or timed out. No credential values were printed.") from None
    if result.returncode:
        # Do not forward arbitrary container output while handling secrets.
        raise RuntimeError("Docker storage operation failed. Check Docker is running and the local Node image exists.")
    return result.stdout.strip()


def check_image():
    execute(["docker", "image", "inspect", "--format", "{{.Id}}", IMAGE])


def store_credentials(account_id, token, *, volume=VOLUME):
    if not re.fullmatch(r"[a-fA-F0-9]{32}", account_id):
        raise ValueError("Account ID must be 32 hexadecimal characters.")
    if not token or re.search(r"\s", token):
        raise ValueError("Token must be nonempty and contain no whitespace.")
    # Credentials travel on stdin, never in command arguments or environment.
    execute(["docker", "run", "--rm", "--pull", "never", "--network", "none",
             "--user", "0", "-i", "--mount", f"type=volume,source={volume},target=/credentials",
             "--entrypoint", "node", IMAGE, "-e", WRITE_SCRIPT],
            input_text=json.dumps({"accountId": account_id, "apiToken": token}))


def check_storage(*, volume=VOLUME):
    execute(["docker", "volume", "inspect", "--format", "{{.Name}}", volume])
    output = execute(["docker", "run", "--rm", "--pull", "never", "--network", "none",
                      "--user", "1000:1000", "--mount", f"type=volume,source={volume},target=/credentials,readonly",
                      "--entrypoint", "node", IMAGE, "-e", CHECK_SCRIPT])
    return json.loads(output)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="Check presence and permissions without showing either value.")
    args = parser.parse_args()
    try:
        check_image()
        if args.check:
            print(json.dumps(check_storage()))
            return
        if not sys.stdin.isatty():
            raise RuntimeError("Run this setup command in your own interactive terminal; it requires hidden token input.")
        account_id = input("Cloudflare Account ID: ").strip()
        if not re.fullmatch(r"[a-fA-F0-9]{32}", account_id):
            raise ValueError("Account ID must be 32 hexadecimal characters.")
        token = getpass.getpass("Cloudflare Workers AI token (hidden): ")
        store_credentials(account_id, token)
        result = check_storage()
        if result.get("stored") and result.get("privateFile") and result.get("readableByPiUser"):
            print("Saved and checked. Credentials are in Docker volume " + VOLUME + ".")
            print("No API request was made. No key file was written to the repository.")
    except (ValueError, RuntimeError) as exc:
        parser.exit(1, str(exc) + "\n")
    except (KeyboardInterrupt, EOFError):
        parser.exit(1, "\nSetup cancelled.\n")


if __name__ == "__main__":
    main()
