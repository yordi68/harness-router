# Frozen evaluation collection and publication

Implemented offline; actual development and held-out runs remain paused. Rules
remains the default. No real engine winner or held-out result is published.
The workflow never pushes a repository.

`eval/run_evaluation.py run` remains blocked by `EXECUTION_PAUSED`. If execution
is explicitly resumed later, it checks Harbor 0.28.0, refuses an existing job or
collection, runs one frozen condition, then collects its terminal records.
A successful process exit is not a verifier reward. Collection can also be run
independently, using only saved files:

```sh
python3 eval/outputs.py collect PLAN NEW_COLLECTION --configuration A
python3 eval/outputs.py collect PLAN NEW_COLLECTION_B --configuration B
python3 eval/outputs.py collect PLAN NEW_COLLECTION_BEST --configuration Best
```

Use new output directories. Collection checks the complete terminal task list,
agent parameters, executed runtime and task revision against the plan. It keeps
raw agent, transport and independent verifier records and indexes their bytes.
Setup failures remain visible; they cannot disappear from the denominator.
Development records stay outside RESULTS.md. Engine selection inputs must use
portable repository-relative paths outside ignored caches.

Held-out publication requires the actual verified development selection record,
the corresponding frozen held-out plan, and every official task under all three
conditions. Selection IDs are forwarded through Pi runtime and HTTP receipts.
Dispatched runs must match that freeze; scripted held-out evidence is refused.
These commands only process existing files:

```sh
python3 eval/outputs.py publish PLAN NEW_BUNDLE \
  --collection COLLECTION_A --collection COLLECTION_B --collection COLLECTION_BEST
python3 eval/outputs.py verify NEW_BUNDLE
# After copying the bundle elsewhere, only Python's standard library is needed:
python3 NEW_BUNDLE/derivation/outputs.py verify NEW_BUNDLE
```

The bundle contains `runs/`, one joined decision record per line under `traces/`,
`RESULTS.md`, `metrics.json`, the frozen runtime, development selection evidence,
plan inputs and derivation scripts. Verification re-derives the selection,
metrics and traces from indexed raw records. It requires neither Docker nor the
original task cache. Unknown paid prices, missing cache counters and ambiguous
latencies remain unknown and appear in measurement gaps. Successful integrity
verification alone does not establish that all submission requirements are met.
Output directories are never overwritten. Publishing a bundle does not install
its files into the submission root or commit them automatically.

Thirteen regressions cover a complete synthetic matrix, separate condition
collections, failure preservation, tampering, configuration/revision/selection
mismatches, scripted held-out rejection, credential exclusion, runner preflight,
and standalone verification after relocation and removal of original inputs.
Runner calls are mocked; no Harbor job or live provider request is made.
Five real-Pi loopback scenarios separately verify request limits, persistent
budgets and forwarding of a synthetic selection ID. They do not establish an
actual development winner or live provider acceptance.

Evidence: [publication-offline-check.json](publication-offline-check.json),
[evaluation-transport-check.json](evaluation-transport-check.json),
[regressions](../eval/test_outputs.py).
