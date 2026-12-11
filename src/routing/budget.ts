export interface PricedModel {
  provider: string;
  id: string;
  contextWindow: number;
  maxTokens: number;
  cost: { input: number; output: number };
}

export function validUsd(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

// Reserve full advertised input/output capacity, rather than guessing a
// tokenizer or assuming warm cache reuse. Prices are USD per million tokens.
// This is a conservative catalog-price allowance, not a provider bill.
export function reserveCallUsd(model: PricedModel): number | undefined {
  if (!Number.isSafeInteger(model.contextWindow) || model.contextWindow <= 0 ||
      !Number.isSafeInteger(model.maxTokens) || model.maxTokens <= 0 ||
      !validUsd(model.cost.input) || !validUsd(model.cost.output)) return undefined;
  const estimate = (model.contextWindow * model.cost.input + model.maxTokens * model.cost.output) / 1_000_000;
  return validUsd(estimate) ? estimate : undefined;
}

export function reportedUsageUsd(usage: unknown, model: PricedModel): number | undefined {
  const u = usage as { input?: unknown; output?: unknown; cacheRead?: unknown; cacheWrite?: unknown } | undefined;
  if (!u || ![u.input, u.output, u.cacheRead, u.cacheWrite].every(validUsd) ||
      !validUsd(model.cost.input) || !validUsd(model.cost.output)) return undefined;
  // Cache tokens are charged at full input price for this estimate. This is
  // deliberately not the cache-aware switch estimator still to be built.
  const amount = ((Number(u.input) + Number(u.cacheRead) + Number(u.cacheWrite)) * model.cost.input +
    Number(u.output) * model.cost.output) / 1_000_000;
  return validUsd(amount) ? amount : undefined;
}

export interface BudgetEntry {
  type: string;
  customType?: string;
  data?: unknown;
}

// Include all branches in the task/session. Unsettled/error/direct calls keep
// their reservation. A malformed ledger blocks further spending.
export function taskBudgetUsed(entries: readonly BudgetEntry[]): number | undefined {
  const reservations = new Map<string, number>();
  const dispatchedDecisions = new Set<string>();
  const settlements = new Map<string, number>();
  for (const entry of entries) {
    if (entry.type === "custom" && entry.customType === "routed-harness-decision") {
      const decision = entry.data as { id?: unknown; blocked?: unknown } | undefined;
      if (!decision || typeof decision.id !== "string") return undefined;
      if (decision.blocked !== true) dispatchedDecisions.add(decision.id);
    }
    if (entry.type !== "custom" || !["routed-harness-budget-reserved", "routed-harness-budget-settled"].includes(entry.customType ?? "")) continue;
    const data = entry.data as { decisionId?: unknown; usd?: unknown } | undefined;
    if (!data || typeof data.decisionId !== "string" || !data.decisionId || !validUsd(data.usd)) return undefined;
    const map = entry.customType === "routed-harness-budget-reserved" ? reservations : settlements;
    // Repeated entries cannot reduce recorded spending.
    map.set(data.decisionId, Math.max(map.get(data.decisionId) ?? 0, data.usd));
  }
  if ([...dispatchedDecisions].some((id) => !reservations.has(id))) return undefined;
  if ([...settlements.keys()].some((id) => !reservations.has(id))) return undefined;
  let total = 0;
  for (const [id, reserve] of reservations) total += settlements.get(id) ?? reserve;
  return validUsd(total) ? total : undefined;
}
