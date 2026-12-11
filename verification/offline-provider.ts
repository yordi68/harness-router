import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { createAssistantMessageEventStream } from "@earendil-works/pi-ai";

// Explicitly loaded test fixture only. It replaces Google's transport with
// scripted responses, and runs with --network none and no real credentials.
export default function (pi: ExtensionAPI) {
  let calls = 0;
  let notify = (_data: object) => {};
  pi.on("session_start", (_event, ctx) => {
    notify = (data) => ctx.ui.notify(`OFFLINE_CHECK ${JSON.stringify(data)}`, "info");
  });
  const provider = (provider: string, id: string, economy: boolean) => pi.registerProvider(provider, {
    api: "openai-completions",
    baseUrl: "http://offline.invalid",
    apiKey: "offline-test-placeholder",
    models: [{
      id, name: "Scripted offline test model",
      reasoning: true, input: ["text"], contextWindow: 1000000, maxTokens: 1024,
      thinkingLevelMap: economy
        ? { off: "off", minimal: null, low: null, medium: null, high: null, xhigh: null, max: null }
        : { off: null, minimal: "minimal", low: "low", medium: "medium", high: "high", xhigh: null, max: null },
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    }],
    streamSimple(model, _context, options) {
      const stream = createAssistantMessageEventStream();
      const call = ++calls;
      notify({ kind: "dispatch", call, provider: model.provider, model: model.id, effort: options?.reasoning ?? "off" });
      queueMicrotask(async () => {
        try {
          await options?.onPayload?.({ fixture: true, model: model.id }, model);
          const sensitive = process.env.OFFLINE_SCENARIO === "sensitive";
          const switchingSensitive = process.env.ROUTER_SWITCHING_FIXTURE === "1" && sensitive;
          const content = switchingSensitive && call === 1
            ? [{ type: "toolCall" as const, id: `sensitive-${call}`, name: "read", arguments: { path: "auth/note.txt" } }]
            : call <= 4 || (switchingSensitive && call === 5)
            ? [{ type: "toolCall" as const, id: `test-${call}`, name: "bash", arguments: { command: "npm test" } }]
            : call <= 6
              ? [{ type: "toolCall" as const, id: `read-${call}`, name: "read", arguments: { path: sensitive ? "auth/note.txt" : "note.txt" } }]
              : [{ type: "text" as const, text: "OK" }];
          const message = {
            role: "assistant" as const, api: model.api, provider: model.provider, model: model.id,
            content, timestamp: Date.now(), stopReason: call <= 6 ? "toolUse" as const : "stop" as const,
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
  provider("google", "gemini-3.1-flash-lite", false);
  if (process.env.ROUTER_SWITCHING_FIXTURE === "1") provider("cloudflare-workers-ai", "@cf/zai-org/glm-4.7-flash", true);
  pi.on("turn_end", (_event, ctx) => {
    const entry = ctx.sessionManager.getEntries().filter((e) => e.type === "custom" && e.customType === "routed-harness-decision").at(-1);
    if (entry?.type === "custom") notify({ kind: "routing_evidence", decision: entry.data });
    const response = ctx.sessionManager.getEntries().filter((e) => e.type === "custom" && e.customType === "routed-harness-response").at(-1);
    if (response?.type === "custom") notify({ kind: "response_evidence", response: response.data });
  });
}
