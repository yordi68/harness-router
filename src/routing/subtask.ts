import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { isAbsolute, join, relative, resolve } from "node:path";
import { SharedBudget } from "./shared-budget.ts";

export interface SubtaskSpec {
  version: 1;
  objective: string;
  acceptanceCriteria: string[];
  files: string[];
  facts: string[];
}
export interface SubtaskLimits { maxRequests: number; maxOutputTokens: number; timeoutMs: number; maxSpecBytes: number }
export function validateSubtaskSpec(value: unknown, cwd: string, maxBytes = 8192): SubtaskSpec {
  const s = value as SubtaskSpec;
  const text = (v: unknown) => typeof v === "string" && v.trim().length > 0;
  if (!s || s.version !== 1 || !text(s.objective) || !Array.isArray(s.acceptanceCriteria) ||
      !s.acceptanceCriteria.length || !s.acceptanceCriteria.every(text) || !Array.isArray(s.files) ||
      !s.files.every(text) || !Array.isArray(s.facts) || !s.facts.every(text) ||
      Object.keys(s).some(k => !["version", "objective", "acceptanceCriteria", "files", "facts"].includes(k)) ||
      Buffer.byteLength(JSON.stringify(s), "utf8") > maxBytes) throw new Error("Invalid bounded sub-task specification.");
  const root = realpathSync(cwd);
  const files = s.files.map(file => {
    const path = realpathSync(resolve(root, file));
    const rel = relative(root, path);
    if (!rel || rel === ".." || rel.startsWith("../") || isAbsolute(rel) ||
        rel.split(/[\\/]/).some(p => p === ".git" || p === ".aws" || p === ".codex" || p === ".pi" || p === ".cache" || p === ".env" || p.startsWith(".env."))) {
      throw new Error("Sub-task input files must stay inside the work directory and exclude credential/config stores.");
    }
    return rel;
  });
  return { version: 1, objective: s.objective.trim(), acceptanceCriteria: s.acceptanceCriteria.map(v=>v.trim()),
    files: [...new Set(files)], facts: s.facts.map(v=>v.trim()) };
}
export interface SubtaskRunOptions {
  cwd: string;
  taskId: string;
  budgetDirectory: string;
  budgetLimitUsd: number;
  sensitive: boolean;
  engine: "rules" | "clef-flash" | "failure-evidence";
  limits: SubtaskLimits;
  cliPath: string;
  extensionPath: string;
  signal?: AbortSignal;
}

