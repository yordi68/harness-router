import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

// Test instrumentation only. It observes metadata and never rewrites context.
export default function (pi: ExtensionAPI) {
  function record(ctx: { ui: { notify(message: string, type: "info"): void } }, data: object) {
    ctx.ui.notify(`LIVE_CHECK ${JSON.stringify(data)}`, "info");
  }

  pi.on("thinking_level_select", (event, ctx) => {
    record(ctx, { kind: "effort_selected", previous: event.previousLevel, selected: event.level });
  });

  pi.on("before_provider_request", (event, ctx) => {
    const effortFields: Record<string, string | number> = {};
    function inspect(value: unknown, path: string[], depth: number) {
      if (!value || typeof value !== "object" || depth > 8) return;
      for (const [key, item] of Object.entries(value)) {
        if (["thinkingLevel", "thinkingBudget", "thinking_level", "reasoning_effort"].includes(key)) {
          if (typeof item === "string" || typeof item === "number") {
            effortFields[[...path, key].join(".")] = item;
          }
        } else if (["config", "generationConfig", "generation_config", "thinkingConfig", "thinking_config"].includes(key)) {
          inspect(item, [...path, key], depth + 1);
        }
      }
    }
    inspect(event.payload, [], 0);
    record(ctx, {
      kind: "outgoing_request",
      provider: ctx.model?.provider,
      model: ctx.model?.id,
      selectedEffort: pi.getThinkingLevel(),
      payloadModel: event.payload && typeof event.payload === "object" && "model" in event.payload && typeof event.payload.model === "string"
        ? event.payload.model : null,
      effortFields,
    });
    // No return value: leave Pi's serialized request unchanged.
  });

  pi.on("after_provider_response", (event, ctx) => {
    record(ctx, { kind: "http_response", status: event.status });
    if (event.status >= 400) ctx.abort();
  });

  pi.on("message_end", (event, ctx) => {
    if (event.message.role !== "assistant") return;
    const message = event.message;
    const answer = message.content.filter((part) => part.type === "text").map((part) => part.text).join("");
    record(ctx, {
      kind: "assistant_result",
      provider: message.provider,
      model: message.model,
      dispatchedEffort: message.thinkingLevel ?? null,
      stopReason: message.stopReason,
      responseMatchesOK: answer.trim() === "OK",
      reportedTokens: {
        input: message.usage.input,
        cacheRead: message.usage.cacheRead,
        cacheWrite: message.usage.cacheWrite,
        output: message.usage.output,
        total: message.usage.totalTokens,
      },
      piCatalogCostEstimate: message.usage.cost,
    });
  });
}
