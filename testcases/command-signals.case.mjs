import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "./_collect.mjs";
import { createTestCommandRecognizer } from "../src/routing/test-command.ts";

const { testCommands } = JSON.parse(readFileSync(new URL("../config/signals.json", import.meta.url), "utf8"));
const recognizes = createTestCommandRecognizer(testCommands);

test("recognizes literal test runners with options, test paths and quoted filters", () => {
  for (const command of ["pytest", "pytest -q tests/", "python3 -m unittest discover tests",
    "python -m pytest -k 'some test'", "python3 -m pytest tests/example.py", "npm test -- --runInBand",
    "uv run --no-sync pytest tests/test_vcs.py", "uv run python -m pytest tests/test_vcs.py",
    "poetry run pytest", "make test", "tox"]) {
    assert.equal(recognizes(command), true, command);
  }
});

test("recognizes a test runner after safe setup commands in a literal && chain", () => {
  for (const command of ["python -m py_compile src/x.py && pytest -q tests/x.py",
    "cd tests && pytest", "true && pytest -q", "pytest && pytest -q"]) {
    assert.equal(recognizes(command), true, command);
  }
  for (const command of ["pytest && echo done", "pytest && true", "pytest && pytest --collect-only"]) {
    assert.equal(recognizes(command), false, command);
  }
});

test("ignores pipelines, expansions, inspection flags and prefix lookalikes", () => {
  for (const command of ["pytest-wrapper", "echo pytest", "python -m pytest_fake", "pytest || true",
    "pytest | tee log", "pytest\ntrue", "pytest $TARGET",
    "pytest > log", "pytest -k 'unclosed", "pytest --collect-only", "pytest --help",
    "npm test --ignore-scripts", "npm test -- --version", "pytest --fixtures"]) {
    assert.equal(recognizes(command), false, command);
  }
});
