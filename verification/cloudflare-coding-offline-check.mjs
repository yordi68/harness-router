// Run only in the pinned Docker image with --network none. All credentials,
// prompts, responses and usage in this check are synthetic.
import assert from "node:assert/strict";
import { streamSimple } from "@earendil-works/pi-ai/compat";
import { registerCloudflareCoding } from "../src/providers/cloudflare-coding.ts";

let registration;
registerCloudflareCoding({ registerProvider: (_id, config) => { registration = config; } }, { CLOUDFLARE_ACCOUNT_ID: "0".repeat(32) });
const model = { ...registration.models[0], api: registration.api, provider: "cloudflare-workers-ai", baseUrl: registration.baseUrl };
const requests = [];
const fetcher = async (input, init) => {
  const request = new Request(input, init);
  assert.equal(request.url, "https://api.cloudflare.com/client/v4/accounts/" + "0".repeat(32) + "/ai/v1/chat/completions");
  const body = JSON.parse(await request.text());
  assert.equal(body.model, model.id);
  assert.equal(Object.hasOwn(body, "reasoning_effort"), false);
  assert.equal(Object.hasOwn(body, "store"), false);
  assert.equal(body.tools[0].function.name, "read");
  requests.push(body);
  const first = requests.length === 1;
  const chunks = [{ id: "offline", object: "chat.completion.chunk", created: 0, model: model.id,
    choices: [{ index: 0, delta: first
      ? { role: "assistant", tool_calls: [{ index: 0, id: "call_1", type: "function", function: { name: "read", arguments: '{"path":"note.txt"}' } }] }
      : { role: "assistant", content: "OK" }, finish_reason: null }] },
  { id: "offline", object: "chat.completion.chunk", created: 0, model: model.id,
    choices: [{ index: 0, delta: {}, finish_reason: first ? "tool_calls" : "stop" }],
    usage: { prompt_tokens: 120, completion_tokens: 8, total_tokens: 128, prompt_tokens_details: { cached_tokens: 20 } } }];
  return new Response(chunks.map((c) => `data: ${JSON.stringify(c)}\n\n`).join("") + "data: [DONE]\n\n", { headers: { "content-type": "text/event-stream" } });
};
const options = { apiKey: "offline-placeholder", fetch: fetcher, maxRetries: 0 };
const context = { systemPrompt: "Synthetic offline transport test.", tools: [{ name: "read", description: "Read a file.",
  parameters: { type: "object", properties: { path: { type: "string" } }, required: ["path"] } }],
  messages: [{ role: "user", content: "Read note.txt.", timestamp: 0 }] };
const first = await streamSimple(model, context, options).result();
assert.equal(first.stopReason, "toolUse");
assert.equal(first.content[0].name, "read");
assert.deepEqual(first.content[0].arguments, { path: "note.txt" });
context.messages.push(first, { role: "toolResult", toolCallId: "call_1", toolName: "read", content: [{ type: "text", text: "Synthetic file content." }], isError: false, timestamp: 1 });
const second = await streamSimple(model, context, options).result();
assert.equal(second.stopReason, "stop");
assert.equal(second.content[0].text, "OK");
assert.ok(requests[1].messages.some((m) => m.role === "tool" && m.tool_call_id === "call_1"));
assert.equal(second.usage.input, 100);
assert.equal(second.usage.cacheRead, 20);
assert.equal(second.usage.output, 8);
assert.equal(requests.length, 2);
const aborted = await streamSimple(model, context, { ...options, signal: AbortSignal.abort() }).result();
assert.equal(aborted.stopReason, "aborted");
assert.equal(requests.length, 2);
console.log(JSON.stringify({ checkedOn: "2026-12-11", piVersion: "1.8.0", transport: "actual Pi OpenAI-compatible serializer with synthetic fetch; Docker network disabled",
  model: model.id, toolCallAndResultVerified: true, unmanagedEffortFieldOmitted: true, syntheticUsageParsed: true,
  preAbortedRequestNotSent: true, scriptedRequests: requests.length, liveProviderRequests: 0, passed: true }, null, 2));
