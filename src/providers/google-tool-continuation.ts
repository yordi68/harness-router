// Pi 1.8.0 strips foreign signatures but does not mark imported function calls.
// Gemini's imported-history marker is a protocol escape hatch, not a signature
// from GLM or evidence that Google generated the call. Keep it on the wire only.
export const IMPORTED_TOOL_SIGNATURE = "skip_thought_signature_validator";

interface Target { provider: string; id: string; api: string }
interface HistoryMessage {
  role: string;
  provider?: string;
  model?: string;
  api?: string;
  stopReason?: string;
  content?: unknown;
}
type ObjectValue = Record<string, unknown>;
function object(value: unknown): value is ObjectValue {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
function normalizedId(id: string) {
  // Match the pinned Pi Google converter's cross-model ID normalization.
  return id.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 64);
}
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (object(value)) return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`).join(",")}}`;
  return JSON.stringify(value) ?? "undefined";
}

// Build from this routing request, rather than session-global history. The
// payload hook sees the virtual selection, so do not infer its physical target
// from ctx.model. A new route replaces the adapter, including direct requests.
export function googleToolContinuationAdapter(target: Target, messages: readonly HistoryMessage[]) {
  if (target.provider !== "google" || target.api !== "google-generative-ai" ||
      !/^gemini-3(?:[.-]|$)/.test(target.id)) return undefined;
  const calls = new Map<string, { name: string; args: string; imported: boolean } | null>();
  for (const message of messages) {
    if (message.role !== "assistant" || message.stopReason === "error" || message.stopReason === "aborted" || !Array.isArray(message.content)) continue;
    for (const block of message.content) {
      if (!object(block) || block.type !== "toolCall" || typeof block.id !== "string" || typeof block.name !== "string") continue;
      const same = message.provider === target.provider && message.model === target.id && message.api === target.api;
      const id = same ? block.id : normalizedId(block.id);
      // Ambiguous IDs, including normalization collisions, never gain a marker.
      if (calls.has(id)) { calls.set(id, null); continue; }
      calls.set(id, { name: block.name, args: canonical(block.arguments ?? {}),
        imported: message.provider === "cloudflare-workers-ai" &&
          message.model === "@cf/zai-org/glm-4.7-flash" && message.api === "openai-completions" });
    }
  }
  return (payload: unknown): unknown => {
    if (!object(payload) || payload.model !== target.id || !Array.isArray(payload.contents)) return undefined;
    let changed = false;
    const contents = payload.contents.map((content: unknown) => {
      if (!object(content) || content.role !== "model" || !Array.isArray(content.parts)) return content;
      let contentChanged = false;
      const parts = content.parts.map((part: unknown) => {
        if (!object(part) || part.thoughtSignature !== undefined || !object(part.functionCall)) return part;
        const call = part.functionCall;
        const source = typeof call.id === "string" ? calls.get(call.id) : undefined;
        if (!source?.imported || call.name !== source.name || canonical(call.args ?? {}) !== source.args) return part;
        contentChanged = changed = true;
        return { ...part, thoughtSignature: IMPORTED_TOOL_SIGNATURE };
      });
      return contentChanged ? { ...content, parts } : content;
    });
    return changed ? { ...payload, contents } : undefined;
  };
}
