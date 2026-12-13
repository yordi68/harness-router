// Observe a single literal command. Shell control flow, expansions and I/O
// redirection obscure the exit status or what actually ran.
function literalWords(command: string): string[] | undefined {
  if (!command.trim() || /[\r\n;&|<>\x60$\\(){}*?#!]/u.test(command)) return;
  const words: string[] = [];
  const token = /(?:'[^']*'|"[^"]*"|[^\s'"]+)(?:\s+|$)/gy;
  const text = command.trim();
  while (token.lastIndex < text.length) {
    const match = token.exec(text);
    if (!match) return;
    const word = match[0].trim();
    words.push(word.startsWith("'") || word.startsWith('"') ? word.slice(1, -1) : word);
  }
  return words;
}

// Setup commands may precede a test runner. Only the final segment decides
// the exit status, so `py_compile ... && pytest` is still a test command.
function literalChain(command: string): string[][] | undefined {
  if (!command.trim() || /[\r\n;|<>`$\\(){}*?#!]/u.test(command)) return;
  const parts = command.split("&&").map(part => part.trim());
  if (parts.length < 2 || parts.some(part => !part)) return;
  const segments = parts.map(literalWords);
  if (segments.some(segment => !segment)) return;
  return segments as string[][];
}

export function createTestCommandRecognizer(configured: readonly string[]) {
  const prefixes = configured.map(literalWords);
  if (prefixes.some(words => !words)) throw new Error("Test command prefixes must be single literal commands.");
  const matches = (words: string[]) => {
    const prefix = prefixes.find(parts => parts!.every((word, index) => words[index] === word));
    if (!prefix) return false;
    const args = words.slice(prefix.length);
    // Listing or inspecting tests is not a test pass. npm options before its
    // delimiter can also change whether the package's test script runs.
    if (prefix[0] === "npm" && args.length && args[0] !== "--") return false;
    return !args.some(arg => /^(?:-h|-V|--(?:help|version|collect(?:-only|only)?|co|fixtures(?:-per-test)?|funcargs|markers|trace-config|setup-plan|ignore-scripts))(?:=|$)/u.test(arg));
  };
  return (command: string) => {
    const words = literalWords(command);
    if (words) return matches(words);
    const segments = literalChain(command);
    // Only the final segment decides the exit status. Setup commands such as
    // py_compile or cd may precede the test runner.
    return !!segments && matches(segments[segments.length - 1]);
  };
}

// Routine searches and reads are deliberately weak evidence. A failed edit,
// write, build or reproducer can corroborate a separate failed test.
export function isWorkFailure(toolName: string, command?: string): boolean {
  if (toolName === "edit" || toolName === "write") return true;
  return toolName === "bash" && !!command &&
    /^(?:python(?:3(?:\.\d+)?)?|node|npm|pnpm|yarn|make|cargo|go)(?:\s|$)/u.test(command.trim());
}