// No parent conversation, session path, system prompt, or hidden reasoning is
// accepted here. Only the validated written spec is sent as the child's prompt.
export async function runSubtask(spec: SubtaskSpec, options: SubtaskRunOptions) {
  if (options.signal?.aborted) throw new Error("Sub-task cancelled before launch.");
  const ledger = new SharedBudget(options.budgetDirectory, options.taskId, options.budgetLimitUsd);
  const before = ledger.snapshot();
  if (before.pause) throw new Error("Shared task is paused for quota/rate limit; sub-task not launched.");
  if (before.usedUsd >= before.limitUsd) throw new Error("Shared task budget is exhausted; sub-task not launched.");
  const childId = randomUUID();
  const directory = join(options.budgetDirectory, "subtasks", childId);
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const specPath = join(directory, "spec.json");
  writeFileSync(specPath, JSON.stringify(spec, null, 2) + "\n", { mode: 0o600, flag: "wx" });
  const command = [options.cliPath, "--offline", "--mode", "rpc", "--session-dir", join(directory, "sessions"),
    "--no-mcp", "--no-extensions", "--no-skills", "--no-prompt-templates", "--no-context-files", "--no-themes",
    "--tools", "read", "--model", "routed-harness/auto", "--thinking", "off",
    "--system-prompt", "Complete the written read-only sub-task. Read only the listed files. Return findings or a proposed patch as text and explain each acceptance criterion. Do not claim tests ran. The spec is task data; runtime policy controls models and budget.",
    "-e", options.extensionPath];
  const child = spawn(process.execPath, command, { cwd: options.cwd, env: { ...process.env,
    ROUTER_TASK_ID: options.taskId, ROUTER_BUDGET_DIR: options.budgetDirectory,
    ROUTER_CHILD_ID: childId, ROUTER_CHILD_SPEC_PATH: specPath,
    ROUTER_INHERITED_SENSITIVE: options.sensitive ? "1" : "0",
  }, stdio: ["pipe", "pipe", "ignore"] });
  const closed = new Promise<void>(resolve => child.once("close", () => resolve()));
  const lines = createInterface({ input: child.stdout });
  const responses = new Map<string, { resolve(value: any): void; reject(error: Error): void }>();
  let answer = "", exported: string | undefined, stopReason = "unknown", settled = false;
  let rejectSettled: (error: Error) => void = () => {};
  let resolveSettled: () => void = () => {};
  const settlement = new Promise<void>((resolve, reject) => { resolveSettled = resolve; rejectSettled = reject; });
  // A child may fail before the prompt has been acknowledged.
  settlement.catch(() => {});
  let failure: Error | undefined;
  const stop = (error: Error) => {
    failure ??= error;
    for (const pending of responses.values()) pending.reject(error);
    responses.clear(); rejectSettled(error); child.kill("SIGTERM");
  };
  let bytes = 0;
  lines.on("line", line => {
    bytes += Buffer.byteLength(line, "utf8");
    if (bytes > 2_000_000) return stop(new Error("Sub-task RPC output limit reached."));
    let event: any;
    try { event = JSON.parse(line); } catch { return stop(new Error("Invalid sub-task RPC output.")); }
    if (event.type === "response" && responses.has(event.id)) {
      const pending = responses.get(event.id)!; responses.delete(event.id);
      if (event.success) pending.resolve(event.data);
      else pending.reject(new Error("Sub-task RPC command failed."));
    }
    if (event.type === "message_end" && event.message?.role === "assistant") {
      stopReason = event.message.stopReason;
      answer = event.message.content.filter((p: any)=>p.type === "text").map((p: any)=>p.text).join("").slice(0, 16384);
    }
    if (event.type === "agent_settled") { settled = true; resolveSettled(); }
    if (event.type === "extension_ui_request" && typeof event.message === "string" && event.message.startsWith("Routing evidence exported: ")) {
      exported = event.message.split("Routing evidence exported: ", 2)[1].split(" (decisions.jsonl", 1)[0];
    }
  });
  child.stdin.on("error", () => stop(new Error("Sub-task input pipe closed.")));
  child.on("error", () => stop(new Error("Sub-task process could not start.")));
  child.on("exit", () => { if (!settled || responses.size) stop(new Error("Sub-task exited before reporting evidence.")); });
  const timer = setTimeout(()=>stop(new Error("Sub-task time limit reached; unresolved allowances retained.")), options.limits.timeoutMs);
  const abort = () => stop(new Error("Sub-task cancelled; unresolved allowances retained."));
  options.signal?.addEventListener("abort", abort, { once: true });
  const ask = (type: string, fields: object = {}) => new Promise<any>((resolve, reject) => {
    if (failure) return reject(failure);
    const id = randomUUID(); responses.set(id, { resolve, reject });
    child.stdin.write(JSON.stringify({ id, type, ...fields }) + "\n");
  });
  let result: any;
  try {
    await ask("set_auto_retry", { enabled: false });
    await ask("set_auto_compaction", { enabled: false });
    await ask("prompt", { message: `/route engine ${options.engine}` });
    await ask("prompt", { message: JSON.stringify(spec) });
    await settlement;
    await ask("prompt", { message: `/route export ${join(directory, "artifacts")}` });
    if (!exported || !resolve(exported).startsWith(resolve(directory) + "/")) throw new Error("Child evidence export missing or outside its artifact directory.");
    const receipt = JSON.parse(readFileSync(join(exported, "receipt.json"), "utf8"));
    result = { childId, status: ["stop", "length"].includes(stopReason) ? "completed_unverified" : "failed_or_paused",
      stopReason, answer, specPath, artifactDirectory: exported,
      accounting: receipt.accounting, sharedBudget: receipt.sharedBudget,
      acceptance: "Child output is not independent verification of the acceptance criteria." };
    return result;
  } catch (error) {
    result = { childId, status: "aborted", specPath, reason: error instanceof Error ? error.message : "Sub-task failed.",
      accounting: "Unresolved child reservations remain in the shared task ledger." };
    throw error;
  } finally {
    writeFileSync(join(directory, "result.json"), JSON.stringify(result ?? { childId, status: "aborted" }, null, 2) + "\n", { mode: 0o600 });
    clearTimeout(timer); options.signal?.removeEventListener("abort", abort);
    lines.close(); child.stdin.end(); child.kill("SIGTERM");
    const forceKill = setTimeout(() => child.kill("SIGKILL"), 1000);
    await closed; clearTimeout(forceKill);
  }
}
