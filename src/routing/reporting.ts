import { mkdirSync, mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { reportedUsageUsd, taskBudgetUsed, validUsd, type BudgetEntry } from "./budget.ts";
import type { ModelRef } from "./decision-engine.ts";

// Custom session payloads are versioned JSON, including legacy records. Check
// fields before using them for arithmetic; preserve raw routing evidence only.
type Data = Record<string, any>;
export interface EvidenceEntry extends BudgetEntry { id?: string; message?: { role?: string } }
const object = (value: unknown): Data => value && typeof value === "object" && !Array.isArray(value) ? value as Data : {};
const count = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) >= 0;
const time = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value >= 0;
const ref = (value: unknown): value is ModelRef => typeof object(value).provider === "string" && typeof object(value).id === "string" && !!object(value).provider.trim() && !!object(value).id.trim();
const sameModel = (a: unknown, b: unknown) => ref(a) && ref(b) && a.provider === b.provider && a.id === b.id;
const key = (model: ModelRef) => JSON.stringify([model.provider, model.id]);
const successful = (response: Data) => ["stop", "toolUse", "length"].includes(response.stopReason);
const validUsage = (value: unknown) => ["input", "output", "cacheRead", "cacheWrite"].every((field) => count(object(value)[field]));
const money = (value: number) => validUsd(value) ? value : null;
const eventTypes = new Set([
  "decision", "response", "engine", "budget-reserved", "budget-settled", "cache-reset",
  "signals", "quota-observed", "quota-pause", "quota-resume", "checkpoint", "compaction", "auto-export", "subtask", "shared-budget", "sensitive-floor", "effort-increased", "engine-selection", "engine-pause", "outcome", "task-metadata", "configuration", "request-boundary", "physical-selection",
].map((type) => `routed-harness-${type}`));

export interface ReportingSettings { baselineModel: ModelRef; receiptOnAgentSettled: boolean; autoExport?: boolean }
export function validateReportingSettings(value: unknown): ReportingSettings {
  const settings = object(value);
  if (!ref(settings.baselineModel) || !settings.baselineModel.provider.trim() || !settings.baselineModel.id.trim() ||
      (typeof settings.receiptOnAgentSettled !== "boolean" || (settings.autoExport !== undefined && typeof settings.autoExport !== "boolean"))) throw new Error("Reporting requires a pinned baseline model and explicit receipt setting.");
  return settings as ReportingSettings;
}
export function latestTaskOutcome(entries: readonly EvidenceEntry[]) {
  let outcome = { status: "unknown", source: "not_reported", atMs: null as number | null };
  for (const entry of entries) {
    if (entry.type !== "custom" || entry.customType !== "routed-harness-outcome") continue;
    const data = object(entry.data);
    if (["passed", "failed", "aborted", "unknown"].includes(data.status) && typeof data.source === "string") {
      outcome = { status: data.status, source: data.source, atMs: time(data.atMs) ? data.atMs : null };
    }
  }
  return outcome;
}
export interface ReportOptions {
  taskId: string;
  baselineModel: ModelRef;
  evidenceKind: "development" | "scripted-offline";
  nowMs: number;
}

