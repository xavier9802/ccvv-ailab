import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { getStore } from '../../apps/platform-web/lib/store.mjs';

const readJson = async (path) => JSON.parse(await readFile(new URL('../../' + path, import.meta.url), 'utf8'));

test('Self-Hosted Core rejects the retired CloudBase storage mode explicitly', () => {
  assert.throws(
    () => getStore({ NP_STORAGE: 'cloudbase', CLOUDBASE_ENV_ID: 'legacy-env-123' }),
    /CLOUDBASE_STORAGE_DISABLED_IN_SELFHOST/
  );
});

test('retired CloudBase packages and SDK dependencies are completely removed from Self-Hosted workspace', async () => {
  const app = await readJson('apps/platform-web/package.json');
  const selfhostWorker = await readJson('services/selfhost-worker/package.json');
  const lock = await readFile(new URL('../../pnpm-lock.yaml', import.meta.url), 'utf8');
  assert.equal(app.dependencies?.['@cloudbase/node-sdk'], undefined);
  assert.equal(selfhostWorker.dependencies?.['@cloudbase/node-sdk'], undefined);
  assert.equal(existsSync(new URL('../../packages/providers', import.meta.url)), false);
  assert.equal(existsSync(new URL('../../services/deployment-worker', import.meta.url)), false);
  assert.equal(existsSync(new URL('../../infra/cloudbase', import.meta.url)), false);
  assert.doesNotMatch(lock, /@cloudbase\/node-sdk|tencentcloud-sdk-nodejs-tcbr/);
});
