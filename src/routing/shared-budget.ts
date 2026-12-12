import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { createHash, randomUUID } from "node:crypto";
import { isAbsolute, join } from "node:path";
import { taskBudgetUsed, validUsd, type BudgetEntry } from "./budget.ts";

interface Call { id: string; sessionId: string; reservedUsd: number; settledUsd?: number; request: boolean }
export interface TaskPause { id: string; reason: "quota_or_rate_limit"; provider: string; model: string; atMs: number; nextCheckAtMs: number | null }
export type BudgetFloorCheck = { kind: "coding"; tier: "economy" | "higher"; effort: string } | { kind: "decision-engine" };
const efforts = ["off", "minimal", "low", "medium", "high", "xhigh", "max"];
interface State { version: 1; taskId: string; limitUsd: number; maxRequests: number | null; calls: Call[]; safety?: { sensitive: boolean; minimumEffort?: string; pause?: TaskPause } }
export interface SharedBudgetSnapshot {
  taskId: string; limitUsd: number; usedUsd: number; retainedUsd: number;
  requests: number; maxRequests: number | null; sensitive: boolean;
  sensitiveMinimumEffort: string | null; pause: TaskPause | null; entries: BudgetEntry[];
}
export class SharedBudgetError extends Error {
  readonly code: string;
  constructor(code: string) { super(`Shared budget paused (${code}).`); this.code = code; }
}
const fail = (code: string): never => { throw new SharedBudgetError(code); };
const total = (s: State) => s.calls.reduce((sum, c) => sum + (c.settledUsd ?? c.reservedUsd), 0);