export function buildEvidence(entries: readonly EvidenceEntry[], options: ReportOptions) {
  if (!options.taskId || !time(options.nowMs) || !ref(options.baselineModel) ||
      !["development", "scripted-offline"].includes(options.evidenceKind)) throw new Error("Invalid evidence identity or timestamp.");
  const outcome = latestTaskOutcome(entries);
  const events = entries.flatMap((entry, index) => entry.type === "custom" && eventTypes.has(entry.customType ?? "")
    ? [{ schemaVersion: 1, taskId: options.taskId, entryId: entry.id ?? null, sequence: index, type: entry.customType!, data: entry.data }] : []);
  const decisions = events.filter((event) => event.type === "routed-harness-decision");
  const responses = new Map<string, Data[]>(), engines = new Map<string, Data[]>();
  const reservations = new Map<string, Data>(), settlements = new Map<string, number>();
  for (const event of events) {
    const data = object(event.data);
    if (typeof data.decisionId !== "string") continue;
    if (event.type === "routed-harness-response" || event.type === "routed-harness-engine") {
      const map = event.type === "routed-harness-response" ? responses : engines;
      map.set(data.decisionId, [...(map.get(data.decisionId) ?? []), data]);
    }
    if (event.type === "routed-harness-budget-reserved" && validUsd(data.usd)) {
      const prior = reservations.get(data.decisionId);
      if (!prior || data.usd > prior.usd) reservations.set(data.decisionId, data);
    }
    if (event.type === "routed-harness-budget-settled" && validUsd(data.usd)) {
      settlements.set(data.decisionId, Math.max(settlements.get(data.decisionId) ?? 0, data.usd));
    }
  }
  const hostedByParent = new Map<string, Data[]>();
  for (const [callId, reservation] of reservations) {
    if (typeof reservation.routingDecisionId !== "string" || reservation.purpose !== "decision-engine") continue;
    const parent = reservation.routingDecisionId;
    hostedByParent.set(parent, [...(hostedByParent.get(parent) ?? []), { callId, reservation, settledEstimatedUsd: settlements.get(callId) ?? null }]);
  }
  const trace = decisions.map((event, index) => {
    const data = object(event.data);
    const id = typeof data.id === "string" ? data.id : `legacy-invalid-${index}`;
    const hostedAccounting = hostedByParent.get(id) ?? [];
    return { schemaVersion: 1, taskId: options.taskId, evidenceKind: options.evidenceKind,
      decisionId: id, decision: data, engineCalls: engines.get(id) ?? [],
      responses: responses.get(id) ?? [], outcome,
      accounting: { codingReservation: reservations.get(id) ?? null, codingSettledEstimatedUsd: settlements.get(id) ?? null,
        hostedDecisionCalls: hostedAccounting },
      completeness: { hasEngineInput: (engines.get(id)?.length ?? 0) > 0,
        responseCount: responses.get(id)?.length ?? 0,
        legacy: typeof data.startedAtMs !== "number" || typeof data.id !== "string" } };
  });
  let settledUsd = 0, retainedUsd = 0, hostedSettledUsd = 0, codingSettledUsd = 0, retainedCalls = 0;
  for (const [id, reservation] of reservations) {
    const settlement = settlements.get(id);
    if (settlement === undefined) { retainedUsd += reservation.usd; retainedCalls += 1; }
    else {
      settledUsd += settlement;
      if (reservation.purpose === "decision-engine") hostedSettledUsd += settlement;
      else codingSettledUsd += settlement;
    }
  }
  const decisionModels = new Map<string, Data>();
  for (const [id, reservation] of reservations) {
    if (reservation.purpose !== "decision-engine") continue;
    const model = ref(reservation.model) ? reservation.model : { provider: "unknown", id: "unknown" };
    const group = decisionModels.get(key(model)) ?? { ...model, calls: 0, settledEstimatedUsd: 0, retainedAllowanceUsd: 0 };
    group.calls += 1;
    const settlement = settlements.get(id);
    if (settlement === undefined) group.retainedAllowanceUsd += reservation.usd;
    else group.settledEstimatedUsd += settlement;
    decisionModels.set(key(model), group);
  }
  const models = new Map<string, Data>();
  const latencies: number[] = [];
  let usageMissing = 0, input = 0, output = 0, cacheRead = 0, cacheWrite = 0;
  let dispatched = 0, committedSwitches = 0, successfulSwitches = 0, missingLatencies = 0;
  let baselineKnownUsd = 0, baselineMissingCalls = 0;
  const startTimes: number[] = [];
  for (const row of trace) {
    const decision = row.decision;
    if (time(decision.startedAtMs)) startTimes.push(decision.startedAtMs);
    if (decision.blocked === true) continue;
    dispatched += 1;
    if (decision.switched === true) committedSwitches += 1;
    const model = ref(decision.model) ? decision.model : { provider: "unknown", id: "unknown" };
    const groupKey = key(model);
    const group = models.get(groupKey) ?? { ...model, requests: 0, successfulResponses: 0, errorResponses: 0,
      abortedResponses: 0, missingOrAmbiguousResponses: 0, efforts: Object.create(null) as Record<string, number>,
      input: 0, output: 0, cacheRead: 0, cacheWrite: 0, settledEstimatedUsd: 0, retainedAllowanceUsd: 0 };
    group.requests += 1;
    const effort = typeof decision.chosenEffort === "string" ? decision.chosenEffort : "unknown";
    group.efforts[effort] = (group.efforts[effort] ?? 0) + 1;
    const settled = settlements.get(row.decisionId), reserved = reservations.get(row.decisionId);
    if (settled !== undefined) group.settledEstimatedUsd += settled;
    else if (reserved) group.retainedAllowanceUsd += reserved.usd;
    const response = row.responses.length === 1 ? row.responses[0] : undefined;
    if (!response || !sameModel(model, { provider: response.provider, id: response.model })) {
      group.missingOrAmbiguousResponses += 1;
      usageMissing += 1; baselineMissingCalls += 1; missingLatencies += 1;
      models.set(groupKey, group); continue;
    }
    if (successful(response)) { group.successfulResponses += 1; if (decision.switched === true) successfulSwitches += 1; }
    else if (response.stopReason === "aborted") group.abortedResponses += 1;
    else group.errorResponses += 1;
    if (response.aggregate !== true && time(response.completedAtMs) && time(decision.routedAtMs) && response.completedAtMs >= decision.routedAtMs) {
      latencies.push(response.completedAtMs - decision.routedAtMs);
    } else missingLatencies += 1;
    if (successful(response) && validUsage(response.usage)) {
      const u = response.usage;
      input += u.input; output += u.output; cacheRead += u.cacheRead; cacheWrite += u.cacheWrite;
      for (const field of ["input", "output", "cacheRead", "cacheWrite"]) group[field] += u[field];
      const baseline = object(decision.baselinePriceSnapshot);
      const cost = sameModel(baseline, options.baselineModel) && priceFields(baseline.cost)
        ? reportedUsageUsd(u, { provider: baseline.provider, id: baseline.id, contextWindow: 1, maxTokens: 1, cost: { input: baseline.cost.input, output: baseline.cost.output } }) : undefined;
      if (cost === undefined) baselineMissingCalls += 1;
      else baselineKnownUsd += cost;
    } else { usageMissing += 1; baselineMissingCalls += 1; }
    models.set(groupKey, group);
  }
  latencies.sort((a, b) => a - b);
  const middle = Math.floor(latencies.length / 2);
  const medianLatencyMs = latencies.length === 0 ? null : latencies.length % 2 ? latencies[middle] : (latencies[middle - 1] + latencies[middle]) / 2;
  const totalInput = input + cacheRead + cacheWrite;
  const totalsValid = [input, output, cacheRead, cacheWrite, totalInput].every(count);
  const endMs = outcome.status !== "unknown" && outcome.atMs !== null ? outcome.atMs : options.nowMs;
  const earliest = startTimes.length === trace.length && trace.length > 0 ? Math.min(...startTimes) : null;
  const assistantMessages = entries.filter((e) => e.type === "message" && e.message?.role === "assistant").length;
  const responseCount = [...responses.values()].reduce((sum, values) => sum + values.length, 0);
  const decisionIds = new Set(trace.map((row) => row.decisionId));
  const ledgerTotal = taskBudgetUsed(entries);
  const ledgerValid = ledgerTotal !== undefined;
  const targetObservations = trace.flatMap(row => {
    const d = row.decision;
    const r = row.responses.length === 1 ? row.responses[0] : undefined;
    return d.blocked !== true && r && sameModel(d.model, { provider: r.provider, id: r.model }) &&
      Number.isSafeInteger(d.latencyTargetMs) && d.latencyTargetMs > 0 && time(d.startedAtMs) && time(r.completedAtMs) && r.completedAtMs >= d.startedAtMs
      ? [{ targetMs: d.latencyTargetMs, elapsedMs: r.completedAtMs - d.startedAtMs }] : [];
  });
  const targetValues = [...new Set(targetObservations.map(o=>o.targetMs))];
  const receipt = {
    schemaVersion: 1, taskId: options.taskId, generatedAtMs: options.nowMs, evidenceKind: options.evidenceKind,
    scope: "all branches of one Pi session; routed requests only", outcome,
    decisions: { total: trace.length, dispatched, dispatchCountBasis: "unblocked routing choices; not verified HTTP requests", blocked: trace.length - dispatched, committedModelSwitches: committedSwitches, successfulModelSwitches: successfulSwitches },
    modelMix: [...models.values()].sort((a, b) => key(a as ModelRef).localeCompare(key(b as ModelRef))),
    decisionModelMix: [...decisionModels.values()],
    accounting: { basis: "published/catalog estimates; not a verified bill", ledgerValid, routedLedgerReconciled: ledgerValid && retainedCalls === 0,
      settledEstimatedUsd: ledgerValid ? money(settledUsd) : null, knownSettledSubtotalUsd: money(settledUsd),
      codingSettledEstimatedUsd: money(codingSettledUsd), hostedDecisionSettledEstimatedUsd: money(hostedSettledUsd),
      retainedAllowanceUsd: ledgerValid ? money(retainedUsd) : null, knownRetainedSubtotalUsd: money(retainedUsd), retainedCalls, ledgerTotalUsd: ledgerTotal ?? null },
    usage: { input, cacheRead, cacheWrite, output, missingOrUntrustedCalls: usageMissing,
      totalsValid, cacheHitRate: totalsValid && usageMissing === 0 && totalInput > 0 ? cacheRead / totalInput : null,
      basis: "successful Pi-normalized usage; zero fields may mean provider omission" },
    latencyTarget: { targetMs: targetValues.length === 1 ? targetValues[0] : null,
      observedCalls: targetObservations.length, metCalls: targetObservations.filter(o=>o.elapsedMs <= o.targetMs).length,
      missedCalls: targetObservations.filter(o=>o.elapsedMs > o.targetMs).length, unknownCalls: dispatched - targetObservations.length,
      basis: "routing start to correlated message_end; record-only target, not a deadline or SLA" },
    timing: { medianCallLatencyMs: medianLatencyMs, measuredCalls: latencies.length, missingCalls: missingLatencies,
      latencyBasis: "routing choice to correlated message_end; includes provider preparation and compaction",
      sessionWallClockMs: earliest !== null && endMs >= earliest ? endMs - earliest : null,
      wallClockBasis: "first recorded routing attempt to reported outcome or snapshot; includes idle/wait time" },
    pinnedBaseline: { model: options.baselineModel, estimatedUsd: baselineMissingCalls === 0 && dispatched > 0 ? money(baselineKnownUsd) : null,
      knownSubtotalEstimatedUsd: money(baselineKnownUsd), missingCalls: baselineMissingCalls,
      basis: "same successful observed token counts at the pinned model's recorded catalog rates; all input at base input price; estimate only",
      limitations: "not a pinned-model run; ignores changed behavior, reasoning length, cache reuse and task success" },
    coverage: { assistantMessagesInSession: assistantMessages, correlatedResponseRecords: responseCount,
      possiblyUntrackedAssistantMessages: Math.max(0, assistantMessages - responseCount),
      configurationRecords: events.filter((e) => e.type === "routed-harness-configuration").length,
      hostedCallsMissingParent: [...reservations.values()].filter((r) => r.purpose === "decision-engine" && !decisionIds.has(r.routingDecisionId)).length,
      orphanEngineRecords: events.filter((e) => e.type === "routed-harness-engine" && !decisionIds.has(object(e.data).decisionId)).length,
      note: "physical selection (/route off) bypasses routed accounting; direct calls may retain uncorrelated allowances" },
  };
  return { trace, events, receipt };
}
function priceFields(value: unknown): boolean { return validUsd(object(value).input) && validUsd(object(value).output); }

