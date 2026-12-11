import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

// Pi already supplies the compatible transport. Register just our bounded
// catalog/credential mapping; do not implement or rewrite transcript handling.
export function registerCloudflareCoding(pi: ExtensionAPI, env: Record<string, string | undefined>) {
  const account = env.CLOUDFLARE_ACCOUNT_ID;
  if (!account || !/^[a-fA-F0-9]{32}$/.test(account)) return;
  pi.registerProvider("cloudflare-workers-ai", {
    api: "openai-completions",
    baseUrl: `https://api.cloudflare.com/client/v4/accounts/${account}/ai/v1`,
    apiKey: "$CLOUDFLARE_API_TOKEN",
    models: [{
      id: "@cf/zai-org/glm-4.7-flash", name: "GLM-4.7-Flash (unmanaged effort)",
      reasoning: true, input: ["text"], contextWindow: 131072, maxTokens: 131072,
      cost: { input: 0.0605, output: 0.4, cacheRead: 0.0605, cacheWrite: 0.0605 },
      // 'off' means Pi sends no effort control. It does not claim that the
      // model's internal reasoning is disabled. Graded controls are unverified.
      thinkingLevelMap: { off: "off", minimal: null, low: null, medium: null, high: null, xhigh: null, max: null },
      compat: { supportsReasoningEffort: false, supportsStore: false, supportsDeveloperRole: false },
    }],
  });
}
