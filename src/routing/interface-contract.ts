import { lstatSync, readFileSync, realpathSync } from "node:fs";
import { relative, resolve } from "node:path";

export interface InterfaceContract {
  type?: string;
  name: string;
  path: string;
  publicApi?: string;
  members: string[];
  description?: string;
}

export interface InterfaceFailure {
  path: string;
  name: string;
  kind: "file_missing" | "symbol_missing" | "member_missing" | "unsafe_path" | "unreadable";
  missingMembers: string[];
}

function field(block: string, name: string): string | undefined {
  const match = new RegExp(`^${name}:\\s*(.*)$`, "im").exec(block);
  return match?.[1]?.trim().replace(/^`|`$/g, "");
}

export function parseInterfaceContracts(text: string): InterfaceContract[] {
  const headings = [...text.matchAll(/^##\s+Interface\s*$/gim)];
  const contracts: InterfaceContract[] = [];
  for (let index = 0; index < headings.length; index++) {
    const start = headings[index].index! + headings[index][0].length;
    const next = headings.slice(index + 1).find(heading => heading.index! > start)?.index ?? text.length;
    const block = text.slice(start, next).split(/^##\s+/m)[0];
    const name = field(block, "Name");
    const path = field(block, "Path");
    if (!name || !path) continue;
    const publicApi = field(block, "Public API");
    const members = publicApi
      ? [...publicApi.matchAll(/\b([A-Za-z_][A-Za-z0-9_]*)\s*=\s*\d+/g)].map(match => match[1])
      : [];
    contracts.push({ type: field(block, "Type"), name, path,
      publicApi, members, description: field(block, "Description") });
  }
  return contracts;
}

function moduleBinding(source: string, name: string): boolean {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`^\\s*(?:async\\s+def|class|def)\\s+${escaped}\\b|^\\s*${escaped}\\s*=|^\\s*from\\s+\\S+\\s+import\\s+[^\\n]*\\b${escaped}\\b`, "m")
    .test(source);
}

function classBody(source: string, name: string): string | undefined {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = new RegExp(`^class\\s+${escaped}\\b[^\\n]*:\\s*\\n`, "m").exec(source);
  if (!match) return;
  const start = match.index + match[0].length;
  const lines = source.slice(start).split("\n");
  const body: string[] = [];
  for (const line of lines) {
    if (line.trim() && !/^\s/.test(line)) break;
    body.push(line);
  }
  return body.join("\n");
}

export function checkInterfaceContracts(cwd: string, contracts: readonly InterfaceContract[]): InterfaceFailure[] {
  const root = realpathSync(cwd);
  const failures: InterfaceFailure[] = [];
  for (const contract of contracts) {
    const target = resolve(root, contract.path);
    if (!target.startsWith(root + "/")) {
      failures.push({ path: contract.path, name: contract.name, kind: "unsafe_path", missingMembers: [] });
      continue;
    }
    let info;
    try { info = lstatSync(target); }
    catch { failures.push({ path: contract.path, name: contract.name, kind: "file_missing", missingMembers: [] }); continue; }
    if (info.isSymbolicLink() || !info.isFile()) {
      failures.push({ path: contract.path, name: contract.name, kind: "unsafe_path", missingMembers: [] });
      continue;
    }
    let source: string;
    try { source = readFileSync(target, "utf8"); }
    catch { failures.push({ path: contract.path, name: contract.name, kind: "unreadable", missingMembers: [] }); continue; }
    if (!contract.path.endsWith(".py")) continue;
    const top = contract.name.split(".")[0];
    if (!moduleBinding(source, top)) {
      failures.push({ path: contract.path, name: contract.name, kind: "symbol_missing", missingMembers: [] });
      continue;
    }
    if (contract.members.length) {
      const body = classBody(source, top);
      const missing = contract.members.filter(member =>
        !body || !new RegExp(`^\\s+${member.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*=`, "m").test(body));
      if (!body || missing.length) {
        failures.push({ path: contract.path, name: contract.name, kind: "member_missing", missingMembers: body ? missing : contract.members });
      }
    }
  }
  return failures;
}

export function formatInterfaceReminder(failures: readonly InterfaceFailure[]): string {
  const details = failures.map(failure => {
    if (failure.kind === "member_missing") {
      return `- ${failure.name} in ${failure.path} is missing members: ${failure.missingMembers.join(", ")}`;
    }
    if (failure.kind === "file_missing") return `- ${failure.name}: ${failure.path} does not exist`;
    if (failure.kind === "symbol_missing") return `- ${failure.name} is not defined in ${failure.path}`;
    if (failure.kind === "unreadable") return `- ${failure.path} could not be read`;
    return `- ${failure.path} is outside the workspace or is not a regular file`;
  });
  return `The task's declared interface is not implemented:\n${details.join("\n")}\nDo not finish until the declared symbol exists at the declared path and can be imported. Then rerun the relevant tests.`;
}