export function formatReceipt(receipt: ReturnType<typeof buildEvidence>["receipt"]) {
  const usd = (value: number | null) => value === null ? "unknown" : `$${value.toFixed(6)}`;
  return `Task receipt (session snapshot; ${receipt.evidenceKind}): outcome ${receipt.outcome.status} (${receipt.outcome.source}). ` +
    `${receipt.decisions.dispatched} routed selections, ${receipt.decisions.blocked} blocked, ${receipt.decisions.committedModelSwitches} committed model switches. ` +
    `Settled estimate ${usd(receipt.accounting.settledEstimatedUsd)}; retained allowances ${usd(receipt.accounting.retainedAllowanceUsd)}; ledger ${usd(receipt.accounting.ledgerTotalUsd)}. ` +
    `Model mix: ${receipt.modelMix.map((m) => `${m.provider}/${m.id}: ${m.requests}`).join(", ") || "none"}. ` +
    `Cache hit rate: ${receipt.usage.cacheHitRate === null ? "unknown" : `${(receipt.usage.cacheHitRate * 100).toFixed(1)}%`}. ` +
    `Latency target: ${receipt.latencyTarget.targetMs ?? "unknown"}ms; ${receipt.latencyTarget.metCalls} met, ${receipt.latencyTarget.missedCalls} missed, ${receipt.latencyTarget.unknownCalls} unknown (record-only). ` +
    `Pinned baseline (same-token estimate): ${usd(receipt.pinnedBaseline.estimatedUsd)}. Not a bill or benchmark success evidence.`;
}

export function exportEvidence(directory: string, bundle: ReturnType<typeof buildEvidence>) {
  const contents = {
    "decisions.jsonl": bundle.trace.map((row) => JSON.stringify(row)).join("\n") + (bundle.trace.length ? "\n" : ""),
    "events.jsonl": bundle.events.map((row) => JSON.stringify(row)).join("\n") + (bundle.events.length ? "\n" : ""),
    "receipt.json": JSON.stringify(bundle.receipt, null, 2) + "\n",
  };
  const root = resolve(directory);
  mkdirSync(root, { recursive: true, mode: 0o700 });
  const output = mkdtempSync(join(root, "route-"));
  try {
    for (const [name, content] of Object.entries(contents)) writeFileSync(join(output, name), content, { flag: "wx", mode: 0o600 });
  } catch (error) { rmSync(output, { recursive: true, force: true }); throw error; }
  return { directory: output, decisions: join(output, "decisions.jsonl"), events: join(output, "events.jsonl"), receipt: join(output, "receipt.json") };
}
