import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "./_collect.mjs";
import { createTestCommandRecognizer } from "../src/routing/test-command.ts";

const { testCommands } = JSON.parse(readFileSync(new URL("../config/signals.json", import.meta.url), "utf8"));
const recognizes = createTestCommandRecognizer(testCommands);

test("recognizes literal test runners with options, test paths and quoted filters", () => {
  for (const command of ["pytest", "pytest -q tests/", "python3 -m unittest discover tests",
    "python -m pytest -k 'some test'", "python3 -m pytest tests/example.py", "npm test -- --runInBand"]) {
    assert.equal(recognizes(command), true, command);
  }
});

test("ignores command chains, expansions, inspection flags and prefix lookalikes", () => {
  for (const command of ["pytest-wrapper", "echo pytest", "python -m pytest_fake", "pytest || true",
    "pytest && echo done", "pytest | tee log", "pytest\ntrue", "pytest $TARGET",
    "pytest > log", "pytest -k 'unclosed", "pytest --collect-only", "pytest --help",
    "npm test --ignore-scripts", "npm test -- --version", "pytest --fixtures"]) {
    assert.equal(recognizes(command), false, command);
  }
});
