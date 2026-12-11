import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

// Explicit offline fixture only. Never loaded by the production extension.
export default function (pi: ExtensionAPI) {
  let notify = (_data: object) => {};
  let calls = 0;
  pi.on("session_start", (_event, ctx) => {
    notify = (data) => ctx.ui.notify(`OFFLINE_CHECK ${JSON.stringify(data)}`, "info");
  });
  globalThis.fetch = async (resource, options) => {
    const url = String(resource);
    if (!url.startsWith("https://api.cloudflare.com/client/v4/accounts/00000000000000000000000000000000/ai/run/@cf/cloudflare/clef-flash")) {
      throw new Error("Offline Clef fixture rejected an unexpected request.");
    }
    const body = JSON.parse(String(options?.body));
    if (body.model !== "clef-flash" || body.questions?.routing?.type !== "choice") throw new Error("Invalid fixture request.");
    notify({ kind: "clef_fixture", call: ++calls, transport: "scripted; no network" });
    if (process.env.ROUTER_CLEF_ERROR_FIXTURE === "1") return Response.json({ success: false }, { status: 429 });
    return Response.json({
      success: true,
      result: {
        model: "clef-flash",
        answers: { routing: { type: "choice", choice: "escalate", probabilities: { stay: 0.05, escalate: 0.95 }, confidence: 0.9 } },
        usage: { input_tokens: 100, output_tokens: 8 },
      },
    });
  };
}
