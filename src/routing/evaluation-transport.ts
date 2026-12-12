import type { SharedBudgetSnapshot, SharedBudget, BudgetFloorCheck } from "./shared-budget.ts";

// Installed only by the guarded evaluation launcher. Normal plugin launches do
// not acquire an HTTP gate or a second ledger through this optional interface.
export const evaluationTransportSymbol = Symbol.for("routed-harness.evaluation-transport");
export interface TransportNextCall { provider: string; id: string }
export interface EvaluationTransportControl {
  snapshot(): SharedBudgetSnapshot;
  resumeQuota(options: { pauseId: string; availabilityAsserted: boolean; nextCalls: TransportNextCall[] }): void;
}
export function evaluationTransportControl(): EvaluationTransportControl | undefined {
  return (globalThis as unknown as Record<symbol, EvaluationTransportControl | undefined>)[evaluationTransportSymbol];
}

// The two files have independent locks. Always take the router lock first.
// A failure persisting the final router write leaves routed work blocked.
export function resumeRoutingQuota(
  ledger: SharedBudget, pauseId: string | undefined, allowance: number, floor: BudgetFloorCheck,
  transport: EvaluationTransportControl | undefined, transportPauseId: string | undefined,
  nextCalls: TransportNextCall[],
) {
  const resumeTransport = () => {
    if (transportPauseId) {
      if (!transport) throw new Error("Evaluation transport unavailable.");
      transport.resumeQuota({pauseId: transportPauseId, availabilityAsserted: true, nextCalls});
    }
  };
  ledger.resumeQuota(pauseId, allowance, Date.now(), floor, transportPauseId ? resumeTransport : undefined);
}
