import { readFileSync, statSync } from "node:fs";

// Read only inside the task container. Values never enter Harbor's host
// environment, command arguments, config snapshots or diagnostic messages.
export function loadCloudflareCredentials() {
  const path = process.env.ROUTER_CLOUDFLARE_CREDENTIALS;
  if (!path) throw new Error("Cloudflare credential file is not configured.");
  let data: { accountId?: unknown; apiToken?: unknown };
  try {
    if ((statSync(path).mode & 0o777) !== 0o600) throw new Error();
    data = JSON.parse(readFileSync(path, "utf8"));
    if (!data || typeof data.accountId !== "string" || !/^[a-fA-F0-9]{32}$/.test(data.accountId)
        || typeof data.apiToken !== "string" || !data.apiToken || /\s/.test(data.apiToken)) throw new Error();
  } catch {
    throw new Error("Cloudflare credential file is unavailable, invalid or not private.");
  }
  process.env.CLOUDFLARE_ACCOUNT_ID = data.accountId as string;
  process.env.CLOUDFLARE_API_TOKEN = data.apiToken as string;
}
