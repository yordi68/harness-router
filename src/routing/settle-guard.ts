export interface SettleGuardEntry {
  action: string;
  mutationEpoch: number;
  decisionId?: string;
}

export interface SettleGuardInput {
  mutationEpoch: number;
  latestTestPassed: boolean | undefined;
  testFailureStreak: number;
  decisionId?: string;
  prior: SettleGuardEntry[];
  maxPerEpoch?: number;
  maxTotal?: number;
}

export interface SettleGuardDecision {
  action: "continue";
  reason: string;
  message: string;
}

// Refuse a final answer while the latest test evidence is failing. The cap
// prevents an endless loop when the failure is environmental or the model
// cannot fix it; after the cap the run is allowed to settle.
export function evaluateSettleGuard(input: SettleGuardInput): SettleGuardDecision | undefined {
  if (input.mutationEpoch === 0) return;
  if (input.latestTestPassed === true) return;
  if (input.latestTestPassed !== false && input.testFailureStreak === 0) return;
  const prior = input.prior.filter(entry => entry.action === "continue");
  if (prior.length >= (input.maxTotal ?? 4)) return;
  if (prior.filter(entry => entry.mutationEpoch === input.mutationEpoch).length >= (input.maxPerEpoch ?? 2)) return;
  if (input.decisionId && prior.some(entry => entry.decisionId === input.decisionId)) return;
  return {
    action: "continue",
    reason: input.latestTestPassed === false
      ? "The last recognized test command failed on the current worktree."
      : "The latest test evidence is stale or failing.",
    message: "Do not stop with a failing or unverified test. Read the failure, make the required change, rerun the relevant test command, and only then give your final answer. Run the repository's normal test entry point, not only a guessed subset.",
  };
}
