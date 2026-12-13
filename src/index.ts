import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { readFileSync, realpathSync, writeFileSync } from "node:fs";
import { recommendRoute, type EffortState } from "./routing/rules-engine.ts";
import { evaluatePolicy, sensitiveDirectory } from "./routing/policy.ts";
import { effortLevels, isEffortLevel } from "./routing/request-boundary.ts";
import { taskBudgetUsed, type PricedModel } from "./routing/budget.ts";
import { taskExcerpt, rulesEngine, type EngineResult } from "./routing/decision-engine.ts";
import { ClefError, validateEngineSettings } from "./routing/clef-engine.ts";
import { runDecisionEngine } from "./routing/run-engine.ts";
import { randomUUID, createHash } from "node:crypto";
import { join, resolve, basename } from "node:path";
import { fileURLToPath } from "node:url";
import { runSubtask, validateSubtaskSpec } from "./routing/subtask.ts";
import { tmpdir } from "node:os";
import { buildEvidence, exportEvidence, formatReceipt, latestTaskOutcome } from "./routing/reporting.ts";
import { allowedEfforts, selectPhysicalModel, type CodingChoice } from "./routing/model-selection.ts";
import { googleToolContinuationAdapter } from "./providers/google-tool-continuation.ts";
import { createTestCommandRecognizer, isWorkFailure } from "./routing/test-command.ts";
import { evaluateSettleGuard } from "./routing/settle-guard.ts";
import { checkInterfaceContracts, formatInterfaceReminder, parseInterfaceContracts } from "./routing/interface-contract.ts";
import { boundedModel, capResponsesPayload, codingAuthReady, loadModelPool } from "./routing/model-pool.ts";
import { registerCloudflareCoding } from "./providers/cloudflare-coding.ts";
import { latencyObservation } from "./routing/switch-policy.ts";
import { initialSignalState, restoreSignalState, validateSignalState, worktreeRevision, classifyQuotaError, retryAfterTime, type EarlyObservation, type PendingTest, type SignalState } from "./routing/session-state.ts";
import { CLEF_MODEL, CLEF_CALL_ALLOWANCE_USD } from "./routing/clef-engine.ts";
import { evaluationTransportControl, resumeRoutingQuota } from "./routing/evaluation-transport.ts";
import { SharedBudget, SharedBudgetError } from "./routing/shared-budget.ts";
import { CacheTracker, estimateCacheCall, reserveCacheCallUsd, reportedCacheUsageUsd, modelKey, unknownCacheProfile, type CacheRequest } from "./routing/cache.ts";

