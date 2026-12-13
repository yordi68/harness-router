// Offline only. Simulate Pi replacing fetch before session_start.
import assert from 'node:assert/strict';
import { test } from "../testcases/_collect.mjs";
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
test('guard installs after Pi startup and bounds actual transport calls', async (t) => {
  const directory=mkdtempSync(join(tmpdir(),'http-guard-test-'));
  t.after(()=>rmSync(directory,{recursive:true,force:true}));
  process.env.ROUTER_TASK_ID='offline-guard-unit';
  process.env.ROUTER_BUDGET_DIR=directory;
  await import('./pool-live-guard.mjs');
  let calls = 0;
  globalThis.fetch = async () => { calls++; return new Response('{}'); };
  process.env.CLOUDFLARE_ACCOUNT_ID = '0'.repeat(32);
  globalThis[Symbol.for('pool-live.install-guard')]();
  globalThis[Symbol.for('pool-live.install-guard')](); // Reinstall must not recurse/reset.
  const cf = `https://api.cloudflare.com/client/v4/accounts/${process.env.CLOUDFLARE_ACCOUNT_ID}/ai/v1/chat/completions`;
  const opts = {method:'POST',body:JSON.stringify({model:'@cf/zai-org/glm-4.7-flash',max_tokens:2048})};
  await fetch(cf,opts);
  await assert.rejects(fetch(cf,opts));
  await assert.rejects(fetch('https://example.com',opts));
  await assert.rejects(fetch(cf,{...opts,body:JSON.stringify({model:'@cf/zai-org/glm-4.7-flash',max_tokens:9999})}));
  const google='https://generativelanguage.googleapis.com/v1beta/models/gemini-3.1-flash-lite:streamGenerateContent';
  await fetch(google,{method:'POST',body:JSON.stringify({generationConfig:{maxOutputTokens:2048}})});
  await assert.rejects(fetch(google,{method:'POST',body:JSON.stringify({generationConfig:{maxOutputTokens:1024}})}));
  assert.equal(calls,2);
});
