import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "./_collect.mjs";
import { checkInterfaceContracts, formatInterfaceReminder, parseInterfaceContracts } from "../src/routing/interface-contract.ts";

const task = `# Playlist sorting
### Describe the bug
Playlist order is not exposed.

## Interface

Type: Class
Name: PlaylistSortOrder
Path: ytmusicapi/models/content/enums.py
Public API: Enum with members MANUAL=0, NEWEST_FIRST=1, NEWEST_LAST=2, TOP_VOTED=6
Description: Defines sort orders for collaborative playlists.
`;

const setup = (t) => {
  const cwd = mkdtempSync(join(tmpdir(), "router-interface-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  return cwd;
};

test("parses declared interface paths, names and enum members", () => {
  const contracts = parseInterfaceContracts(task);
  assert.equal(contracts.length, 1);
  assert.equal(contracts[0].name, "PlaylistSortOrder");
  assert.equal(contracts[0].path, "ytmusicapi/models/content/enums.py");
  assert.deepEqual(contracts[0].members, ["MANUAL", "NEWEST_FIRST", "NEWEST_LAST", "TOP_VOTED"]);
  assert.deepEqual(parseInterfaceContracts("No interface here."), []);
});

test("detects a missing file, missing symbol and missing enum members", (t) => {
  const cwd = setup(t);
  const [contract] = parseInterfaceContracts(task);
  assert.equal(checkInterfaceContracts(cwd, [contract])[0].kind, "file_missing");
  mkdirSync(join(cwd, "ytmusicapi/models/content"), { recursive: true });
  const file = join(cwd, "ytmusicapi/models/content/enums.py");
  writeFileSync(file, "class VoteStatus:\n    pass\n");
  assert.equal(checkInterfaceContracts(cwd, [contract])[0].kind, "symbol_missing");
  writeFileSync(file, "class PlaylistSortOrder:\n    MANUAL = 0\n");
  const failure = checkInterfaceContracts(cwd, [contract])[0];
  assert.equal(failure.kind, "member_missing");
  assert.deepEqual(failure.missingMembers, ["NEWEST_FIRST", "NEWEST_LAST", "TOP_VOTED"]);
  assert.match(formatInterfaceReminder([failure]), /NEWEST_FIRST/);
});

test("accepts a complete enum and rejects an outside-workspace path", (t) => {
  const cwd = setup(t);
  const [contract] = parseInterfaceContracts(task);
  mkdirSync(join(cwd, "ytmusicapi/models/content"), { recursive: true });
  writeFileSync(join(cwd, "ytmusicapi/models/content/enums.py"),
    "class PlaylistSortOrder:\n    MANUAL = 0\n    NEWEST_FIRST = 1\n    NEWEST_LAST = 2\n    TOP_VOTED = 6\n");
  assert.deepEqual(checkInterfaceContracts(cwd, [contract]), []);
  const outside = { ...contract, path: "../outside.py" };
  assert.equal(checkInterfaceContracts(cwd, [outside])[0].kind, "unsafe_path");
});

test("accepts an indented method for a declared function interface", (t) => {
  const cwd = setup(t);
  const contract = { name: "gateway", path: "client.py", members: [] };
  writeFileSync(join(cwd, "client.py"), "class SSHClient:\n    def gateway(self, timeout=None):\n        return None\n");
  assert.deepEqual(checkInterfaceContracts(cwd, [contract]), []);
});
