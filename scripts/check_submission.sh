#!/bin/sh
# Fast offline checks for the submitted router and saved evidence.
set -eu
cd "$(dirname "$0")/.."

node --experimental-strip-types --test test/consolidated.test.mjs

python3 scripts/verify_submission.py
