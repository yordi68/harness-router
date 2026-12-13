import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import router from "../src/index.ts";
import { loadCloudflareCredentials } from "./harbor-credentials.ts";

// Held-out Best only: load the real router and activate the virtual model
// before Harbor's task prompt. Harbor keeps the prompt, tools, loop, timeout,
// compaction and verifier; no max-turns extension is added here.
export default function (pi: ExtensionAPI) {
  if (!process.env.ROUTER_MODEL_POOL || process.env.ROUTER_MODEL_POOL === "cloudflare-google") loadCloudflareCredentials();
  router(pi);
  pi.on("session_start", async (_event, ctx) => {
    const model = ctx.modelRegistry.find("routed-harness", "auto");
    if (!model || ctx.model?.provider !== model.provider || ctx.model?.id !== model.id) {
      throw new Error("Held-out Best run could not select the virtual routing model.");
    }
    const effort = process.env.ROUTER_HARBOR_INITIAL_EFFORT;
    if (effort) pi.setThinkingLevel(effort as any);
    pi.appendEntry("routed-harness-harbor-run", {
      purpose: process.env.ROUTER_EVALUATION_PURPOSE ?? "development",
      selectionId: process.env.ROUTER_SELECTION_ID ?? null,
      piVersionRequired: "1.8.0",
      selectedProvider: model.provider,
      selectedModel: model.id,
      initialEffort: effort ?? null,
      ...(process.env.ROUTER_REQUIRE_WORKSPACE_ACTION === "1" ? { workspaceActionRequired: true } : {}),
    });
  });
}
