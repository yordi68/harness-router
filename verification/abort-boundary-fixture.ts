import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { createAssistantMessageEventStream } from "@earendil-works/pi-ai";

// Real-Pi offline probe for the request boundary after an extension aborts a
// run. It supplies a scripted provider and aborts at the end of turn three,
// like Harbor's bundled max-turns extension. No network or credentials.
export default function (pi: ExtensionAPI) {
  let notify = (_data: object) => {};
  let turns = 0;
  let requests = 0;
  pi.on("session_start", (_event, ctx) => {
    notify = (data) => ctx.ui.notify(`ABORT_CHECK ${JSON.stringify(data)}`, "info");
  });
  pi.registerProvider("google", {
    api: "openai-completions",
    baseUrl: "http://offline.invalid",
    apiKey: "offline-test-placeholder",
    models: [{
      id: "gemini-3.1-flash-lite", name: "Scripted abort-boundary model",
      reasoning: true, input: ["text"], contextWindow: 1000000, maxTokens: 1024,
      thinkingLevelMap: { off: null, minimal: "minimal", low: "low", medium: "medium", high: "high", xhigh: null, max: null },
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    }],
    streamSimple(model, _context, options) {
      const stream = createAssistantMessageEventStream();
      const call = ++requests;
      notify({ kind: "provider_request", call, model: model.id, effort: options?.reasoning ?? "off" });
      queueMicrotask(async () => {
        try {
          await options?.onPayload?.({ fixture: true, model: model.id }, model);
          const content = call <= 3
            ? [{ type: "toolCall" as const, id: `abort-probe-${call}`, name: "read", arguments: { path: "note.txt" } }]
            : [{ type: "text" as const, text: "OK" }];
          const message = {
            role: "assistant" as const, api: model.api, provider: model.provider, model: model.id,
            content, timestamp: Date.now(),
            stopReason: call <= 3 ? "toolUse" as const : "stop" as const,
            usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0,
              cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
          };
          stream.push({ type: "start", partial: message });
          stream.push({ type: "done", reason: message.stopReason, message });
          stream.end();
        } catch (error) {
          stream.end();
          throw error;
        }
      });
      return stream;
    },
  });
  pi.on("before_provider_request", (_event, ctx) => {
    notify({ kind: "before_provider_request", aborted: ctx.signal?.aborted === true });
  });
  pi.on("turn_end", (event, ctx) => {
    turns += 1;
    notify({ kind: "turn_end", turn: turns, outcome: event.outcome, aborted: ctx.signal?.aborted === true });
    if (turns === 3) {
      ctx.abort();
      notify({ kind: "abort_called", turn: turns, aborted: ctx.signal?.aborted === true });
    }
  });
  pi.on("agent_settled", (event, ctx) => {
    const decisions = ctx.sessionManager.getEntries().filter((e) => e.type === "custom" && e.customType === "routed-harness-decision");
    const boundary = ctx.sessionManager.getEntries().filter((e) => e.type === "custom" && e.customType === "routed-harness-request-boundary");
    notify({ kind: "settled", aborted: event.aborted, turns, providerRequests: requests,
      decisions: decisions.length, boundaryEvents: boundary.length,
      decisionRows: decisions.map((e) => e.type === "custom" ? e.data : null) });
  });
}
