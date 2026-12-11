import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import router from "../src/index.ts";

// Development integration only: load the real router and activate it before
// Harbor's task prompt. Harbor's max_turns extension limits completed turns.
export default function (pi: ExtensionAPI) {
  router(pi);
  pi.on("session_start", async (_event, ctx) => {
    const model = ctx.modelRegistry.find("routed-harness", "auto");
    if (!model || !await pi.setModel(model)) {
      throw new Error("Harbor smoke check could not select the virtual routing model.");
    }
    pi.setThinkingLevel("low");
    pi.appendEntry("routed-harness-harbor-smoke", {
      purpose: "development integration smoke check",
      piVersionRequired: "1.8.0",
      maxCompletedTurns: 3,
      selectedProvider: model.provider,
      selectedModel: model.id,
      initialEffort: "low",
    });
  });
}
