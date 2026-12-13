import assert from 'node:assert/strict';
import { test } from "./_collect.mjs";
import { mkdtempSync, writeFileSync, chmodSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadCloudflareCredentials } from '../eval/harbor-credentials.ts';

test('Harbor reads staged Cloudflare credentials without exposing values in errors', () => {
  const directory = mkdtempSync(join(tmpdir(), 'router-staged-creds-'));
  const path = join(directory, 'cloudflare.json');
  const keys = ['ROUTER_CLOUDFLARE_CREDENTIALS', 'CLOUDFLARE_ACCOUNT_ID', 'CLOUDFLARE_API_TOKEN'];
  const saved = Object.fromEntries(keys.map(key => [key, process.env[key]]));
  try {
    delete process.env.ROUTER_CLOUDFLARE_CREDENTIALS;
    assert.throws(loadCloudflareCredentials, /not configured/);
    process.env.ROUTER_CLOUDFLARE_CREDENTIALS = path;
    const secret = 'never-print-this-token';
    const account = 'a'.repeat(32);
    writeFileSync(path, JSON.stringify({accountId: account, apiToken: secret}), {mode: 0o600});
    loadCloudflareCredentials();
    assert.equal(process.env.CLOUDFLARE_ACCOUNT_ID, account);
    assert.equal(process.env.CLOUDFLARE_API_TOKEN, secret);
    const errorIsSanitized = error => {
      assert.equal(error.message, 'Cloudflare credential file is unavailable, invalid or not private.');
      assert.ok(!error.message.includes(secret));
      return true;
    };
    chmodSync(path, 0o644);
    assert.throws(loadCloudflareCredentials, errorIsSanitized);
    chmodSync(path, 0o600);
    for (const value of [secret, 'null', JSON.stringify({accountId: 'bad', apiToken: secret}),
                         JSON.stringify({accountId: account, apiToken: `${secret} with whitespace`})]) {
      writeFileSync(path, value);
      assert.throws(loadCloudflareCredentials, errorIsSanitized);
    }
    rmSync(path);
    assert.throws(loadCloudflareCredentials, errorIsSanitized);
  } finally {
    for (const key of keys) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
    rmSync(directory, {recursive: true, force: true});
  }
});
