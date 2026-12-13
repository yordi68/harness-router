#!/bin/sh
# Fast offline checks for the submitted router and saved evidence.
set -eu
cd "$(dirname "$0")/.."

node --experimental-strip-types --test \
  test/model-pool.test.mjs \
  test/shared-budget.test.mjs \
  test/test-command.test.mjs \
  test/failure-evidence.test.mjs

node --experimental-strip-types --test \
  --test-name-pattern='one test failure and a distinct work failure|a fresh passing test or expiring' \
  test/observer.test.mjs

python3 scripts/verify_submission.py
