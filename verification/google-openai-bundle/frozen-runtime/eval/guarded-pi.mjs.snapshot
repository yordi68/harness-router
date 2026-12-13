// Official Pi 1.8.0 source CLI startup, with the evaluation HTTP gate inserted
// after setupCli() and before main(). This avoids an extension-hook failure
// silently leaving a pinned baseline unguarded. No model/effort is selected here.
import { readFileSync, realpathSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { evaluationTransportSymbol } from '../src/routing/evaluation-transport.ts';
import { createTransportGuard } from './transport-guard.mjs';

export function loadTransportPolicy(pool = process.env.ROUTER_MODEL_POOL) {
  const alternate = pool === 'google-openai';
  if (pool && pool !== 'cloudflare-google' && !alternate) throw new Error('Unknown evaluation model pool.');
  const name = alternate ? './transport-policy-google-openai.json' : './transport-policy.json';
  const policy = JSON.parse(readFileSync(new URL(name, import.meta.url), 'utf8'));
  if ((policy.profile === 'google-openai') !== alternate) throw new Error('Transport profile does not match evaluation model pool.');
  return policy;
}

export async function runGuardedPi({transport, policy: testPolicy, args = process.argv.slice(2)} = {}) {
  const executable = realpathSync(process.env.ROUTER_PI_ENTRY ?? execFileSync('sh', ['-c', 'command -v pi'], {encoding: 'utf8'}).trim());
  let root = dirname(executable);
  for (let i = 0; i < 5 && !root.endsWith('/pi-coding-agent'); i++) root = dirname(root);
  const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  if (pkg.name !== '@earendil-works/pi-coding-agent' || pkg.version !== '1.8.0') throw new Error('Evaluation requires installed Pi 1.8.0.');
  const {setupCli} = await import(pathToFileURL(join(root, 'dist/cli/setup.js')));
  setupCli();
  const directory = process.env.ROUTER_BUDGET_DIR;
  const taskId = process.env.ROUTER_TASK_ID;
  if (!directory || !taskId) throw new Error('Evaluation requires durable task budget identity.');
  const policy = testPolicy ?? loadTransportPolicy();
  if (!transport && policy.profile === 'google-openai' && process.env.ROUTER_ALLOW_OPENAI_API !== '1') {
    throw new Error('Live Google/OpenAI evaluation requires ROUTER_ALLOW_OPENAI_API=1.');
  }
  const guard = createTransportGuard({directory, taskId, condition: process.env.ROUTER_EVAL_CONDITION,
    policy, selectionId: process.env.ROUTER_SELECTION_ID ?? null, purpose: process.env.ROUTER_EVALUATION_PURPOSE ?? 'development', evidenceKind: transport ? 'scripted-offline' : 'provider', auditPath: join(directory, 'http-events.jsonl'), fetchImpl: transport ?? globalThis.fetch});
  // Known evaluation loaders do not replace fetch. A later replacement must
  // fail visibly rather than bypass this gate. Other HTTP clients/tool shells
  // are outside this model-transport boundary.
  Object.defineProperty(globalThis, evaluationTransportSymbol, {value:Object.freeze({snapshot:guard.snapshot,resumeQuota:guard.resumeQuota}),writable:false,configurable:false});
  Object.defineProperty(globalThis, 'fetch', {value: guard.fetch, writable: false, configurable: false});
  const {main} = await import(pathToFileURL(join(root, 'dist/main.js')));
  await main(args);
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { await runGuardedPi(); }
  catch { console.error('Guarded Pi startup failed; no unguarded fallback was started.'); process.exitCode = 1; }
}
