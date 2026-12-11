import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { registerCloudflareCoding } from "../src/providers/cloudflare-coding.ts";
import { loadCloudflareCredentials } from "./harbor-credentials.ts";

// Pinned B registers only the physical provider. No router, policy or engine
// is installed, and no request is made while loading this extension.
export default function (pi: ExtensionAPI) {
  loadCloudflareCredentials();
  registerCloudflareCoding(pi, process.env);
}