// One local-filesystem ledger per explicit task. All writers must use this
// protocol. A busy/stale lock fails closed; it is never broken by timeout.
export class SharedBudget {
  readonly file: string;
  private initialized = false;
  readonly directory: string;
  readonly taskId: string;
  readonly limitUsd: number;
  readonly maxRequests: number | null;
  constructor(directory: string, taskId: string, limitUsd: number, maxRequests: number | null = null) {
    this.directory = directory; this.taskId = taskId; this.limitUsd = limitUsd; this.maxRequests = maxRequests;
    if (!isAbsolute(directory) || !taskId.trim() || taskId.length > 256 || !validUsd(limitUsd) || limitUsd <= 0 ||
        (maxRequests !== null && (!Number.isSafeInteger(maxRequests) || maxRequests < 1))) fail("invalid_configuration");
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    this.file = join(directory, createHash("sha256").update(taskId).digest("hex") + ".json");
  }
  private transaction<T>(change: (state: State) => T): T {
    const lock = this.file + ".lock";
    try { mkdirSync(lock, { mode: 0o700 }); } catch { return fail("ledger_locked"); }
    let temporary: string | undefined;
    try {
      let state: State;
      if (!existsSync(this.file)) {
        if (this.initialized) fail("ledger_missing");
        state = { version: 1, taskId: this.taskId, limitUsd: this.limitUsd, maxRequests: this.maxRequests, calls: [] };
      } else {
        try { state = JSON.parse(readFileSync(this.file, "utf8")); } catch { return fail("ledger_corrupt"); }
        if (!state || state.version !== 1 || state.taskId !== this.taskId || state.limitUsd !== this.limitUsd ||
            state.maxRequests !== this.maxRequests || !Array.isArray(state.calls)) fail("ledger_mismatch");
        const ids = new Set<string>();
        for (const c of state.calls) {
          if (!c || typeof c.id !== "string" || !c.id || ids.has(c.id) || typeof c.sessionId !== "string" || !c.sessionId ||
              !validUsd(c.reservedUsd) || (c.settledUsd !== undefined && !validUsd(c.settledUsd)) || typeof c.request !== "boolean") fail("ledger_corrupt");
          ids.add(c.id);
        }
        if (!validUsd(total(state))) fail("ledger_corrupt");
      }
      state.safety ??= { sensitive: false };
      if (state.safety.sensitive) state.safety.minimumEffort ??= "medium";
      if (state.safety.minimumEffort !== undefined && !["low", "medium", "high"].includes(state.safety.minimumEffort)) fail("ledger_corrupt");
      const pause = state.safety.pause;
      if (typeof state.safety.sensitive !== "boolean" || pause && (!pause.id || typeof pause.id !== "string" || pause.reason !== "quota_or_rate_limit" ||
          typeof pause.provider !== "string" || !pause.provider || typeof pause.model !== "string" || !pause.model || !Number.isSafeInteger(pause.atMs) || pause.atMs < 0 ||
          !(pause.nextCheckAtMs === null || Number.isSafeInteger(pause.nextCheckAtMs) && pause.nextCheckAtMs >= 0))) fail("ledger_corrupt");
      const result = change(state);
      temporary = this.file + "." + randomUUID() + ".tmp";
      const fd = openSync(temporary, "wx", 0o600);
      try { writeFileSync(fd, JSON.stringify(state) + "\n"); fsyncSync(fd); } finally { closeSync(fd); }
      renameSync(temporary, this.file);
      const dir = openSync(this.directory, "r");
      try { fsyncSync(dir); } finally { closeSync(dir); }
      this.initialized = true;
      return result;
    } finally {
      if (temporary) rmSync(temporary, { force: true });
      rmSync(lock, { recursive: true });
    }
  }
  snapshot(publish?: (snapshot: SharedBudgetSnapshot) => void): SharedBudgetSnapshot {
    return this.transaction((s) => {
      const snapshot: SharedBudgetSnapshot = { taskId: s.taskId, limitUsd: s.limitUsd, usedUsd: total(s),
      retainedUsd: s.calls.filter(c => c.settledUsd === undefined).reduce((sum, c) => sum + c.reservedUsd, 0),
      requests: s.calls.filter(c => c.request).length, maxRequests: s.maxRequests,
      sensitive: s.safety!.sensitive, sensitiveMinimumEffort: s.safety!.minimumEffort ?? null, pause: s.safety!.pause ? { ...s.safety!.pause } : null,
      entries: s.calls.flatMap(c => [
        { type: "custom", customType: "routed-harness-budget-reserved", data: { decisionId: c.id, usd: c.reservedUsd } },
        ...(c.settledUsd === undefined ? [] : [{ type: "custom", customType: "routed-harness-budget-settled", data: { decisionId: c.id, usd: c.settledUsd } }]),
      ]) };
      // A receipt publisher runs under the same cross-process lock. A delayed
      // writer cannot overwrite a newer snapshot after releasing that lock.
      // All nested values here are copies, not mutable references into state.
      publish?.(snapshot);
      return snapshot;
    });
  }
  reserve(id: string, usd: number, sessionId: string, request = false, floor?: BudgetFloorCheck) {
    if (!id || !sessionId || !validUsd(usd)) fail("invalid_reservation");
    return this.transaction(s => {
      const existing = s.calls.find(c => c.id === id);
      if (existing) {
        if (existing.sessionId !== sessionId || existing.reservedUsd !== usd || existing.request !== request) fail("reservation_conflict");
        return;
      }
      if (s.safety!.pause) fail("task_paused");
      this.checkFloor(s, floor);
      if (request && s.maxRequests !== null && s.calls.filter(c => c.request).length >= s.maxRequests) fail("http_request_limit");
      if (total(s) + usd > s.limitUsd) fail("task_budget_limit");
      s.calls.push({ id, reservedUsd: usd, sessionId, request });
    });
  }
  private checkFloor(s: State, floor?: BudgetFloorCheck) {
    if (!s.safety!.sensitive || floor?.kind === "decision-engine") return;
    if (!floor || floor.kind !== "coding" || floor.tier !== "higher" ||
        efforts.indexOf(floor.effort) < efforts.indexOf(s.safety!.minimumEffort ?? "medium")) fail("shared_sensitive_floor");
  }
  raiseSensitiveFloor(minimumEffort = "medium") {
    if (!["low", "medium", "high"].includes(minimumEffort)) fail("invalid_sensitive_floor");
    this.transaction(s => {
      s.safety!.sensitive = true;
      if (!s.safety!.minimumEffort || efforts.indexOf(minimumEffort) > efforts.indexOf(s.safety!.minimumEffort)) s.safety!.minimumEffort = minimumEffort;
    });
  }
  pauseForQuota(provider: string, model: string, nextCheckAtMs: number | null, nowMs = Date.now()) {
    if (typeof provider !== "string" || !provider || typeof model !== "string" || !model || !Number.isSafeInteger(nowMs) || nowMs < 0 ||
        !(nextCheckAtMs === null || Number.isSafeInteger(nextCheckAtMs) && nextCheckAtMs >= 0)) fail("invalid_quota_pause");
    return this.transaction(s => {
      const prior = s.safety!.pause;
      if (prior) {
        // Repeated notifications for one rejected response cannot erase a hint.
        if (nextCheckAtMs !== null) prior.nextCheckAtMs = Math.max(prior.nextCheckAtMs ?? 0, nextCheckAtMs);
        return { ...prior };
      }
      const pause: TaskPause = { id: randomUUID(), reason: "quota_or_rate_limit", provider, model, atMs: nowMs, nextCheckAtMs };
      s.safety!.pause = pause;
      return { ...pause };
    });
  }
  resumeQuota(pauseId: string | undefined, nextCallAllowance: number, nowMs = Date.now(), floor?: BudgetFloorCheck, beforeClear?: () => void) {
    if (!validUsd(nextCallAllowance)) fail("invalid_reservation");
    return this.transaction(s => {
      const pause = s.safety!.pause;
      if (pause?.id !== pauseId || (!pause && !beforeClear)) return fail("pause_changed");
      if (pause && pause.nextCheckAtMs !== null && nowMs < pause.nextCheckAtMs) fail("retry_after_not_elapsed");
      if (total(s) + nextCallAllowance > s.limitUsd) fail("task_budget_limit");
      this.checkFloor(s, floor);
      // A transport refusal must leave the router pause intact. Run only
      // after all router checks, while competing router writers are excluded.
      beforeClear?.();
      delete s.safety!.pause;
    });
  }
  settle(id: string, usd: number, sessionId: string) {
    if (!validUsd(usd)) fail("invalid_settlement");
    this.transaction(s => {
      const call = s.calls.find(c => c.id === id);
      if (!call || call.sessionId !== sessionId) return fail("unknown_reservation");
      call.settledUsd = Math.max(call.settledUsd ?? 0, usd);
    });
  }
  // Import retained and settled local history before using a new/reloaded
  // session. Imports may reveal overspend; record it and deny subsequent calls.
  reconcile(entries: readonly BudgetEntry[], sessionId: string) {
    if (taskBudgetUsed(entries) === undefined) fail("local_ledger_unknown");
    this.transaction(s => {
      const local = new Map<string, { reserved?: number; settled?: number }>();
      for (const e of entries) {
        if (e.type !== "custom" || !["routed-harness-budget-reserved", "routed-harness-budget-settled"].includes(e.customType ?? "")) continue;
        const d = e.data as { decisionId: string; usd: number };
        const c = local.get(d.decisionId) ?? {};
        const key = e.customType === "routed-harness-budget-reserved" ? "reserved" : "settled";
        c[key] = Math.max(c[key] ?? 0, d.usd); local.set(d.decisionId, c);
      }
      for (const [id, c] of local) {
        let call = s.calls.find(call => call.id === id);
        if (call && (call.sessionId !== sessionId || call.request)) fail("reservation_conflict");
        if (!call) { call = { id, sessionId, reservedUsd: c.reserved!, request: false }; s.calls.push(call); }
        call.reservedUsd = Math.max(call.reservedUsd, c.reserved!);
        if (c.settled !== undefined) call.settledUsd = Math.max(call.settledUsd ?? 0, c.settled);
      }
    });
  }
}
