import { createHash } from "node:crypto";
import { lstatSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import type { BudgetEntry } from "./budget.ts";

export interface FreshnessPolicy { maxFiles: number; maxBytes: number; ignoredDirectories: string[]; ignoredFiles: string[] }
export interface Revision { digest: string | null; reason: string; files: number; bytes: number }
// Test runners create these files while a test is running. They are not
// agent edits and must not invalidate a fresh pass.
const testArtifacts = [".coverage", "coverage.xml", "coverage.json", "junit.xml", "test-results.xml"];
export function worktreeRevision(cwd: string, policy: FreshnessPolicy, budgetDirectory?: string): Revision {
  let files = 0, bytes = 0;
  const hash = createHash("sha256");
  try {
    const root = realpathSync(cwd);
    const budget = budgetDirectory ? resolve(budgetDirectory) : undefined;
    function walk(directory: string) {
      for (const name of readdirSync(directory).sort()) {
        if (name === ".env" || name.startsWith(".env.") || policy.ignoredFiles.includes(name) ||
            testArtifacts.includes(name)) continue;
        const path = join(directory, name);
        if (path === budget) continue;
        const info = lstatSync(path);
        if ((info.isDirectory() || info.isSymbolicLink()) && policy.ignoredDirectories.includes(name)) continue;
        if (info.isSymbolicLink()) throw new Error("symlink_outside_revision_scope");
        if (info.isDirectory()) { if (!policy.ignoredDirectories.includes(name)) walk(path); continue; }
        if (!info.isFile()) throw new Error("special_file_outside_revision_scope");
        files++; bytes += info.size;
        if (files > policy.maxFiles || bytes > policy.maxBytes) throw new Error("revision_limits_exceeded");
        const data = readFileSync(path);
        const after = lstatSync(path);
        if (data.byteLength !== info.size || after.size !== info.size || after.mtimeMs !== info.mtimeMs || after.ino !== info.ino) throw new Error("worktree_changed_during_revision");
        hash.update(JSON.stringify([relative(root, path), data.byteLength])); hash.update(data);
      }
    }
    walk(root);
    return { digest: hash.digest("hex"), reason: "bounded-worktree-content-digest", files, bytes };
  } catch (error) {
    const reason = error instanceof Error && ["symlink_outside_revision_scope", "special_file_outside_revision_scope", "revision_limits_exceeded", "worktree_changed_during_revision"].includes(error.message) ? error.message : "worktree_revision_unavailable";
    return { digest: null, reason, files, bytes };
  }
}
export type EarlyObservation = "test_failure" | "work_failure" | "other";
export const maxEarlyEvidenceToolWindow = 32;

export interface PendingTest { id: string; digest: string | null; mutationEpoch: number }
export interface SignalState {
  completedToolCalls: number; toolFailureStreak: number; toolFailuresInWindow: number;
  testFailureStreak: number; testFailuresInWindow: number; successfulTurns: number;
  latestTestPassed?: boolean; turnHadToolError: boolean; earlyEscalationAvailable: boolean;
  recentEarlyEvidence: EarlyObservation[];
  mutationEpoch: number; testRevision: string | null; pendingTests: PendingTest[];
}
export function initialSignalState(): SignalState {
  return { completedToolCalls: 0, toolFailureStreak: 0, toolFailuresInWindow: 0, testFailureStreak: 0,
    testFailuresInWindow: 0, successfulTurns: 0, latestTestPassed: undefined, turnHadToolError: false,
    earlyEscalationAvailable: true, recentEarlyEvidence: [], mutationEpoch: 0, testRevision: null, pendingTests: [] };
}
const nonnegative = (value: unknown) => Number.isSafeInteger(value) && Number(value) >= 0;
export function validateSignalState(value: unknown): SignalState {
  const s = value as SignalState;
  // Stored sessions before this change have no distinct early evidence.
  const recent = s?.recentEarlyEvidence === undefined ? [] : s.recentEarlyEvidence;
  if (!s || !Array.isArray(recent) || recent.length > maxEarlyEvidenceToolWindow ||
      !recent.every(item => ["test_failure","work_failure","other"].includes(item)) ||
      ![s.completedToolCalls, s.toolFailureStreak, s.toolFailuresInWindow, s.testFailureStreak, s.testFailuresInWindow, s.successfulTurns, s.mutationEpoch].every(nonnegative) ||
      ![undefined, true, false].includes(s.latestTestPassed) || typeof s.turnHadToolError !== "boolean" || typeof s.earlyEscalationAvailable !== "boolean" ||
      !(s.testRevision === null || typeof s.testRevision === "string" && /^[a-f0-9]{64}$/.test(s.testRevision)) || !Array.isArray(s.pendingTests) || s.pendingTests.length > 64 ||
      !s.pendingTests.every(t => t && typeof t.id === "string" && t.id.length > 0 && t.id.length <= 256 && nonnegative(t.mutationEpoch) && (t.digest === null || typeof t.digest === "string" && /^[a-f0-9]{64}$/.test(t.digest)))) {
    throw new Error("Invalid persisted routing signal state; reconcile before dispatch.");
  }
  return { ...s, recentEarlyEvidence: [...recent], pendingTests: s.pendingTests.map(t=>({...t})) };
}
export function restoreSignalState(entries: readonly BudgetEntry[], policyVersion: string, revision: Revision) {
  const rows = entries.filter(e=>e.type === "custom" && e.customType === "routed-harness-signals");
  const last = rows.at(-1)?.data as { schemaVersion?: number; policyVersion?: string; state?: unknown } | undefined;
  let state = initialSignalState();
  let source = "new-session";
  if (last) {
    if (last.schemaVersion !== 1) throw new Error("Unsupported persisted routing signal schema.");
    state = validateSignalState(last.state);
    source = "all-session-chronology; navigation cannot discard failures";
    if (last.policyVersion !== policyVersion) state.recentEarlyEvidence = [];
    if (last.policyVersion !== policyVersion || state.pendingTests.length > 0) {
      state.latestTestPassed = undefined; state.successfulTurns = 0; state.testRevision = null;
      state.pendingTests = state.pendingTests.map(t=>({...t,digest:null}));
    }
  } else {
    // Legacy decisions preserve known failure evidence; they cannot prove test
    // freshness or a clean-turn count after reload. Never invent a fresh pass.
    for (const e of entries) {
      if (e.type !== "custom") continue;
      if (e.customType === "routed-harness-decision") {
        const d = e.data as { reason?: string; signals?: Record<string, unknown> };
        if (d?.reason === "direct" || !d?.signals) continue;
        for (const key of ["toolFailureStreak", "toolFailuresInWindow", "testFailureStreak", "testFailuresInWindow"] as const) {
          if (nonnegative(d.signals[key])) state[key] = Number(d.signals[key]);
        }
        if (typeof d.signals.earlyEscalationAvailable === "boolean") state.earlyEscalationAvailable = d.signals.earlyEscalationAvailable;
        source = "legacy-decision-signals; fresh tests unknown";
      }
      if (e.customType === "routed-harness-effort-increased") {
        state.earlyEscalationAvailable = false; state.toolFailuresInWindow = 0; state.testFailuresInWindow = 0;
      }
    }
  }
  if (state.latestTestPassed === true && (!revision.digest || state.testRevision !== revision.digest)) {
    state.latestTestPassed = undefined; state.successfulTurns = 0; state.testRevision = null;
  }
  return { state, source, revision };
}
export function classifyQuotaError(message: unknown) {
  return typeof message === "string" && /\b429\b|RESOURCE_EXHAUSTED|quota|rate[ _-]?limit|too many requests/i.test(message);
}
export function retryAfterTime(headers: Record<string, string> | undefined, nowMs: number): number | null {
  const value = Object.entries(headers ?? {}).find(([name])=>name.toLowerCase() === "retry-after")?.[1]?.trim();
  if (!value) return null;
  if (/^\d+(?:\.\d+)?$/.test(value)) {
    const delay = Number(value)*1000;
    return Number.isFinite(delay) && delay >= 0 && Number.isSafeInteger(Math.ceil(nowMs+delay)) ? Math.ceil(nowMs+delay) : null;
  }
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) && parsed > nowMs ? parsed : null;
}