export default function (pi: ExtensionAPI) {
  const pool = loadModelPool(process.env.ROUTER_MODEL_POOL, file =>
    JSON.parse(readFileSync(new URL(`../config/${file}`, import.meta.url), "utf8")), process.env.ROUTER_ALLOW_OPENAI_API);
  const { policy, reporting, routing, cacheProfiles, openaiMaxOutputTokens } = pool;
  const requireWorkspaceAction = pool.name === "openai-mini" && process.env.ROUTER_REQUIRE_WORKSPACE_ACTION === "1";
  const workspaceEndEntry = "routed-harness-workspace-action";
  const testGateEntry = "routed-harness-test-gate";
  const interfaceGateEntry = "routed-harness-interface-gate";
  function codingModel(ctx: ExtensionContext, config: CodingChoice) {
    const model = ctx.modelRegistry.find(config.provider, config.model);
    return model && boundedModel(model, openaiMaxOutputTokens);
  }
  const useCloudflare = pool.name === "cloudflare-google";
  const engineSettings = validateEngineSettings(JSON.parse(
    readFileSync(new URL("../config/decision-engine.json", import.meta.url), "utf8"),
  ));
  if (!useCloudflare && engineSettings.selected === "clef-flash") throw new Error("This model pool requires a local decision engine.");
  function evidenceKind(ctx: ExtensionContext): "development" | "scripted-offline" {
    const metadata = ctx.sessionManager.getEntries().find((e) => e.type === "custom" && e.customType === "routed-harness-task-metadata");
    const saved = metadata?.type === "custom" ? (metadata.data as { evidenceKind?: unknown })?.evidenceKind : undefined;
    return (saved ?? process.env.ROUTER_EVIDENCE_KIND) === "scripted-offline" ? "scripted-offline" : "development";
  }
  function snapshot(ctx: ExtensionContext) {
    const sharedSnapshot = shared(ctx)?.snapshot();
    const sharedSummary = sharedSnapshot ? { taskId: sharedSnapshot.taskId, limitUsd: sharedSnapshot.limitUsd,
      usedUsd: sharedSnapshot.usedUsd, retainedUsd: sharedSnapshot.retainedUsd, sensitiveFloor: sharedSnapshot.sensitive, pause: sharedSnapshot.pause,
      basis: "all participating sessions; published/catalog estimates, not a bill" } : null;
    if (sharedSummary) pi.appendEntry("routed-harness-shared-budget", sharedSummary);
    const bundle = buildEvidence(ctx.sessionManager.getEntries(), { taskId: ctx.sessionManager.getSessionId(),
      baselineModel: reporting.baselineModel, evidenceKind: evidenceKind(ctx), nowMs: Date.now() });
    return { ...bundle, receipt: { ...bundle.receipt, sharedBudget: sharedSummary } };
  }
  function showReceipt(ctx: ExtensionContext) {
    const bundle = snapshot(ctx);
    pi.appendEntry("routed-harness-receipt", bundle.receipt);
    ctx.ui.notify(formatReceipt(bundle.receipt), "info");
    return bundle;
  }
  // Explicit task identity is shared by all participating Pi sessions/containers.
  // Compose supplies a persistent store and a conservative workspace default.
  let sharedBudget: SharedBudget | undefined;
  function shared(ctx: ExtensionContext) {
    const taskId = process.env.ROUTER_TASK_ID;
    const directory = process.env.ROUTER_BUDGET_DIR;
    if (!taskId && !directory) return undefined;
    if (!taskId || !directory) throw new Error("Shared budget requires ROUTER_TASK_ID and ROUTER_BUDGET_DIR.");
    sharedBudget ??= new SharedBudget(directory, taskId, policy.budget.maxEstimatedUsdPerTask);
    sharedBudget.reconcile(ctx.sessionManager.getEntries(), ctx.sessionManager.getSessionId());
    if (sharedBudget.snapshot().sensitive) { sensitivePathSeen = true; sensitiveDirectorySeen ??= "shared task floor"; }
    return sharedBudget;
  }
  function budgetEntries(ctx: ExtensionContext) {
    return shared(ctx)?.snapshot().entries ?? ctx.sessionManager.getEntries();
  }
  function appendBudget(type: string, data: any, ctx: ExtensionContext) {
    const ledger = shared(ctx);
    if (type === "routed-harness-budget-reserved") {
      const configured = routing.candidates.find(c=>c.provider===data.model?.provider && c.model===data.model?.id);
      if (data.purpose === "decision-engine") ledger?.reserve(data.decisionId, data.usd, ctx.sessionManager.getSessionId(), false, { kind: "decision-engine" });
      else {
        if (!configured || !isEffortLevel(data.effort)) throw new Error("Cannot reserve coding work without resolved tier and effort.");
        ledger?.reserve(data.decisionId, data.usd, ctx.sessionManager.getSessionId(), false, { kind: "coding", tier: configured.tier, effort: data.effort });
      }
    }
    if (type === "routed-harness-budget-settled") ledger?.settle(data.decisionId, data.usd, ctx.sessionManager.getSessionId());
    pi.appendEntry(type, data);
  }
  const childId = process.env.ROUTER_CHILD_ID;
  const childSpec = childId ? validateSubtaskSpec(JSON.parse(readFileSync(process.env.ROUTER_CHILD_SPEC_PATH!, "utf8")), process.cwd(), policy.subtasks.maxSpecBytes) : undefined;
  const childReadPaths = new Set(childSpec?.files.map(file => realpathSync(resolve(process.cwd(), file))));
  let childRequestLedger: SharedBudget | undefined;
  let selectedEngine = engineSettings.selected;
  let pausedEngine: string | undefined;
  let lastEngineResult: EngineResult | undefined;
  let earlyEscalationAvailable = true;
  const floorEntryType = "routed-harness-sensitive-floor";
  if (useCloudflare) registerCloudflareCoding(pi, process.env);
  let adaptGoogleToolHistory: ReturnType<typeof googleToolContinuationAdapter>;
  pi.on("before_provider_request", (event) => {
    const adapted = adaptGoogleToolHistory?.(event.payload);
    const payload = (adapted ?? event.payload) as any;
    if (openaiMaxOutputTokens && routing.candidates.some(c => c.provider === "openai" && c.model === payload?.model)) {
      return capResponsesPayload(payload, childId ? policy.subtasks.maxOutputTokens : openaiMaxOutputTokens);
    }
    if (!childId) return adapted;
    if (payload.model === "@cf/zai-org/glm-4.7-flash") {
      const next = { ...payload, max_tokens: policy.subtasks.maxOutputTokens };
      delete next.max_completion_tokens;
      return next;
    }
    return { ...payload, config: { ...payload.config, maxOutputTokens: policy.subtasks.maxOutputTokens } };
  });
  const cacheProfile = (model: { provider: string; id: string }) => cacheProfiles.get(modelKey(model)) ?? unknownCacheProfile(model);
  const reservePhysical = (model: PricedModel) => reserveCacheCallUsd(model, cacheProfile(model));
  const cacheTracker = new CacheTracker();
  const pendingCacheRequests = new Map<string, CacheRequest>();
  let cacheStatus = "unknown; no local history";
  let compaction: { decisionId?: string; model?: PricedModel; effort?: string; attempts?: number; startedAtMs: number } | undefined;
  function resetCache(reason: string) {
    adaptGoogleToolHistory = undefined;
    const reset = cacheTracker.reset(reason);
    pendingCacheRequests.clear();
    cacheStatus = `unknown after ${reason}`;
    pi.appendEntry("routed-harness-cache-reset", { ...reset, atMs: Date.now(), affectedDecisionId: pendingDecisionId ?? null });
  }
  let lastBoundaryDecision: { id: string; effort: string; reason: string; config: CodingChoice } | undefined;
  let pendingDecisionId: string | undefined;
  const pendingBudgetModels = new Map<string, PricedModel>();
  const pendingStartedAt = new Map<string, number>();
  let lastLatency = "no correlated response yet";
  let sensitivePathSeen = false;
  let sensitiveDirectorySeen: string | undefined;
  const config = JSON.parse(
    readFileSync(new URL("../config/signals.json", import.meta.url), "utf8"),
  );
  if (
    !Array.isArray(config?.testCommands) ||
    !config.testCommands.every((command: unknown) => typeof command === "string" && command.trim().length > 0)
  ) {
    throw new Error("signals.json must contain a testCommands array of non-empty strings.");
  }
  const isTestCommand = createTestCommandRecognizer(config.testCommands);
  let completedToolCalls = 0;
  let recentEarlyEvidence: EarlyObservation[] = [];
  let toolFailureStreak = 0;
  let toolFailuresInWindow = 0;
  let testFailureStreak = 0;
  let testFailuresInWindow = 0;
  let latestTestPassed: boolean | undefined;
  let turnHadToolError = false;
  let successfulTurns = 0;
  const toolCommands = new Map<string, string>();
  const pendingTests = new Map<string, PendingTest>();
  let mutationEpoch = 0;
  let testRevision: string | null = null;
  let settleTestFailurePending = false;
  let testFailureAfterEdit = false;
  let restoredLifecycle = false;
  // Consecutive provider attempts for the current logical request. Pi retries a
  // failed request through the virtual-model callback with reason "retry"; this
  // counter is the router's own bound, independent of Pi's retry settings.
  let providerAttempts = 0;
  let signalRestoreError: string | undefined;
  let uncheckpointedQuota: { provider: string; model: string; nextCheckAtMs: number | null } | undefined;
  function currentRevision(ctx: ExtensionContext) {
    return worktreeRevision(ctx.cwd ?? process.cwd(), policy.lifecycle.freshness, process.env.ROUTER_BUDGET_DIR);
  }
  function signalSnapshot(): SignalState {
    return validateSignalState({ completedToolCalls, toolFailureStreak, toolFailuresInWindow, testFailureStreak, testFailuresInWindow,
      successfulTurns, latestTestPassed, turnHadToolError, earlyEscalationAvailable, mutationEpoch, testRevision, recentEarlyEvidence, pendingTests: [...pendingTests.values()] });
  }
  function saveSignals(ctx: ExtensionContext, reason: string) {
    pi.appendEntry("routed-harness-signals", { schemaVersion: 1, policyVersion: policy.version,
      sessionId: ctx.sessionManager.getSessionId(), reason, state: signalSnapshot(), atMs: Date.now() });
  }
  function restoreSignals(ctx: ExtensionContext) {
    const result = restoreSignalState(ctx.sessionManager.getEntries(), policy.version, currentRevision(ctx));
    ({ completedToolCalls, toolFailureStreak, toolFailuresInWindow, testFailureStreak, testFailuresInWindow,
      successfulTurns, latestTestPassed, turnHadToolError, earlyEscalationAvailable, mutationEpoch, testRevision, recentEarlyEvidence } = result.state);
    testFailureAfterEdit = latestTestPassed === false && mutationEpoch > 0;
    pendingTests.clear(); for (const t of result.state.pendingTests) pendingTests.set(t.id, t);
    signalRestoreError = undefined;
    saveSignals(ctx, `restored: ${result.source}; revision ${result.revision.reason}`);
  }
  function checkFreshness(ctx: ExtensionContext) {
    if (latestTestPassed !== true) return;
    const revision = currentRevision(ctx);
    if (!revision.digest || revision.digest !== testRevision) {
      latestTestPassed = undefined; testRevision = null; successfulTurns = 0;
      saveSignals(ctx, `test_freshness_invalidated: ${revision.reason}`);
    }
  }
  function restoreLatestChoice(ctx: ExtensionContext) {
    lastBoundaryDecision = undefined;
    for (const entry of ctx.sessionManager.getEntries()) {
      if (entry.type !== "custom" || entry.customType !== "routed-harness-decision") continue;
      const data = entry.data as any;
      const config = routing.candidates.find(c=>c.provider === data?.model?.provider && c.model === data?.model?.id);
      if (data?.reason !== "direct" && data?.blocked === false && typeof data.id === "string" && isEffortLevel(data.chosenEffort) && config) {
        if (lastBoundaryDecision?.config.tier === "higher" && config.tier === "economy") continue;
        lastBoundaryDecision = { id: data.id, effort: data.chosenEffort, config, reason: "Restored latest permitted choice across session chronology; tree navigation cannot downgrade a tier." };
      }
    }
    restoredLifecycle = true;
  }
  function markQuota(ctx: ExtensionContext, provider: string, model: string, nextCheckAtMs: number | null) {
    uncheckpointedQuota = { provider, model, nextCheckAtMs };
    pi.appendEntry("routed-harness-quota-observed", { provider, model, nextCheckAtMs, atMs: Date.now() });
    try {
      const ledger = shared(ctx);
      if (!ledger) throw new Error("Shared quota state unavailable.");
      const pause = ledger.pauseForQuota(provider, model, nextCheckAtMs);
      uncheckpointedQuota = undefined;
      pi.appendEntry("routed-harness-quota-pause", pause);
      saveSignals(ctx, "quota_pause");
      const bundle = exportEvidence(join(ledger.directory, "checkpoints", basename(ledger.file, ".json")), snapshot(ctx));
      const sessionFile = typeof ctx.sessionManager.getSessionFile === "function" ? ctx.sessionManager.getSessionFile() : undefined;
      writeFileSync(join(bundle.directory, "resume.json"), JSON.stringify({ version: 1, taskId: ledger.taskId, pause,
        sessionFile: sessionFile ?? null, sourceSessionId: ctx.sessionManager.getSessionId(), cwd: ctx.cwd ?? process.cwd(),
        state: signalSnapshot(), sensitiveFloor: sensitivePathSeen,
        nextAction: "Confirm provider availability, reopen the saved Pi session if needed, then /route resume quota-available. No automatic retry or paid fallback." }, null, 2)+"\n", { mode: 0o600, flag: "wx" });
      pi.appendEntry("routed-harness-checkpoint", { pauseId: pause.id, directory: bundle.directory, sessionFile: sessionFile ?? null, atMs: Date.now() });
      ctx.ui.notify(`Task paused for quota/rate limit. Checkpoint: ${bundle.directory}. No paid fallback. Resume only after resolving availability with /route resume quota-available.`, "warning");
    } catch {
      ctx.ui.notify("Quota pause could not save a complete checkpoint. Dispatch stays blocked until shared storage and quota state are reconciled.", "error");
    } finally { ctx.abort(); }
  }

  function signals() {
    const window = policy.escalation.earlyEvidenceToolWindow;
    const recent = window ? recentEarlyEvidence.slice(-window) : [];
    return { toolFailureStreak, toolFailuresInWindow, testFailureStreak, testFailuresInWindow, successfulTurns,
      latestTestPassed, earlyEscalationAvailable, testFailureAfterEdit,
      ...(window ? {
        recentFailedTests: recent.filter(item => item === "test_failure").length,
        recentFailedWork: recent.filter(item => item === "work_failure").length,
      } : {}) };
  }

  function messageText(message: any): string {
    const content = message?.message?.content ?? message?.content;
    if (typeof content === "string") return content;
    if (Array.isArray(content)) return content.map(part => typeof part?.text === "string" ? part.text : "").join("\n");
    return "";
  }

  function taskText(messages: readonly any[]): string {
    return messages.filter(message => (message?.role ?? message?.message?.role) === "user")
      .map(messageText).join("\n");
  }

  function effortChanged(previous: string, next: string) {
    if (next !== previous) successfulTurns = 0;
    if (effortLevels.indexOf(next as typeof effortLevels[number]) > effortLevels.indexOf(previous as typeof effortLevels[number])) {
      testFailuresInWindow = 0;
      toolFailuresInWindow = 0;
      recentEarlyEvidence = [];
      earlyEscalationAvailable = false;
      pi.appendEntry("routed-harness-effort-increased", { earlyEscalationAvailable: false });
    }
  }

  pi.registerVirtualModel<{ effort: string; selectedEffort: string; model?: { provider: string; id: string } }>({
    provider: "routed-harness",
    id: "auto",
    name: "Routed Harness",
    thinkingLevels: ["off", "minimal", "low", "medium", "high"],
    async route(request, ctx) {
      adaptGoogleToolHistory = undefined;
      const id = randomUUID();
      const startedAtMs = Date.now();
      let decisionRecorded = false;
      let phase = "preflight";
      let failureCode = "routing_error";
      try {
        // Harbor's max-turns extension aborts at turn_end, but Pi can still
        // enter its virtual-model callback once more. The abort signal is the
        // request boundary: record the blocked attempt without adding another
        // routing decision, so a strict decision-count cap still holds.
        if (request.reason !== "direct" && ctx.signal?.aborted) {
          pi.appendEntry("routed-harness-request-boundary", { id, atMs: startedAtMs, reason: request.reason,
            code: "run_aborted", action: "blocked_before_engine_or_budget", liveRequestSent: false });
          decisionRecorded = true;
          throw new Error("Request boundary closed: Pi aborted the active run. No further routed request is allowed.");
        }
        // Pi may retry a failed provider request independently of the router's
        // settings. Bound the attempts per logical decision before the engine or
        // budget runs, so a retry storm cannot reserve or spend without limit.
        if (request.reason === "retry") providerAttempts += 1;
        else if (request.reason !== "direct") providerAttempts = 1;
        else if (compaction) compaction.attempts = (compaction.attempts ?? 0) + 1;
        if (providerAttempts > policy.retries.maxProviderAttemptsPerDecision ||
            (compaction?.attempts ?? 0) > policy.retries.maxProviderAttemptsPerDecision) {
          const attempts = request.reason === "direct" ? compaction?.attempts : providerAttempts;
          pi.appendEntry("routed-harness-request-boundary", { id, atMs: startedAtMs, reason: request.reason,
            code: "provider_attempt_limit", attempts: attempts ?? null, limit: policy.retries.maxProviderAttemptsPerDecision,
            action: "blocked_before_engine_or_budget", liveRequestSent: false });
          decisionRecorded = true;
          throw new Error(`Provider attempt limit reached (${attempts} > ${policy.retries.maxProviderAttemptsPerDecision}). No further request was sent for this decision.`);
        }
        if (request.reason !== "direct" && latestTaskOutcome(ctx.sessionManager.getEntries()).status !== "unknown") {
          pi.appendEntry("routed-harness-outcome", { status: "unknown", source: "routing_resumed", atMs: startedAtMs });
        }
        const taskLedger = shared(ctx);
        if (!taskLedger) throw new Error("Routed dispatch requires ROUTER_TASK_ID and persistent ROUTER_BUDGET_DIR; session-only budgets cannot enforce the shared task ceiling.");
        if (signalRestoreError) { failureCode = "signal_state_invalid"; throw new Error(signalRestoreError); }
        if (uncheckpointedQuota || taskLedger.snapshot().pause || evaluationTransportControl()?.snapshot().pause) { failureCode = "task_paused"; throw new Error("Task paused for quota/rate limit. Resolve access and use /route resume quota-available; no automatic fallback."); }
        if (request.reason !== "direct") checkFreshness(ctx);
        if (childId) {
          childRequestLedger ??= new SharedBudget(process.env.ROUTER_BUDGET_DIR!, `${process.env.ROUTER_TASK_ID}:child:${childId}`, policy.budget.maxEstimatedUsdPerTask, policy.subtasks.maxRequests);
          childRequestLedger.reserve(id, 0, ctx.sessionManager.getSessionId(), true);
        }
        if (request.reason === "direct") resetCache("direct_request_context");
        const protectedChoice = request.reason !== "direct" && restoredLifecycle ? lastBoundaryDecision : undefined;
        const reference = protectedChoice ? { provider: protectedChoice.config.provider, id: protectedChoice.config.model } : request.state?.model ?? request.previous?.model ?? { provider: routing.provider, id: routing.model };
        const currentConfig = routing.candidates.find((c) => c.provider === reference.provider && c.model === reference.id);
        if (!currentConfig) throw new Error("Saved physical model is not in the configured pool. Reconcile routing state before continuing.");
        const model = codingModel(ctx, currentConfig);
        if (!model) throw new Error("Current physical model is not in Pi's catalog.");
        const { getSupportedThinkingLevels } = await import("@earendil-works/pi-ai/compat");
        const current = pool.name === "openai-mini" && currentConfig.tier === "economy" ? currentConfig.initialEffort
          : protectedChoice?.effort ?? (request.state && request.state.selectedEffort === request.thinkingLevel
          ? request.state.effort
          : request.state ? request.thinkingLevel : request.previous?.thinkingLevel ?? currentConfig.initialEffort);
        const input = request.reason === "direct"
          ? { toolFailureStreak: 0, testFailureStreak: 0, successfulTurns: 0 }
          : { ...signals(), ...(settleTestFailurePending ? { unresolvedTestFailureAtSettle: true } : {}),
              ...(requireWorkspaceAction && !childId &&
              ctx.sessionManager.getEntries().some(entry => entry.type === "custom" &&
                entry.customType === workspaceEndEntry && (entry.data as { action?: string })?.action === "escalate")
            ? { noWorkspaceActionAfterReminder: true } : {}) };
        const available = ctx.modelRegistry.getAvailable();
        const candidates = routing.candidates.flatMap((config) => {
          const physical = codingModel(ctx, config);
          return physical ? [{ config, model: physical, supported: getSupportedThinkingLevels(physical),
            ready: codingAuthReady(physical, available, m => ctx.modelRegistry.isUsingOAuth(m), process.env) }] : [];
        });
        const source = candidates.find((c) => c.config.provider === currentConfig.provider && c.config.model === currentConfig.model)!;
        const effort = { current, supported: allowedEfforts(currentConfig, getSupportedThinkingLevels(model)) };
        const engineInput = {
          signals: input, effort, currentModel: { provider: model.provider, id: model.id },
          failureThreshold: policy.escalation.newFailuresBeforeStepUp,
          cooldownThreshold: policy.cooldown.successfulTurnsBeforeStepDown,
          taskExcerpt: taskExcerpt(request.messages, engineSettings.clef.maxTaskExcerptChars),
          signal: request.signal,
        };
        phase = "engine";
        let engineResult: EngineResult;
        const { signal: _signal, ...recordedInput } = engineInput;
        try {
          if (selectedEngine === "clef-flash" && pausedEngine && request.reason !== "direct") throw new ClefError(pausedEngine);
          engineResult = request.reason === "direct"
            ? { ...await rulesEngine.decide(engineInput), skippedReason: "Direct calls use deterministic floors and limits without consulting a hosted engine." }
            : await runDecisionEngine(engineInput, { ...engineSettings, selected: selectedEngine }, policy, {
                entries: () => budgetEntries(ctx),
                append: (type, data) => appendBudget(type, { ...data as Record<string, unknown>, routingDecisionId: id }, ctx),
              }, reservePhysical(model), {
                accountId: process.env.CLOUDFLARE_ACCOUNT_ID,
                apiToken: process.env.CLOUDFLARE_API_TOKEN,
              });
          lastEngineResult = engineResult;
          pi.appendEntry("routed-harness-engine", { decisionId: id, atMs: Date.now(), selectedEngine, input: recordedInput, result: engineResult });
        } catch (error) {
          const code = error instanceof ClefError ? error.code : "engine_error";
          failureCode = code;
          if (selectedEngine === "clef-flash") {
            pausedEngine = code;
            pi.appendEntry("routed-harness-engine-pause", { code });
          }
          pi.appendEntry("routed-harness-engine", { decisionId: id, atMs: Date.now(), selectedEngine, input: recordedInput, errorCode: code, blocked: true });
          if (code === "quota_or_rate_limit") markQuota(ctx, CLEF_MODEL.provider, CLEF_MODEL.id, null);
          throw new Error(`Request paused: decision engine ${selectedEngine} (${code}). No automatic engine fallback. Use /route engine rules to select local rules, or /route engine clef-flash after resolving access/availability.`);
        }
        phase = "policy_and_budget";
        const nowMs = Date.now();
        const priceCache = (physical: PricedModel, requestedEffort: string) => {
          const snapshot = cacheTracker.capture(request.messages, physical, requestedEffort, nowMs);
          const profile = cacheProfile(physical);
          const evidence = cacheTracker.describe(request.messages, snapshot, profile);
          return { snapshot, estimate: estimateCacheCall(physical, evidence, profile, snapshot.outputTokensEstimate) };
        };
        const choice = selectPhysicalModel(policy, input, source, effort, sensitivePathSeen,
          engineResult.advice, candidates, taskBudgetUsed(budgetEntries(ctx)), (physical, target) => priceCache(physical, target).estimate, request.reason === "direct" && compaction ? 2 : 1, reservePhysical);
        const budget = choice.budget;
        const stayCache = priceCache(model, current);
        const selectedCache = choice.model && choice.effort ? priceCache(choice.model, choice.effort) : undefined;
        const stayTotal = stayCache.estimate.nextCallEstimatedUsd;
        const switchTotal = choice.switched ? selectedCache?.estimate.nextCallEstimatedUsd ?? null : null;
        const cacheComparison = { stay: stayCache.estimate, selected: selectedCache?.estimate ?? null,
          switchMinusStayUsd: switchTotal !== null && stayTotal !== null ? switchTotal - stayTotal : null,
          affectsDispatch: true, note: "Cache forecasts gate discretionary model switches; mandatory floors/failures still require a full-capacity shared-budget allowance." };
        if (choice.effort && choice.model && choice.config) {
          // Commit the shared reservation atomically before logging dispatch.
          // A racing session may consume the remaining budget after selection.
          appendBudget("routed-harness-budget-reserved", {
            decisionId: id, usd: budget.nextCallReservedUsd, purpose: "coding",
            model: { provider: choice.model.provider, id: choice.model.id }, effort: choice.effort,
            basis: policy.budget.basis, policyVersion: policy.version,
          }, ctx);
        }
        pi.appendEntry("routed-harness-decision", {
          id, startedAtMs, routedAtMs: nowMs, policyVersion: policy.version, reason: request.reason,
          dispatchPriceSnapshot: choice.model ? { provider: choice.model.provider, id: choice.model.id,
            contextWindow: choice.model.contextWindow, maxTokens: choice.model.maxTokens,
            cost: { input: choice.model.cost.input, output: choice.model.cost.output }, cache: cacheProfile(choice.model),
            inputAllowanceBasis: "largest known base/read/write input rate; unknown cache prices are not filled in" } : null,
          baselinePriceSnapshot: (() => {
            const baseline = ctx.modelRegistry.find(reporting.baselineModel.provider, reporting.baselineModel.id);
            return baseline ? { provider: baseline.provider, id: baseline.id, cost: { input: baseline.cost.input, output: baseline.cost.output } } : null;
          })(),
          model: choice.model ? { provider: choice.model.provider, id: choice.model.id } : null,
          previousModel: { provider: model.provider, id: model.id }, switched: choice.switched,
          contextIntegrity: { modelChanged: choice.switched,
            foreignThinking: choice.switched ? "Pi drops thinking from a different provider/API/model; it is not transferred" : "same physical model",
            tools: choice.switched ? (useCloudflare ? "Pi normalizes tool IDs/results; imported GLM calls receive only a wire-level Google marker when needed" :
              "Pi normalizes imported Google tool IDs and results for OpenAI Responses.") : "Pi tool history retained",
            cacheGeneration: stayCache.snapshot.generation,
            contextOwner: "Pi; plugin does not replace ordinary prompts/history" },
          cacheComparison, switchPolicy: choice.switchPolicy, latencyTargetMs: request.reason === "direct" ? null : policy.latency.targetMsPerCall,
          dispatchOperation: request.reason === "direct" && compaction ? "compaction-summary-batch" : "single-request",
          plannedProviderCallsPerAttempt: request.reason === "direct" && compaction ? 2 : 1,
          providerAttempt: request.reason === "direct" ? compaction?.attempts ?? null : providerAttempts,
          maxProviderAttemptsPerDecision: policy.retries.maxProviderAttemptsPerDecision,
          providerRetryCoverage: "router-bounded automatic retries; each attempt reserves capacity; provider/SDK-internal retries are separate settings", estimates: choice.estimates, considered: choice.considered, targetPolicy: choice.targetPolicy,
          previousEffort: current, signals: input, engineAdvice: engineResult.advice, engineResult,
          policyDecision: choice.policyDecision, dispatchLimits: choice.dispatchLimits, budget, chosenEffort: choice.effort ?? null,
          blocked: choice.effort === undefined,
        });
        decisionRecorded = true;
        settleTestFailurePending = false;
        if (!choice.effort || !choice.model || !choice.config) throw new Error(choice.reason);
        if (request.reason === "direct" && compaction) Object.assign(compaction, { decisionId: id, model: choice.model, effort: choice.effort });
        // The returned choice is committed to this request, not to virtual selection.
        // Do not consume task failure evidence for direct calls such as compaction.
        if (request.reason !== "direct") {
          effortChanged(current, choice.effort);
          if (choice.switched) {
            successfulTurns = 0;
            toolFailuresInWindow = 0;
            testFailuresInWindow = 0;
            recentEarlyEvidence = [];
            earlyEscalationAvailable = false;
            testFailureAfterEdit = false;
            pi.appendEntry("routed-harness-effort-increased", { earlyEscalationAvailable: false, reason: "model_escalation" });
          }
          lastBoundaryDecision = { id, effort: choice.effort, reason: choice.reason, config: choice.config };
          pendingDecisionId = id;
          pendingBudgetModels.set(id, choice.model);
          pendingStartedAt.set(id, startedAtMs);
          if (selectedCache) pendingCacheRequests.set(id, selectedCache.snapshot);
          restoredLifecycle = false;
          saveSignals(ctx, "committed_route");
        }
        cacheStatus = selectedCache ? `${selectedCache.estimate.cache.state}: ${selectedCache.estimate.cache.reason}` : "unknown";
        ctx.ui.notify(`Route: ${choice.model.provider}/${choice.model.id}, ${current} -> ${choice.effort}. ${choice.reason}`, "info");
        phase = "dispatch_selected";
        adaptGoogleToolHistory = googleToolContinuationAdapter(choice.model, request.messages);
        return {
          model: choice.model,
          thinkingLevel: choice.effort,
          state: request.reason === "direct" ? undefined : {
            effort: choice.effort, selectedEffort: request.thinkingLevel,
            model: { provider: choice.model.provider, id: choice.model.id },
          },
        };
      } catch (error) {
        if (error instanceof SharedBudgetError) failureCode = error.code;
        if (!decisionRecorded) pi.appendEntry("routed-harness-decision", {
          id, startedAtMs, routedAtMs: Date.now(), policyVersion: policy.version,
          reason: request.reason, phase, errorCode: failureCode, blocked: true, model: null,
        });
        throw error;
      }
    },
  });

  pi.on("session_start", (_event, ctx) => {
    if (childId && (process.env.ROUTER_INHERITED_SENSITIVE === "1" || childSpec?.files.some(path => sensitiveDirectory(path, policy)))) {
      pi.appendEntry(floorEntryType, { directory: "inherited sub-task floor", policyVersion: policy.version });
    }
    // Conservatively retain any sensitive-path marker in this session file.
    const markers = ctx.sessionManager.getEntries().filter(
      (entry) => entry.type === "custom" && entry.customType === floorEntryType,
    );
    const allEntries = ctx.sessionManager.getEntries();
    if (!allEntries.some((e) => e.type === "custom" && e.customType === "routed-harness-task-metadata")) {
      pi.appendEntry("routed-harness-task-metadata", { taskId: ctx.sessionManager.getSessionId(),
        evidenceKind: evidenceKind(ctx), baselineModel: reporting.baselineModel, atMs: Date.now() });
    }
    pi.appendEntry("routed-harness-configuration", { atMs: Date.now(), testedPiVersion: "1.8.0", policy, routing,
      decisionEngine: engineSettings, reporting, cacheProfiles: [...cacheProfiles.values()], modelPool: pool.name, openaiMaxOutputTokens });
    earlyEscalationAvailable = !allEntries.some((entry) => entry.type === "custom" && entry.customType === "routed-harness-effort-increased");
    selectedEngine = engineSettings.selected;
    pausedEngine = undefined;
    lastEngineResult = undefined;
    for (const entry of allEntries) {
      if (entry.type !== "custom") continue;
      if (entry.customType === "routed-harness-engine-selection") {
        const data = entry.data as { selected?: unknown };
        if (data?.selected === "rules" || data?.selected === "failure-evidence" || (useCloudflare && data?.selected === "clef-flash")) { selectedEngine = data.selected; pausedEngine = undefined; }
      }
      if (entry.customType === "routed-harness-engine-pause") {
        const data = entry.data as { code?: unknown };
        if (typeof data?.code === "string") pausedEngine = data.code;
      }
      if (entry.customType === "routed-harness-quota-resume" && pausedEngine === "quota_or_rate_limit") pausedEngine = undefined;
    }
    sensitivePathSeen = markers.length > 0;
    sensitiveDirectorySeen = sensitivePathSeen ? "previously observed sensitive directory" : undefined;
    try { restoreSignals(ctx); } catch { signalRestoreError = "Persisted routing signals are invalid; reconcile before dispatch."; }
    restoreLatestChoice(ctx);
    uncheckpointedQuota = undefined;
    for (const entry of allEntries) {
      if (entry.type !== "custom") continue;
      if (entry.customType === "routed-harness-quota-observed") uncheckpointedQuota = entry.data as typeof uncheckpointedQuota;
      if (["routed-harness-quota-pause", "routed-harness-quota-resume"].includes(entry.customType)) uncheckpointedQuota = undefined;
    }
    if (markers.length) shared(ctx)?.raiseSensitiveFloor(policy.sensitivePaths.minimumEffort);
    shared(ctx);
    pendingDecisionId = undefined;
    pendingBudgetModels.clear();
    pendingStartedAt.clear();
    compaction = undefined;
    providerAttempts = 0;
    resetCache("session_start_or_reload");
    toolCommands.clear();
    ctx.ui.notify("Routed Harness loaded. Select routed-harness/auto or use /route on for model/effort routing.", "info");
  });

  pi.on("agent_start", (_event, ctx) => {
    if (latestTaskOutcome(ctx.sessionManager.getEntries()).status !== "unknown") {
      pi.appendEntry("routed-harness-outcome", { status: "unknown", source: "agent_work_resumed", atMs: Date.now() });
    }
  });

  pi.on("agent_before_settle", (event, ctx) => {
    if (!requireWorkspaceAction || childId || mutationEpoch > 0 || event.outcome !== "completed" ||
        event.continue || ctx.signal?.aborted ||
        ctx.model?.provider !== "routed-harness" || ctx.model.id !== "auto" ||
        lastBoundaryDecision?.config.tier !== "economy") return;
    const lastMessage = event.context.contextMessages.at(-1);
    if (lastMessage?.role !== "assistant" || lastMessage.stopReason !== "stop" ||
        lastMessage.model !== lastBoundaryDecision.config.model) return;
    const previous = ctx.sessionManager.getEntries().findLast(entry =>
      entry.type === "custom" && entry.customType === workspaceEndEntry);
    const checkpoint = previous?.type === "custom" ? previous.data as { decisionId: string; action: string } : undefined;
    if (checkpoint?.action === "escalate" || checkpoint?.decisionId === lastBoundaryDecision.id) return;
    const action = checkpoint ? "escalate" : "remind";
    return { continue: true, entries: [
      { type: "custom", customType: workspaceEndEntry, data: { action, decisionId: lastBoundaryDecision.id } },
      { type: "custom_message", customType: workspaceEndEntry, display: true,
        content: "This task requires a change in the workspace. Use the available tools to inspect the files, make the requested change, and run relevant tests before giving your final response." },
    ] };
  });

  pi.on("agent_before_settle", (event, ctx) => {
    if (childId || event.outcome !== "completed" || event.continue || ctx.signal?.aborted) return;
    if (requireWorkspaceAction && mutationEpoch === 0) return;
    if (ctx.model?.provider !== "routed-harness" || ctx.model.id !== "auto" || !lastBoundaryDecision) return;
    const lastMessage = event.context.contextMessages.at(-1);
    if (lastMessage?.role !== "assistant" || lastMessage.stopReason !== "stop" ||
        lastMessage.model !== lastBoundaryDecision.config.model) return;
    const prior = ctx.sessionManager.getEntries()
      .filter(entry => entry.type === "custom" && entry.customType === testGateEntry)
      .map(entry => entry.data as { action: string; mutationEpoch: number; decisionId?: string });
    const promptText = taskText(event.context.contextMessages) || taskText(ctx.sessionManager.getEntries());
    const contracts = parseInterfaceContracts(promptText);
    if (contracts.length) {
      let interfaceFailures: ReturnType<typeof checkInterfaceContracts> = [];
      try { interfaceFailures = checkInterfaceContracts(ctx.cwd ?? process.cwd(), contracts); } catch { /* skip unreadable tasks */ }
      const priorInterface = ctx.sessionManager.getEntries()
        .filter(entry => entry.type === "custom" && entry.customType === interfaceGateEntry);
      if (interfaceFailures.length && priorInterface.length < 2) return { continue: true, entries: [
        { type: "custom", customType: interfaceGateEntry, data: { action: "continue", failures: interfaceFailures,
          decisionId: lastBoundaryDecision.id } },
        { type: "custom_message", customType: interfaceGateEntry, display: true, content: formatInterfaceReminder(interfaceFailures) },
      ] };
    }
    const gate = evaluateSettleGuard({ mutationEpoch, latestTestPassed, testFailureStreak,
      decisionId: lastBoundaryDecision.id, prior });
    if (!gate) return;
    settleTestFailurePending = true;
    return { continue: true, entries: [
      { type: "custom", customType: testGateEntry, data: { action: gate.action, mutationEpoch,
        decisionId: lastBoundaryDecision.id, reason: gate.reason } },
      { type: "custom_message", customType: testGateEntry, display: true, content: gate.message },
    ] };
  });

  pi.on("agent_settled", (_event, ctx) => {
    if (ctx.sessionManager.getEntries().some((e) => e.type === "custom" && e.customType === "routed-harness-decision")) {
      const bundle = reporting.receiptOnAgentSettled ? showReceipt(ctx) : snapshot(ctx);
      if (reporting.autoExport) {
        const ledger = shared(ctx);
        if (ledger) {
          const exported = exportEvidence(join(ledger.directory, "evidence", basename(ledger.file, ".json")), bundle);
          pi.appendEntry("routed-harness-auto-export", { directory: exported.directory, atMs: Date.now(), outcome: bundle.receipt.outcome });
          ctx.ui.notify(`Routing evidence auto-exported: ${exported.directory}`, "info");
        }
      }
    }
  });

  pi.on("session_before_compact", (event) => {
    providerAttempts = 0;
    resetCache(`compaction_start_${event.reason}`);
    compaction = { startedAtMs: Date.now() };
  });
  pi.on("session_compact", (event, ctx) => {
    const completedAtMs = Date.now();
    const usage = event.compactionEntry.usage;
    if (compaction?.decisionId && compaction.model && !event.fromExtension) {
      const usd = reportedCacheUsageUsd(usage, compaction.model, cacheProfile(compaction.model));
      if (usd !== undefined) appendBudget("routed-harness-budget-settled", { decisionId: compaction.decisionId, usd, basis: policy.budget.basis }, ctx);
      pi.appendEntry("routed-harness-response", { decisionId: compaction.decisionId, completedAtMs,
        provider: compaction.model.provider, model: compaction.model.id, effort: compaction.effort,
        stopReason: "stop", usage, aggregate: true, purpose: "compaction-summary-batch",
        costLabel: "Pi-reported aggregate summary usage at catalog prices; not a bill or per-HTTP timing" });
    }
    pi.appendEntry("routed-harness-compaction", { reason: event.reason, willRetry: event.willRetry, fromExtension: event.fromExtension,
      tokensBefore: event.compactionEntry.tokensBefore, firstKeptEntryId: event.compactionEntry.firstKeptEntryId,
      summaryDigest: createHash("sha256").update(event.compactionEntry.summary).digest("hex"),
      usage, aggregateUsage: true, decisionId: compaction?.decisionId ?? null, completedAtMs });
    compaction = undefined;
    resetCache(`compaction_${event.reason}`);
  });
  pi.on("session_compact_failed", (event, ctx) => {
    pi.appendEntry("routed-harness-compaction", { reason: event.reason, failed: true, aborted: event.aborted,
      decisionId: compaction?.decisionId ?? null, allowancesRetained: true, atMs: Date.now() });
    if (compaction?.model && classifyQuotaError(event.errorMessage)) markQuota(ctx, compaction.model.provider, compaction.model.id, null);
    compaction = undefined;
    resetCache(`compaction_failed_${event.reason}`);
  });
  pi.on("session_tree", (_event, ctx) => {
    try { restoreSignals(ctx); } catch { signalRestoreError = "Persisted routing signals are invalid; reconcile before dispatch."; }
    restoreLatestChoice(ctx); shared(ctx);
    resetCache("session_tree_navigation");
  });
  pi.on("model_select", (event, ctx) => {
    resetCache("manual_model_selection");
    // Physical selection bypasses routed accounting. Record a warning when the
    // shared task is already paused or over its estimate; do not pretend this
    // observation blocks the request.
    const physical = event.model;
    if (!physical || (physical.provider === "routed-harness" && physical.id === "auto")) return;
    try {
      const snap = shared(ctx)?.snapshot();
      if (!snap) return;
      const paused = !!snap.pause;
      const overBudget = snap.usedUsd >= snap.limitUsd;
      if (paused || overBudget) pi.appendEntry("routed-harness-physical-selection", {
        provider: physical.provider, model: physical.id, source: event.source,
        sharedPaused: paused, overBudget, usedUsd: snap.usedUsd, limitUsd: snap.limitUsd,
        enforcement: "none; physical selection bypasses routed accounting", atMs: Date.now(),
      });
    } catch {
      // A broken ledger must not crash model selection; routed dispatch blocks itself.
    }
  });

  pi.on("tool_execution_start", (event, ctx) => {
    if (["edit", "write"].includes(event.toolName)) { mutationEpoch++; latestTestPassed = undefined; testRevision = null; successfulTurns = 0; }
    const args: unknown = event.args;
    if (event.toolName === "bash" && args && typeof args === "object" && "command" in args && typeof args.command === "string") {
      toolCommands.set(event.toolCallId, args.command);
      if (isTestCommand(args.command)) {
        pendingTests.set(event.toolCallId, { id: event.toolCallId, digest: currentRevision(ctx).digest, mutationEpoch });
        latestTestPassed = undefined;
      }
    }
    saveSignals(ctx, "tool_started");
  });

  pi.on("tool_call", (event, ctx) => {
    const input = event.input;
    if (childId) {
      let permitted = false;
      try { permitted = event.toolName === "read" && typeof (input as any)?.path === "string" && childReadPaths.has(realpathSync(resolve(process.cwd(), (input as any).path))); } catch { /* Refuse missing/outside files. */ }
      if (!permitted) return { block: true, terminate: true, reason: "Read-only child may read only the files in its written specification." };
    }
    if (!input || typeof input !== "object" || !("path" in input) || typeof input.path !== "string") return;
    const directory = sensitiveDirectory(input.path, policy);
    if (!directory || sensitivePathSeen) return;
    sensitivePathSeen = true;
    sensitiveDirectorySeen = directory;
    // Record only the matching directory name, not file contents or prompts.
    pi.appendEntry(floorEntryType, { directory, policyVersion: policy.version });
    shared(ctx)?.raiseSensitiveFloor(policy.sensitivePaths.minimumEffort);
    ctx.ui.notify(`Policy floor raised: ${directory}/ was touched. Higher tier required for the rest of this task.`, "info");
  });

  pi.on("turn_start", (_event, ctx) => {
    turnHadToolError = false; saveSignals(ctx, "turn_started");
  });

  pi.on("turn_end", (event, ctx) => {
    checkFreshness(ctx);
    const successful = event.outcome === "completed" && !turnHadToolError && latestTestPassed === true;
    successfulTurns = successful ? successfulTurns + 1 : 0;
    saveSignals(ctx, "turn_ended");
    ctx.ui.setStatus("routed-harness-cooldown", `Consecutive successful turns: ${successfulTurns}/${policy.cooldown.successfulTurnsBeforeStepDown}`);
  });

  pi.on("thinking_level_select", (event, ctx) => {
    const levels = ["off", "minimal", "low", "medium", "high", "xhigh", "max"];
    const previous = levels.indexOf(event.previousLevel);
    const next = levels.indexOf(event.level);
    restoredLifecycle = false;
    effortChanged(event.previousLevel, event.level);
    if (previous >= 0 && next > previous) {
      // Start a fresh window only after Pi reports an actual increase.
      // Keep the full test failure streak: increasing effort is not a test pass.
      testFailuresInWindow = 0;
      toolFailuresInWindow = 0;
      ctx.ui.notify(`Effort increased. Require ${policy.escalation.newFailuresBeforeStepUp} new test-command failures or ${policy.escalation.newFailuresBeforeStepUp} new tool failures before another step-up recommendation.`, "info");
    }
    saveSignals(ctx, "thinking_level_selected");
  });

  pi.on("after_provider_response", (event, ctx) => {
    if (event.status !== 429) return;
    const model = pendingDecisionId ? pendingBudgetModels.get(pendingDecisionId) : compaction?.model;
    if (model) markQuota(ctx, model.provider, model.id, retryAfterTime(event.headers, Date.now()));
  });

  pi.on("message_end", (event, ctx) => {
    if (event.message.role !== "assistant" || !pendingDecisionId) return;
    const message = event.message;
    const pricedModel = pendingBudgetModels.get(pendingDecisionId);
    if (pricedModel && ["error", "aborted"].includes(message.stopReason) && classifyQuotaError(message.errorMessage) && !shared(ctx)?.snapshot().pause) {
      markQuota(ctx, pricedModel.provider, pricedModel.id, null);
    }
    if (pricedModel && message.provider === pricedModel.provider && message.model === pricedModel.id &&
        ["stop", "toolUse", "length"].includes(message.stopReason)) {
      providerAttempts = 0;
      const usd = reportedCacheUsageUsd(message.usage, pricedModel, cacheProfile(pricedModel));
      if (usd !== undefined) appendBudget("routed-harness-budget-settled", {
        decisionId: pendingDecisionId, usd, basis: policy.budget.basis,
      }, ctx);
    }
    pendingBudgetModels.delete(pendingDecisionId);
    const cacheRequest = pendingCacheRequests.get(pendingDecisionId);
    const cacheObservation = cacheRequest ? cacheTracker.observe(cacheRequest, message.usage,
      !!pricedModel && message.provider === pricedModel.provider && message.model === pricedModel.id &&
      ["stop", "toolUse", "length"].includes(message.stopReason)) : { accepted: false, reason: "no_current_cache_snapshot" };
    pendingCacheRequests.delete(pendingDecisionId);
    cacheStatus = cacheObservation.accepted ? "last response usage recorded; next request reevaluates cache"
      : `unknown after ${"reason" in cacheObservation ? cacheObservation.reason : "untracked response"}`;
    const completedAtMs = Date.now();
    const latency = latencyObservation(pendingStartedAt.get(pendingDecisionId) ?? NaN, completedAtMs, policy.latency.targetMsPerCall);
    pendingStartedAt.delete(pendingDecisionId);
    lastLatency = `${latency.elapsedMs ?? "unknown"}ms; target ${latency.targetMs}ms; ${latency.met === null ? "unknown" : latency.met ? "met" : "missed"}`;
    const observedInputTokens = cacheObservation.accepted ? Number(message.usage.input) + Number(message.usage.cacheRead) + Number(message.usage.cacheWrite) : null;
    const tokenCalibration = { estimatedInputTokens: cacheRequest?.prefixTokensEstimate ?? null, reportedInputTokens: observedInputTokens,
      signedErrorTokens: cacheRequest && observedInputTokens !== null ? cacheRequest.prefixTokensEstimate - observedInputTokens : null,
      basis: "serialized transcript bytes/4 vs Pi-normalized input; omits some provider system/tool formatting; not a tokenizer guarantee" };
    pi.appendEntry("routed-harness-response", {
      cacheObservation, tokenCalibration, latency, completedAtMs,
      decisionId: pendingDecisionId,
      provider: message.provider, model: message.model, api: message.api,
      effort: message.thinkingLevel, stopReason: message.stopReason,
      usage: message.usage,
      costLabel: "Pi catalog estimate unless usage.cost.totalFromProvider is true; not a verified bill",
    });
    pendingDecisionId = undefined;
  });

  pi.on("tool_execution_end", (event, ctx) => {
    completedToolCalls += 1;
    if (event.toolName === "edit" || event.toolName === "write") {
      // Even a failed write may have changed a file. Require fresh tests.
      latestTestPassed = undefined;
      successfulTurns = 0;
    }
    if (event.isError) {
      turnHadToolError = true;
      successfulTurns = 0;
      toolFailureStreak += 1;
      toolFailuresInWindow += 1;
    } else if (event.toolName !== "read") {
      toolFailureStreak = 0;
      toolFailuresInWindow = 0;
    }
    const command = toolCommands.get(event.toolCallId);
    toolCommands.delete(event.toolCallId);
    const pending = pendingTests.get(event.toolCallId);
    const recognizedTest = event.toolName === "bash" && (!!pending || typeof command === "string" && isTestCommand(command));
    let observation: EarlyObservation = "other";
    if (recognizedTest) {
      const after = event.isError ? null : currentRevision(ctx).digest;
      const fresh = !event.isError && !!pending?.digest && pending.digest === after && pending.mutationEpoch === mutationEpoch;
      testFailureStreak = event.isError ? testFailureStreak + 1 : fresh ? 0 : testFailureStreak;
      testFailuresInWindow = event.isError ? testFailuresInWindow + 1 : fresh ? 0 : testFailuresInWindow;
      latestTestPassed = event.isError ? false : fresh ? true : undefined;
      testRevision = fresh ? after : null;
      if (fresh) { recentEarlyEvidence = []; testFailureAfterEdit = false; }
      else if (event.isError && (pending?.mutationEpoch ?? 0) > 0) testFailureAfterEdit = true;
      if (!fresh) successfulTurns = 0;
      if (event.isError) observation = "test_failure";
    } else if (event.isError && isWorkFailure(event.toolName, command)) {
      observation = "work_failure";
    }
    const window = policy.escalation.earlyEvidenceToolWindow;
    if (window) recentEarlyEvidence = [...recentEarlyEvidence, observation].slice(-window);
    pendingTests.delete(event.toolCallId);
    saveSignals(ctx, "tool_finished");
    // A successful read supplies information. It does not prove recovery.
    ctx.ui.setStatus(
      "routed-harness",
      `Observed tools: ${completedToolCalls}; tool failures: ${toolFailureStreak}; test failures: ${testFailureStreak}; new test failures: ${testFailuresInWindow}`,
    );
    ctx.ui.notify(`${event.toolName} finished; error=${event.isError}`, "info");
  });

  if (!childId && typeof pi.registerTool === "function") {
    const kind = Symbol.for("TypeBox.Kind");
    const string = { [kind]: "String", type: "string", minLength: 1 };
    const strings = { [kind]: "Array", type: "array", items: string };
    pi.registerTool({
      name: "route_subtask", label: "Route written sub-task",
      description: "Delegate a bounded read-only analysis or proposed patch to a fresh Pi context. Supply a written objective, acceptance criteria, explicit files and known facts. Child receives no parent history, shares the task budget and sensitive floor, and returns its own trace/result. It cannot edit files or run tests.",
      parameters: { [kind]: "Object", type: "object", additionalProperties: false,
        properties: { version: { [kind]: "Literal", const: 1, type: "number" }, objective: string, acceptanceCriteria: { ...strings, minItems: 1 }, files: strings, facts: strings },
        required: ["version", "objective", "acceptanceCriteria", "files", "facts"] } as any,
      executionMode: "sequential",
      async execute(_id, params, signal, _update, ctx) {
        if (ctx.model?.provider !== "routed-harness" || ctx.model.id !== "auto") throw new Error("Sub-task routing is off. Use /route on before delegating.");
        const spec = validateSubtaskSpec(params, ctx.cwd, policy.subtasks.maxSpecBytes);
        if (!shared(ctx)) throw new Error("Sub-task routing requires shared task budget configuration.");
        const sensitive = sensitivePathSeen || spec.files.some(path => !!sensitiveDirectory(path, policy)) ||
          ((params as any).files as string[]).some(path => !!sensitiveDirectory(path, policy));
        if (sensitive && !sensitivePathSeen) {
          sensitivePathSeen = true; sensitiveDirectorySeen = "sub-task specification";
          pi.appendEntry(floorEntryType, { directory: "sub-task specification", policyVersion: policy.version });
          shared(ctx)?.raiseSensitiveFloor(policy.sensitivePaths.minimumEffort);
        }
        pi.appendEntry("routed-harness-subtask", { phase: "start", parentSessionId: ctx.sessionManager.getSessionId(), taskId: process.env.ROUTER_TASK_ID,
          spec, sensitiveFloorInherited: sensitive, context: "written-spec-and-allowlisted-file-reads; no parent history", atMs: Date.now() });
        try {
          const result = await runSubtask(spec, { cwd: ctx.cwd, taskId: process.env.ROUTER_TASK_ID!, budgetDirectory: process.env.ROUTER_BUDGET_DIR!,
            budgetLimitUsd: policy.budget.maxEstimatedUsdPerTask, sensitive, engine: selectedEngine, limits: policy.subtasks,
            cliPath: process.argv[1], extensionPath: fileURLToPath(new URL("./index.ts", import.meta.url)), signal });
          pi.appendEntry("routed-harness-subtask", { phase: "result", ...result, atMs: Date.now() });
          return { content: [{ type: "text", text: JSON.stringify(result) }], details: result };
        } catch (error) {
          pi.appendEntry("routed-harness-subtask", { phase: "error", code: "child_failed_or_aborted", atMs: Date.now() });
          throw error;
        }
      },
    });
  }

  pi.registerCommand("route", {
    description: "Show the learning plugin's observer status",
    handler: async (_args, ctx) => {
      const command = _args.trim();
      if (command === "receipt") { showReceipt(ctx); return; }
      if (command === "resume" || command.startsWith("resume ")) {
        if (command !== "resume quota-available") throw new Error("Use /route resume quota-available only after confirming availability. No provider probe or paid fallback is performed.");
        if (signalRestoreError) throw new Error(signalRestoreError);
        const ledger = shared(ctx);
        if (!ledger) throw new Error("Shared task state is required to resume.");
        if (uncheckpointedQuota) {
          ledger.pauseForQuota(uncheckpointedQuota.provider, uncheckpointedQuota.model, uncheckpointedQuota.nextCheckAtMs);
          uncheckpointedQuota = undefined;
        }
        const pause = ledger.snapshot().pause;
        const transport = evaluationTransportControl();
        const transportPause = transport?.snapshot().pause;
        if (!pause && !transportPause) { ctx.ui.notify("Task is not paused for quota. No state or allowance was cleared.", "info"); return; }
        checkFreshness(ctx);
        const configured = lastBoundaryDecision?.config ?? routing;
        const model = codingModel(ctx, configured);
        if (!model) throw new Error("Current coding model is unavailable; cannot resume.");
        const { getSupportedThinkingLevels } = await import("@earendil-works/pi-ai/compat");
        const ready = ctx.modelRegistry.getAvailable();
        const candidates = routing.candidates.flatMap(config => {
          const physical = codingModel(ctx, config);
          return physical ? [{ config, model: physical, supported: getSupportedThinkingLevels(physical), ready: codingAuthReady(physical, ready, m => ctx.modelRegistry.isUsingOAuth(m), process.env) }] : [];
        });
        const current = candidates.find(c=>c.model.provider===model.provider&&c.model.id===model.id)!;
        const effort = { current: lastBoundaryDecision?.effort ?? configured.initialEffort, supported: allowedEfforts(configured, getSupportedThinkingLevels(model)) };
        checkFreshness(ctx);
        const advice = recommendRoute(signals(), effort, policy.escalation.newFailuresBeforeStepUp, policy.cooldown.successfulTurnsBeforeStepDown);
        const choice = selectPhysicalModel(policy, signals(), current, effort, sensitivePathSeen, advice, candidates,
          ledger.snapshot().usedUsd, undefined, 1, reservePhysical);
        if (!choice.model || choice.budget.nextCallReservedUsd === undefined) throw new Error("Resume denied: no credential-ready, allowlisted model meets the floor and remaining budget.");
        if (selectedEngine === "clef-flash" && (!process.env.CLOUDFLARE_ACCOUNT_ID || !process.env.CLOUDFLARE_API_TOKEN ||
            !policy.allowedDecisionModels.some(m=>m.provider===CLEF_MODEL.provider&&m.id===CLEF_MODEL.id))) throw new Error("Decision-model access cannot be verified; cannot resume the selected engine.");
        const nextAllowance = choice.budget.nextCallReservedUsd + (selectedEngine === "clef-flash" ? CLEF_CALL_ALLOWANCE_USD : 0);
        resumeRoutingQuota(ledger, pause?.id, nextAllowance, { kind: "coding", tier: choice.config!.tier, effort: choice.effort! },
          transport, transportPause?.id, [{provider:choice.model.provider,id:choice.model.id},
            ...(selectedEngine === "clef-flash" ? [{provider:CLEF_MODEL.provider,id:CLEF_MODEL.id}] : [])]);
        if (pausedEngine === "quota_or_rate_limit") pausedEngine = undefined;
        pi.appendEntry("routed-harness-quota-resume", { pauseId: pause?.id ?? null, transportPauseId: transportPause?.id ?? null, source: "explicit-user-availability-assertion; not a provider probe", nextAllowance, atMs: Date.now() });
        saveSignals(ctx, "quota_resumed_without_resetting_policy_evidence");
        ctx.ui.notify("Quota pause cleared after your availability assertion and floor/credential/budget checks. Earlier allowances, failures and sensitive floors remain. No request was sent.", "info");
        return;
      }
      if (command === "outcome" || command.startsWith("outcome ")) {
        const status = command.slice(7).trim();
        if (!["passed", "failed", "aborted", "unknown"].includes(status)) throw new Error("Choose /route outcome passed, failed, aborted or unknown. This records your report, not a verifier result.");
        pi.appendEntry("routed-harness-outcome", { status, source: "user-reported", atMs: Date.now() });
        showReceipt(ctx);
        return;
      }
      if (command === "export" || command.startsWith("export ")) {
        const directory = command.slice(6).trim() || join(tmpdir(), "routed-harness-artifacts");
        const output = exportEvidence(directory, snapshot(ctx));
        ctx.ui.notify(`Routing evidence exported: ${output.directory} (decisions.jsonl, events.jsonl, receipt.json). Outcome is reported, not independently verified.`, "info");
        return;
      }
      if (command.startsWith("engine ")) {
        const name = command.slice(7).trim();
        if (name !== "rules" && name !== "clef-flash" && name !== "failure-evidence") throw new Error("Choose /route engine rules, /route engine failure-evidence or /route engine clef-flash.");
        if (name === "clef-flash" && !useCloudflare) throw new Error("Clef is disabled in the Google/OpenAI pool.");
        if (name === "clef-flash" && (!process.env.CLOUDFLARE_ACCOUNT_ID || !process.env.CLOUDFLARE_API_TOKEN)) {
          throw new Error("Cloudflare credentials are missing from this container's environment.");
        }
        selectedEngine = name;
        pausedEngine = undefined;
        pi.appendEntry("routed-harness-engine-selection", { selected: name });
        ctx.ui.notify(`Decision engine selected: ${name}. No provider request made. Policy and budget limits still apply.`, "info");
        return;
      }
      if (command === "on" || command === "off") {
        const pinned = lastBoundaryDecision?.config ?? routing;
        if (command === "off" && sensitivePathSeen && pinned.tier !== "higher") {
          throw new Error("Cannot pin a model below the active sensitive-work floor.");
        }
        const model = command === "on"
          ? ctx.modelRegistry.find("routed-harness", "auto")
          : codingModel(ctx, pinned);
        if (model?.provider === "openai" && !codingAuthReady(model, ctx.modelRegistry.getAvailable(),
            m => ctx.modelRegistry.isUsingOAuth(m), process.env)) {
          throw new Error("Pinning OpenAI requires API-key access and ROUTER_ALLOW_OPENAI_API=1.");
        }
        if (!model || !await pi.setModel(model)) throw new Error("Could not select the requested model; check provider readiness.");
        let level = lastBoundaryDecision?.effort ?? (command === "on" ? routing.initialEffort : pi.getThinkingLevel());
        if (command === "off" && sensitivePathSeen && effortLevels.indexOf(level as typeof effortLevels[number]) < effortLevels.indexOf(policy.sensitivePaths.minimumEffort)) {
          level = policy.sensitivePaths.minimumEffort;
        }
        if (isEffortLevel(level)) pi.setThinkingLevel(level);
        pendingDecisionId = undefined;
        ctx.ui.notify(command === "on"
          ? "Model/effort routing enabled. Engine and policy will run before the next request."
          : "Routing off. Pi is pinned to the latest routed physical model; routed budget accounting is bypassed.", "info");
        return;
      }
      if (lastBoundaryDecision) {
        ctx.ui.notify(`Latest committed request decision: effort ${lastBoundaryDecision.effort}. ${lastBoundaryDecision.reason}`, "info");
      }
      let effort: EffortState | undefined;
      const active = ctx.model?.provider === "routed-harness" && ctx.model?.id === "auto";
      const configured = lastBoundaryDecision?.config ?? routing;
      const physical = active ? ctx.modelRegistry.find(configured.provider, configured.model) : ctx.model;
      if (physical) {
        const { getSupportedThinkingLevels } = await import("@earendil-works/pi-ai/compat");
        effort = {
          current: active ? lastBoundaryDecision?.effort ?? pi.getThinkingLevel() : pi.getThinkingLevel(),
          supported: allowedEfforts(configured, getSupportedThinkingLevels(physical)),
        };
      }
      checkFreshness(ctx);
      const advice = recommendRoute(signals(), effort, policy.escalation.newFailuresBeforeStepUp, policy.cooldown.successfulTurnsBeforeStepDown);
      const tier = physical && physical.provider === configured.provider && physical.id === configured.model ? configured.tier : undefined;
      const decision = evaluatePolicy(policy, advice, sensitivePathSeen, tier, effort, signals());
      const usedBudget = taskBudgetUsed(budgetEntries(ctx));
      const taskPause = shared(ctx)?.snapshot().pause ?? evaluationTransportControl()?.snapshot().pause;
      ctx.ui.notify(
        `Routing ${active ? "on (model/effort)" : "off (preview only)"}. Engine: ${selectedEngine}${pausedEngine ? ` (paused: ${pausedEngine})` : ""}. Latest engine result: ${lastEngineResult?.advice.reason ?? "none"}. Early escalation available: ${earlyEscalationAvailable ? "yes" : `no; ${policy.escalation.newFailuresBeforeStepUp} new failures required`}. Rules preview only below; status does not call Cloudflare. Completed tool calls: ${completedToolCalls}. Tool failure streak: ${toolFailureStreak} (successful reads are neutral). New tool failures in effort window: ${toolFailuresInWindow}. Test-command failure streak: ${testFailureStreak}. New test failures in effort window: ${testFailuresInWindow}. Latest recognized test result: ${latestTestPassed === undefined ? "unknown or stale" : latestTestPassed ? "passed" : "failed"}. Consecutive successful turns: ${successfulTurns}. Advice: ${advice.action}. Next step: ${advice.nextStep}. ${advice.reason} Policy ${policy.version}: ${decision.rule}; minimum tier: ${decision.minimumTier}; minimum effort: ${decision.minimumEffort ?? "none"}; sensitive path: ${sensitiveDirectorySeen ?? "none observed"}. Estimated task usage/reservations: ${usedBudget ?? "unknown"}/${policy.budget.maxEstimatedUsdPerTask} USD (catalog estimate, not a bill). Policy result: ${decision.advice.action}/${decision.advice.nextStep}. ${decision.advice.reason} Signal state: ${signalRestoreError ?? "restored/recorded"}. Task quota state: ${taskPause || uncheckpointedQuota ? "paused; /route resume quota-available after access is restored" : "not paused"}. Cache evidence: ${cacheStatus}. Latest call latency: ${lastLatency} (record-only target). Physical-model pool: ${routing.candidates.length}; latest physical choice: ${configured.provider}/${configured.model}.`,
        "info",
      );
    },
  });
}
