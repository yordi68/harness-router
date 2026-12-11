import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { createAssistantMessageEventStream } from "@earendil-works/pi-ai";

// Real-Pi offline probe for the router's provider-attempt bound. The scripted
// provider always returns a retryable 529, so Pi's own retry loop asks the
// router again. The router must stop the fourth attempt before dispatch.
// No network or credentials.
export default function (pi: ExtensionAPI) {
  let notify = (_data: object) => {};
  let requests = 0;
  const requestRows: { request: number; model: string; effort: string }[] = [];
  pi.on("session_start", (_event, ctx) => {
    notify = (data) => ctx.ui.notify(`RETRY_CHECK ${JSON.stringify(data)}`, "info");
  });
  pi.registerProvider("google", {
    api: "openai-completions",
    baseUrl: "http://offline.invalid",
    apiKey: "offline-test-placeholder",
    models: [{
      id: "gemini-3.1-flash-lite", name: "Scripted retry-boundary model",
      reasoning: true, input: ["text"], contextWindow: 1000000, maxTokens: 1024,
      thinkingLevelMap: { off: null, minimal: "minimal", low: "low", medium: "medium", high: "high", xhigh: null, max: null },
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    }],
    streamSimple(model, _context, options) {
      const stream = createAssistantMessageEventStream();
      const request = ++requests;
      requestRows.push({ request, model: model.id, effort: options?.reasoning ?? "off" });
      notify({ kind: "provider_request", request, model: model.id, effort: options?.reasoning ?? "off" });
      queueMicrotask(async () => {
        try {
          await options?.onPayload?.({ fixture: true, model: model.id }, model);
          const message = {
            role: "assistant" as const, api: model.api, provider: model.provider, model: model.id,
            content: [], timestamp: Date.now(),
            stopReason: "error" as const, errorMessage: "529 overloaded; scripted retry probe",
            usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0,
              cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
          };
          stream.push({ type: "start", partial: message });
          stream.push({ type: "error", reason: "error", error: message });
          stream.end();
        } catch (error) {
          stream.end();
          throw error;
        }
      });
      return stream;
    },
  });
  pi.on("agent_settled", (event, ctx) => {
    const entries = ctx.sessionManager.getEntries();
    const decisions = entries.filter((e) => e.type === "custom" && e.customType === "routed-harness-decision");
    const boundaries = entries.filter((e) => e.type === "custom" && e.customType === "routed-harness-request-boundary");
    notify({ kind: "settled", aborted: event.aborted, providerRequests: requests,
      decisions: decisions.length, boundaryEvents: boundaries.length,
      boundaryRows: boundaries.map((e) => e.type === "custom" ? e.data : null),
      requestRows });
  });
}
