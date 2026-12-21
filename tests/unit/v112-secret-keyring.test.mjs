import test from 'node:test';
import assert from 'node:assert/strict';
import { createCipheriv, createHash, randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { bootstrap, initial, passwordHash, signSession } from '../../apps/platform-web/lib/catalog.mjs';
import { localStore } from '../../apps/platform-web/lib/store.mjs';
import {
  aiGatewayHandler,
  decryptGatewaySecret,
  encryptGatewaySecret,
  inspectGatewaySecret,
  resolveSecretKeyRing,
} from '../../apps/platform-web/lib/ai-gateway.mjs';
import { saveWechatConfig, wechatPublicView } from '../../apps/platform-web/lib/wechat-auth.mjs';

const origin = 'https://ailab.fixture.invalid';
const adminPass = 'AdminPass12345!';

function legacyV1Encrypt(plaintext, secret, domain = 'ailab-ai-gateway-v1') {
  const key = createHash('sha256').update(`${domain}:${secret}`).digest();
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([cipher.update(String(plaintext), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString('base64url')}:${tag.toString('base64url')}:${enc.toString('base64url')}`;
}

test('v1.1.2: dedicated NP_DATA_ENCRYPTION_KEY decouples secrets from NP_SESSION_SECRET rotation and supports *_PREVIOUS seamless migration', async () => {
  const oldSession = 'old-session-secret-'.repeat(3);
  const newSession = 'new-session-secret-'.repeat(3);
  const dataKey1 = 'dedicated-data-key-one-'.repeat(3);
  const dataKey2 = 'dedicated-data-key-two-'.repeat(3);

  // 1. Legacy v1 blob encrypted with old NP_SESSION_SECRET decrypts via NP_SESSION_SECRET_PREVIOUS
  const legacyBlob = legacyV1Encrypt('sk-live-deepseek-999', oldSession);
  const envAfterSessionRotateWithPrev = {
    NP_SESSION_SECRET: newSession,
    NP_SESSION_SECRET_PREVIOUS: oldSession,
  };
  assert.equal(decryptGatewaySecret(legacyBlob, envAfterSessionRotateWithPrev), 'sk-live-deepseek-999');
  assert.equal(inspectGatewaySecret(legacyBlob, envAfterSessionRotateWithPrev).status, 'reencrypt_recommended');

  // 2. Without *_PREVIOUS, fails cleanly with typed AI_SECRET_DECRYPT_FAILED (status 500)
  const envBroken = { NP_SESSION_SECRET: newSession };
  assert.throws(
    () => decryptGatewaySecret(legacyBlob, envBroken),
    (e) => e.message === 'AI_SECRET_DECRYPT_FAILED' && e.status === 500
  );
  assert.equal(inspectGatewaySecret(legacyBlob, envBroken).status, 'decrypt_failed');

  // 3. Dedicated NP_DATA_ENCRYPTION_KEY survives NP_SESSION_SECRET rotation untouched
  const v2Blob = encryptGatewaySecret('sk-dedicated-key-abc', {
    NP_SESSION_SECRET: oldSession,
    NP_DATA_ENCRYPTION_KEY: dataKey1,
  });
  assert.ok(v2Blob.startsWith('v2:'));
  const envSessionRotated = {
    NP_SESSION_SECRET: newSession,
    NP_DATA_ENCRYPTION_KEY: dataKey1,
  };
  assert.equal(decryptGatewaySecret(v2Blob, envSessionRotated), 'sk-dedicated-key-abc');
  assert.equal(inspectGatewaySecret(v2Blob, envSessionRotated).status, 'ok');

  // 4. Dedicated key rotation via NP_DATA_ENCRYPTION_KEY_PREVIOUS
  const envDataKeyRotated = {
    NP_SESSION_SECRET: newSession,
    NP_DATA_ENCRYPTION_KEY: dataKey2,
    NP_DATA_ENCRYPTION_KEY_PREVIOUS: dataKey1,
  };
  assert.equal(resolveSecretKeyRing(envDataKeyRotated).length, 3);
  assert.equal(decryptGatewaySecret(v2Blob, envDataKeyRotated), 'sk-dedicated-key-abc');
  assert.equal(inspectGatewaySecret(v2Blob, envDataKeyRotated).status, 'reencrypt_recommended');
});

test('v1.1.2: AI Gateway surfaces secretStatus/keyHealth, supports one-click reencrypt-secrets, never returns raw AI_GATEWAY_ERROR on stale keys, and fails over to healthy backup', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'ailab-v112-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const store = localStore(join(dir, 'catalog.json'));

  const oldSession = 'old-host-session-secret-'.repeat(2);
  const newSession = 'new-host-session-secret-'.repeat(2);
  const dataKey = 'brand-new-dedicated-data-key-'.repeat(2);
  const envOld = {
    NODE_ENV: 'production',
    NP_STORAGE: 'local',
    NP_PUBLIC_ORIGIN: origin,
    NP_ADMIN_NAME: 'admin',
    NP_ADMIN_PASSWORD_HASH: passwordHash(adminPass),
    NP_SESSION_SECRET: oldSession,
  };

  const rawAppToken = 'ailab_ai_test_token_1234567890abcdef';
  const appTokenHash = createHash('sha256').update(rawAppToken).digest('hex');

  // Seed legacy provider + healthy backup provider + WeChat secret + active plugin client
  await store.transact((s) => {
    const base = initial();
    Object.assign(s, base);
    s.apps.push({
      id: 'app.ailab.writer',
      name: 'AI Writer',
      version: '1.0.0',
      visible: true,
      archived: false,
      managed: { status: 'RUNNING', basePath: '/apps/writer' },
    });
    s.aiGateway = {
      enabled: true,
      globalDailyRequestLimit: 2000,
      globalDailyTokenLimit: 2000000,
      providers: [
        {
          id: 'prov-primary',
          name: 'Primary Broken',
          baseUrl: 'https://primary.example.invalid/v1',
          models: ['deepseek-chat'],
          enabled: true,
          priority: 10,
          apiKeyEnc: legacyV1Encrypt('sk-old-primary', oldSession),
          apiKeyHint: 'sk-o••••mary',
        },
        {
          id: 'prov-backup',
          name: 'Backup Healthy',
          baseUrl: 'https://backup.example.invalid/v1',
          models: ['backup-chat'],
          enabled: true,
          priority: 20,
          apiKeyEnc: encryptGatewaySecret('sk-new-backup', { NP_SESSION_SECRET: newSession }),
          apiKeyHint: 'sk-n••••ckup',
        },
      ],
      aliases: {
        default: {
          providerId: 'prov-primary',
          model: 'deepseek-chat',
          fallbackProviderId: 'prov-backup',
          fallbackModel: 'backup-chat',
        },
      },
      clients: [
        {
          appId: 'app.ailab.writer',
          tokenHash: appTokenHash,
          enabled: true,
          dailyRequestLimit: null,
          dailyTokenLimit: null,
        },
      ],
      usage: [],
    };
    saveWechatConfig(s, { enabled: true, mpAppId: 'wx1234567890', mpAppSecret: 'wx-secret-old' }, envOld);
    return { value: true };
  });

  // Scenario A: Host rotated NP_SESSION_SECRET without *_PREVIOUS -> prov-primary is decrypt_failed
  const envNewNoPrev = { ...envOld, NP_SESSION_SECRET: newSession };
  const adminCookie = 'np_session=' + signSession(bootstrap(envNewNoPrev), newSession);

  const viewRes = await aiGatewayHandler(
    new Request(`${origin}/api/ai/admin`, { headers: { cookie: adminCookie } }),
    store,
    ['admin'],
    envNewNoPrev
  );
  assert.equal(viewRes.status, 200);
  const view = await viewRes.json();
  assert.equal(view.keyHealth.brokenCount, 1);
  assert.equal(view.providers.find((p) => p.id === 'prov-primary').secretStatus, 'decrypt_failed');
  assert.equal(view.providers.find((p) => p.id === 'prov-backup').secretStatus, 'ok');

  // WeChat public view also reports decrypt_failed
  const wxView = wechatPublicView(await store.read(), origin, envNewNoPrev);
  assert.equal(wxView.mpSecretStatus, 'decrypt_failed');

  // test-provider returns structured HTTP 200 { ok: false, error: 'AI_SECRET_DECRYPT_FAILED' } (never 503 AI_GATEWAY_ERROR!)
  const testRes = await aiGatewayHandler(
    new Request(`${origin}/api/ai/admin`, {
      method: 'POST',
      headers: { cookie: adminCookie, origin, 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'test-provider', id: 'prov-primary' }),
    }),
    store,
    ['admin'],
    envNewNoPrev
  );
  assert.equal(testRes.status, 200);
  const testJson = await testRes.json();
  assert.equal(testJson.ok, false);
  assert.equal(testJson.error, 'AI_SECRET_DECRYPT_FAILED');

  // Runtime /api/ai/v1/chat/completions skips broken primary and automatically fails over to healthy backup!
  let calledUrl = '';
  let calledAuth = '';
  const chatRes = await aiGatewayHandler(
    new Request('http://core:3000/api/ai/v1/chat/completions', {
      method: 'POST',
      headers: { authorization: `Bearer ${rawAppToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ model: 'default', messages: [{ role: 'user', content: 'hi' }] }),
    }),
    store,
    ['v1', 'chat', 'completions'],
    envNewNoPrev,
    {
      fetchImpl: async (url, init) => {
        calledUrl = String(url);
        calledAuth = init.headers.Authorization;
        return Response.json({
          id: 'cmpl-1',
          choices: [{ message: { role: 'assistant', content: 'hello from backup' } }],
          usage: { prompt_tokens: 5, completion_tokens: 3 },
        });
      },
    }
  );
  assert.equal(chatRes.status, 200);
  assert.equal(calledUrl, 'https://backup.example.invalid/v1/chat/completions');
  assert.equal(calledAuth, 'Bearer sk-new-backup');

  // Scenario B: Admin adds NP_DATA_ENCRYPTION_KEY + NP_SESSION_SECRET_PREVIOUS -> all decryptable & one-click reencrypt-secrets migrates all blobs!
  const envMigrate = {
    ...envNewNoPrev,
    NP_DATA_ENCRYPTION_KEY: dataKey,
    NP_SESSION_SECRET_PREVIOUS: oldSession,
  };
  const preMigrateView = await (
    await aiGatewayHandler(
      new Request(`${origin}/api/ai/admin`, { headers: { cookie: adminCookie } }),
      store,
      ['admin'],
      envMigrate
    )
  ).json();
  assert.equal(preMigrateView.keyHealth.brokenCount, 0);
  assert.equal(preMigrateView.keyHealth.hasDedicatedKey, true);
  assert.equal(preMigrateView.keyHealth.reencryptCount, 3); // 2 AI providers + 1 WeChat secret

  const migRes = await aiGatewayHandler(
    new Request(`${origin}/api/ai/admin`, {
      method: 'POST',
      headers: { cookie: adminCookie, origin, 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'reencrypt-secrets' }),
    }),
    store,
    ['admin'],
    envMigrate
  );
  assert.equal(migRes.status, 200);
  const postMig = await migRes.json();
  assert.equal(postMig.keyHealth.brokenCount, 0);
  assert.equal(postMig.keyHealth.reencryptCount, 0);

  // Now remove NP_SESSION_SECRET_PREVIOUS AND rotate NP_SESSION_SECRET again — everything stays 100% healthy!
  const envFinal = {
    ...envNewNoPrev,
    NP_SESSION_SECRET: 'third-rotated-session-secret-'.repeat(2),
    NP_DATA_ENCRYPTION_KEY: dataKey,
  };
  const finalState = await store.read();
  assert.equal(decryptGatewaySecret(finalState.aiGateway.providers[0].apiKeyEnc, envFinal), 'sk-old-primary');
  assert.equal(decryptGatewaySecret(finalState.aiGateway.providers[1].apiKeyEnc, envFinal), 'sk-new-backup');
  assert.equal(wechatPublicView(finalState, origin, envFinal).mpSecretStatus, 'ok');
});
