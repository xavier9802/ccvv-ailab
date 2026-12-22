import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { localStore } from '../../apps/platform-web/lib/store.mjs';
import { bootstrap, initial, passwordHash, signSession } from '../../apps/platform-web/lib/catalog.mjs';
import { inspectAppZip } from '../../packages/contracts/app-zip.mjs';
import { PLATFORM_VERSION } from '../../packages/contracts/version.mjs';
import { installerHandler, incoming } from '../../apps/platform-web/lib/installer.mjs';
import {
  mcpKeysHandler,
  remoteMcpHandler,
  createRateLimiter,
  nextPatchVersion,
} from '../../apps/platform-web/lib/remote-mcp.mjs';

const ORIGIN = 'https://openinfinite.example.com';
const LEGACY_DEPLOY_TOKEN = 'ailab_dep_single_app_token_0123456789abcdef';
const sha256 = (v) => createHash('sha256').update(String(v)).digest('hex');

const fakeStatfs = async () => ({
  bavail: 20 * 1024 * 1024,
  blocks: 40 * 1024 * 1024,
  bsize: 4096,
});

async function seedPlatform(t) {
  const dir = await mkdtemp(join(tmpdir(), 'oi-v121-mcp-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const incomingDir = join(dir, 'incoming');
  const env = {
    NODE_ENV: 'test',
    NP_STORAGE: 'postgres',
    NP_INSTALLER_ENABLED: 'true',
    NP_MANAGED_ENABLED: 'false',
    NP_INSTALLER_INCOMING: incomingDir,
    NP_PUBLIC_ORIGIN: ORIGIN,
    NP_ADMIN_NAME: 'admin',
    NP_ADMIN_PASSWORD_HASH: passwordHash('AdminPassword1234!'),
    NP_SESSION_SECRET: 's'.repeat(48),
  };
  const store = localStore(join(dir, 'catalog.json'));

  const adminUser = bootstrap(env);
  const viewerUser = {
    id: 'user-viewer',
    name: 'alice',
    role: 'viewer',
    rev: 'viewer-rev',
    password: passwordHash('ViewerPass1234!'),
    createdAt: new Date().toISOString(),
  };

  const nowIso = new Date().toISOString();
  const futureIso = new Date(Date.now() + 7 * 86400_000).toISOString();

  await store.transact((s) => {
    Object.assign(s, initial());
    s.users.push(viewerUser);
    s.apps.push(
      {
        id: 'app.ailab.native-crm',
        name: 'Native CRM',
        description: 'Full-stack Next.js app',
        category: '办公效率',
        url: `${ORIGIN}/apps/native-crm/`,
        version: '2.0.0',
        visible: true,
        archived: false,
        accessMode: 'authenticated',
        managementMode: 'managed',
        releases: [],
        config: {},
        createdAt: nowIso,
        releaseArchive: 'archive-native-crm',
        installer: {
          appId: 'app.ailab.native-crm',
          slug: 'native-crm',
          version: '2.0.0',
          basePath: '/apps/native-crm',
          healthPath: '/apps/native-crm/api/health',
          kind: 'native',
          memory: 256,
          cpu: 0.5,
          manifestDigest: 'a'.repeat(64),
        },
        managed: {
          status: 'RUNNING',
          basePath: '/apps/native-crm',
          kind: 'native',
          memory: 256,
          cpu: 0.5,
        },
      },
      {
        id: 'app.ailab.flashcards',
        name: 'Flashcards',
        description: 'Zero-memory static AI cards',
        category: '知识管理',
        url: `${ORIGIN}/apps/flashcards/`,
        version: '1.0.0',
        visible: true,
        archived: false,
        accessMode: 'authenticated',
        managementMode: 'managed',
        releases: [],
        config: {},
        createdAt: nowIso,
        releaseArchive: 'archive-flashcards',
        installer: {
          appId: 'app.ailab.flashcards',
          slug: 'flashcards',
          version: '1.0.0',
          basePath: '/apps/flashcards',
          healthPath: '/apps/flashcards/ailab-health.json',
          kind: 'static',
          spa: true,
          ai: true,
          appData: true,
          memory: 0,
          cpu: 0,
          manifestDigest: 'b'.repeat(64),
        },
        managed: {
          status: 'RUNNING',
          basePath: '/apps/flashcards',
          kind: 'static',
          memory: 0,
          cpu: 0,
        },
      }
    );
    s.deployTokens = [
      {
        id: 'dt-flashcards',
        appId: 'app.ailab.flashcards',
        tokenHash: sha256(LEGACY_DEPLOY_TOKEN),
        createdAt: nowIso,
        expiresAt: futureIso,
        createdBy: 'admin',
      },
    ];
    return { value: true };
  });

  const adminCookie = `np_session=${signSession(adminUser, env.NP_SESSION_SECRET)}`;
  const viewerCookie = `np_session=${signSession(viewerUser, env.NP_SESSION_SECRET)}`;
  return { dir, incomingDir, env, store, adminCookie, viewerCookie };
}

function adminReq(method, cookie, body, extraHeaders = {}) {
  return new Request(`${ORIGIN}/api/mcp/keys`, {
    method,
    headers: {
      Cookie: cookie,
      Origin: ORIGIN,
      Referer: `${ORIGIN}/admin`,
      'X-OpenInfinite-Admin': '1',
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...extraHeaders,
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}

function mcpPost(token, rpcBody, extraHeaders = {}) {
  return new Request(`${ORIGIN}/api/mcp`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      ...extraHeaders,
    },
    body: JSON.stringify(rpcBody),
  });
}

test('V1.2.1 Admin /api/mcp/keys security: strict admin/referer/header guards, SHA-256 storage, revoke & global kill-switch', async (t) => {
  const { env, store, adminCookie, viewerCookie } = await seedPlatform(t);

  // 1. Rejects non-admin viewer
  const viewerRes = await mcpKeysHandler(adminReq('GET', viewerCookie), store, env);
  assert.equal(viewerRes.status, 403);

  // 2. Rejects missing X-OpenInfinite-Admin header
  const noHdr = await mcpKeysHandler(
    new Request(`${ORIGIN}/api/mcp/keys`, {
      method: 'GET',
      headers: { Cookie: adminCookie, Referer: `${ORIGIN}/admin` },
    }),
    store,
    env
  );
  assert.equal(noHdr.status, 403);
  assert.equal((await noHdr.json()).error, 'ADMIN_HEADER_REQUIRED');

  // 3. Rejects same-origin Referer coming from a static plugin (/apps/evil/) — prevents plugin XSS from creating keys
  const badRef = await mcpKeysHandler(
    adminReq('POST', adminCookie, { action: 'create', name: 'evil' }, { Referer: `${ORIGIN}/apps/evil/` }),
    store,
    env
  );
  assert.equal(badRef.status, 403);
  assert.equal((await badRef.json()).error, 'ADMIN_REFERER_REQUIRED');

  // 4. Rejects missing Origin on POST
  const badOrigin = await mcpKeysHandler(
    adminReq('POST', adminCookie, { action: 'create', name: 'evil' }, { Origin: 'https://attacker.example.com' }),
    store,
    env
  );
  assert.equal(badOrigin.status, 403);
  assert.equal((await badOrigin.json()).error, 'ORIGIN_REJECTED');

  // 5. Creates key cleanly, stores ONLY SHA-256 hash in catalog, never exposes plaintext on GET
  const createRes = await mcpKeysHandler(
    adminReq('POST', adminCookie, {
      action: 'create',
      name: 'MacBook Antigravity',
      ttlDays: 30,
      scopes: { staticDeploy: true, staticAi: true, staticBaas: true, logs: true, nativeUpgrade: false },
      defaultAccessMode: 'authenticated',
    }),
    store,
    env
  );
  assert.equal(createRes.status, 200);
  const created = await createRes.json();
  assert.ok(created.token.startsWith('oi_mcp_'));
  assert.equal(created.mcpEndpoint, `${ORIGIN}/api/mcp`);
  assert.equal(created.key.defaultAccessMode, 'authenticated');

  const rawCatalog = await store.read();
  assert.equal(rawCatalog.mcpKeys.length, 1);
  assert.equal(rawCatalog.mcpKeys[0].tokenHash, sha256(created.token));
  assert.equal(JSON.stringify(rawCatalog).includes(created.token), false, 'plaintext token must NEVER be stored');

  // 6. oi_mcp_* key can NEVER access /api/mcp/keys (even if sent with admin headers)
  const mcpOnAdmin = await mcpKeysHandler(
    adminReq('GET', adminCookie, undefined, { Authorization: `Bearer ${created.token}` }),
    store,
    env
  );
  assert.equal(mcpOnAdmin.status, 403);
  assert.equal((await mcpOnAdmin.json()).error, 'MCP_TOKEN_FORBIDDEN_ON_ADMIN');

  // 7. Global kill-switch immediately blocks /api/mcp with 503 MCP_GLOBALLY_DISABLED
  const disableRes = await mcpKeysHandler(
    adminReq('POST', adminCookie, { action: 'toggle-global', disabled: true }),
    store,
    env
  );
  assert.equal(disableRes.status, 200);
  assert.equal((await disableRes.json()).enabled, false);

  const blockedMcp = await remoteMcpHandler(
    mcpPost(created.token, { jsonrpc: '2.0', id: 1, method: 'ping' }),
    store,
    env,
    { statfsImpl: fakeStatfs, rateLimiter: createRateLimiter() }
  );
  assert.equal(blockedMcp.status, 503);
  assert.equal((await blockedMcp.json()).error, 'MCP_GLOBALLY_DISABLED');

  // Re-enable -> ping succeeds
  await mcpKeysHandler(adminReq('POST', adminCookie, { action: 'toggle-global', disabled: false }), store, env);
  const okMcp = await remoteMcpHandler(
    mcpPost(created.token, { jsonrpc: '2.0', id: 1, method: 'ping' }),
    store,
    env,
    { statfsImpl: fakeStatfs, rateLimiter: createRateLimiter() }
  );
  assert.equal(okMcp.status, 200);

  // 8. Instant revoke invalidates token immediately
  const revRes = await mcpKeysHandler(
    adminReq('POST', adminCookie, { action: 'revoke', id: created.key.id }),
    store,
    env
  );
  assert.equal(revRes.status, 200);
  const afterRevoke = await remoteMcpHandler(
    mcpPost(created.token, { jsonrpc: '2.0', id: 2, method: 'ping' }),
    store,
    env,
    { statfsImpl: fakeStatfs, rateLimiter: createRateLimiter() }
  );
  assert.equal(afterRevoke.status, 401);
});

test('V1.2.1 Remote MCP Streamable HTTP transport, Cookie rejection, batch RPC, status/logs & single-app token scoping', async (t) => {
  const { env, store, adminCookie } = await seedPlatform(t);
  const limiter = createRateLimiter();

  const created = await (
    await mcpKeysHandler(
      adminReq('POST', adminCookie, {
        action: 'create',
        name: 'Primary Agent',
        scopes: { staticDeploy: true, staticAi: true, staticBaas: true, logs: true, nativeUpgrade: false },
      }),
      store,
      env
    )
  ).json();
  const token = created.token;

  // 1. Rejects ANY Cookie header (CSRF defense)
  const cookieReject = await remoteMcpHandler(
    mcpPost(token, { jsonrpc: '2.0', id: 1, method: 'ping' }, { Cookie: adminCookie }),
    store,
    env,
    { statfsImpl: fakeStatfs, rateLimiter: limiter }
  );
  assert.equal(cookieReject.status, 403);
  assert.equal((await cookieReject.json()).error, 'MCP_NO_COOKIE');

  // 2. OPTIONS 204, GET 405, DELETE 204, Notification 202
  const optRes = await remoteMcpHandler(new Request(`${ORIGIN}/api/mcp`, { method: 'OPTIONS' }), store, env);
  assert.equal(optRes.status, 204);

  const getRes = await remoteMcpHandler(
    new Request(`${ORIGIN}/api/mcp`, { method: 'GET', headers: { Authorization: `Bearer ${token}` } }),
    store,
    env,
    { rateLimiter: limiter }
  );
  assert.equal(getRes.status, 405);

  const delRes = await remoteMcpHandler(
    new Request(`${ORIGIN}/api/mcp`, { method: 'DELETE', headers: { Authorization: `Bearer ${token}` } }),
    store,
    env,
    { rateLimiter: limiter }
  );
  assert.equal(delRes.status, 204);

  const notifRes = await remoteMcpHandler(
    mcpPost(token, { jsonrpc: '2.0', method: 'notifications/initialized' }),
    store,
    env,
    { statfsImpl: fakeStatfs, rateLimiter: limiter }
  );
  assert.equal(notifRes.status, 202);

  // 3. initialize handshake + built-in instructions + batch RPC
  const batchRes = await remoteMcpHandler(
    mcpPost(token, [
      { jsonrpc: '2.0', id: 10, method: 'initialize', params: { protocolVersion: '2025-03-26' } },
      { jsonrpc: '2.0', id: 11, method: 'tools/list' },
    ]),
    store,
    env,
    { statfsImpl: fakeStatfs, rateLimiter: limiter }
  );
  assert.equal(batchRes.status, 200);
  const batch = await batchRes.json();
  assert.equal(batch[0].result.protocolVersion, '2025-03-26');
  assert.equal(batch[0].result.serverInfo.name, 'openinfinite-remote-mcp');
  assert.equal(batch[0].result.serverInfo.version, PLATFORM_VERSION);
  assert.ok(batch[0].result.instructions.includes('openinfinite_deploy_static'));
  assert.deepEqual(
    batch[1].result.tools.map((x) => x.name),
    [
      'openinfinite_list_apps',
      'openinfinite_status',
      'openinfinite_sdk_guide',
      'openinfinite_logs',
      'openinfinite_deploy_static',
    ]
  );

  // 4. openinfinite_status probes internal Docker service first
  const probeFetch = async (url) => {
    if (url === 'http://installer-static:8080/apps/flashcards/ailab-health.json') {
      return Response.json({
        status: 'ok',
        appId: 'app.ailab.flashcards',
        version: '1.0.0',
        basePath: '/apps/flashcards',
      });
    }
    if (url === 'http://installer-static:8080/apps/flashcards/') {
      return new Response('<!doctype html>', { status: 200 });
    }
    throw new Error(`unexpected url: ${url}`);
  };
  const statusRes = await remoteMcpHandler(
    mcpPost(token, {
      jsonrpc: '2.0',
      id: 12,
      method: 'tools/call',
      params: { name: 'openinfinite_status', arguments: { slug: 'flashcards', probe: true } },
    }),
    store,
    env,
    { statfsImpl: fakeStatfs, fetchImpl: probeFetch, rateLimiter: limiter }
  );
  const statusPayload = JSON.parse((await statusRes.json()).result.content[0].text);
  assert.equal(statusPayload.ok, true);
  assert.equal(statusPayload.probe.ok, true);
  assert.equal(statusPayload.probe.health.via, 'internal');

  // 5. Legacy single-app `ailab_dep_*` on /api/mcp sees ONLY its single app and has NO deploy_static tool
  const legacyListTools = await (
    await remoteMcpHandler(
      mcpPost(LEGACY_DEPLOY_TOKEN, { jsonrpc: '2.0', id: 20, method: 'tools/list' }),
      store,
      env,
      { statfsImpl: fakeStatfs, rateLimiter: limiter }
    )
  ).json();
  assert.equal(
    legacyListTools.result.tools.some((x) => x.name === 'openinfinite_deploy_static'),
    false
  );

  const legacyApps = JSON.parse(
    (
      await (
        await remoteMcpHandler(
          mcpPost(LEGACY_DEPLOY_TOKEN, {
            jsonrpc: '2.0',
            id: 21,
            method: 'tools/call',
            params: { name: 'openinfinite_list_apps', arguments: {} },
          }),
          store,
          env,
          { statfsImpl: fakeStatfs, rateLimiter: limiter }
        )
      ).json()
    ).result.content[0].text
  );
  assert.deepEqual(
    legacyApps.apps.map((a) => a.id),
    ['app.ailab.flashcards']
  );

  const legacyCrossApp = JSON.parse(
    (
      await (
        await remoteMcpHandler(
          mcpPost(LEGACY_DEPLOY_TOKEN, {
            jsonrpc: '2.0',
            id: 22,
            method: 'tools/call',
            params: { name: 'openinfinite_status', arguments: { slug: 'native-crm' } },
          }),
          store,
          env,
          { statfsImpl: fakeStatfs, rateLimiter: limiter }
        )
      ).json()
    ).result.content[0].text
  );
  assert.equal(legacyCrossApp.ok, false);
  assert.equal(legacyCrossApp.error, 'MCP_APP_NOT_ALLOWED');
});

test('V1.2.1 openinfinite_deploy_static: Plugin ZIP 2.0 generation, patch auto-bump, anti-hijack, scope & path guards, rate limits', async (t) => {
  const { incomingDir, env, store, adminCookie } = await seedPlatform(t);
  const limiter = createRateLimiter();

  // Full static key (authenticated default)
  const fullKey = (
    await (
      await mcpKeysHandler(
        adminReq('POST', adminCookie, {
          action: 'create',
          name: 'Builder Key',
          scopes: { staticDeploy: true, staticAi: true, staticBaas: true, logs: true, nativeUpgrade: false },
          defaultAccessMode: 'authenticated',
        }),
        store,
        env
      )
    ).json()
  ).token;

  // Restricted static key (NO AI, NO BaaS, allowlist only `safe-notes`)
  const restrictedKey = (
    await (
      await mcpKeysHandler(
        adminReq('POST', adminCookie, {
          action: 'create',
          name: 'Restricted Key',
          scopes: { staticDeploy: true, staticAi: false, staticBaas: false, logs: false, nativeUpgrade: false },
          allowedApps: ['safe-notes'],
        }),
        store,
        env
      )
    ).json()
  ).token;

  // 1. Deploy a brand-new static AI + BaaS app via openinfinite_deploy_static (wait: false so we can inspect queued ZIP)
  const deployNew = await remoteMcpHandler(
    mcpPost(fullKey, {
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: {
        name: 'openinfinite_deploy_static',
        arguments: {
          slug: 'ai-memo',
          name: 'AI 灵感备忘',
          capabilities: { ai: true, appData: true, appFiles: true },
          files: {
            'index.html': '<!doctype html><html><body><script src="/sdk/openinfinite.js"></script><script src="./app.js"></script></body></html>',
            'app.js': 'console.log("ai-memo ready");',
            'icon.svg': '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"></svg>',
          },
          icon: './icon.svg',
          wait: false,
        },
      },
    }),
    store,
    env,
    { statfsImpl: fakeStatfs, rateLimiter: limiter, pollIntervalMs: 10 }
  );
  const newBody = JSON.parse((await deployNew.json()).result.content[0].text);
  assert.equal(newBody.ok, true);
  assert.equal(newBody.operation, 'install');
  assert.equal(newBody.version, '1.0.0');
  assert.equal(newBody.accessMode, 'authenticated');
  assert.equal(newBody.url, `${ORIGIN}/apps/ai-memo/`);

  // Inspect actual queued Plugin ZIP 2.0 artifact on disk!
  const zipPath = incoming(newBody.jobId, incomingDir);
  const zipInfo = await inspectAppZip(zipPath);
  assert.equal(zipInfo.formatVersion, 2);
  assert.equal(zipInfo.index.manifest.kind, 'static');
  assert.equal(zipInfo.index.manifest.slug, 'ai-memo');
  assert.equal(zipInfo.index.manifest.ai, true);
  assert.equal(zipInfo.index.manifest.appData, true);
  assert.equal(zipInfo.index.manifest.appFiles, true);

  const snapAfterInstall = await store.read();
  assert.equal(snapAfterInstall.installerJob.initialAccessMode, 'authenticated');
  assert.equal(snapAfterInstall.installerJob.operation, 'install');
  // Clear queued job to test upgrade next
  await store.transact((s) => {
    s.installerJob = null;
    return { value: true };
  });

  // 2. Upgrade existing static app (`flashcards` v1.0.0) WITHOUT specifying version -> auto-bumps to 1.0.1!
  const upgradeRes = await remoteMcpHandler(
    mcpPost(fullKey, {
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/call',
      params: {
        name: 'openinfinite_deploy_static',
        arguments: {
          slug: 'flashcards',
          files: {
            'index.html': '<!doctype html><html><body>Updated Flashcards</body></html>',
          },
          wait: false,
        },
      },
    }),
    store,
    env,
    { statfsImpl: fakeStatfs, rateLimiter: limiter, pollIntervalMs: 10 }
  );
  const upgradeBody = JSON.parse((await upgradeRes.json()).result.content[0].text);
  assert.equal(upgradeBody.ok, true);
  assert.equal(upgradeBody.operation, 'upgrade');
  assert.equal(upgradeBody.version, '1.0.1');
  assert.equal(nextPatchVersion('1.2.9'), '1.2.10');

  await store.transact((s) => {
    s.installerJob = null;
    return { value: true };
  });

  // 3. Anti-Hijack: CANNOT overwrite existing `native` container app (`native-crm`)!
  const hijackRes = await remoteMcpHandler(
    mcpPost(fullKey, {
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: {
        name: 'openinfinite_deploy_static',
        arguments: {
          slug: 'native-crm',
          files: { 'index.html': '<h1>hijack</h1>' },
          wait: false,
        },
      },
    }),
    store,
    env,
    { statfsImpl: fakeStatfs, rateLimiter: limiter }
  );
  const hijackBody = JSON.parse((await hijackRes.json()).result.content[0].text);
  assert.equal(hijackBody.ok, false);
  assert.equal(hijackBody.error, 'MCP_CANNOT_OVERWRITE_NATIVE_APP');

  // 4. Restricted key: rejects disallowed slug, rejects AI, rejects BaaS
  const badSlugRes = JSON.parse(
    (
      await (
        await remoteMcpHandler(
          mcpPost(restrictedKey, {
            jsonrpc: '2.0',
            id: 4,
            method: 'tools/call',
            params: {
              name: 'openinfinite_deploy_static',
              arguments: { slug: 'other-app', files: { 'index.html': 'ok' }, wait: false },
            },
          }),
          store,
          env,
          { statfsImpl: fakeStatfs, rateLimiter: limiter }
        )
      ).json()
    ).result.content[0].text
  );
  assert.equal(badSlugRes.error, 'MCP_APP_NOT_ALLOWED');

  const noAiRes = JSON.parse(
    (
      await (
        await remoteMcpHandler(
          mcpPost(restrictedKey, {
            jsonrpc: '2.0',
            id: 5,
            method: 'tools/call',
            params: {
              name: 'openinfinite_deploy_static',
              arguments: {
                slug: 'safe-notes',
                capabilities: { ai: true },
                files: { 'index.html': 'ok' },
                wait: false,
              },
            },
          }),
          store,
          env,
          { statfsImpl: fakeStatfs, rateLimiter: limiter }
        )
      ).json()
    ).result.content[0].text
  );
  assert.equal(noAiRes.error, 'MCP_SCOPE_INSUFFICIENT');

  // 5. Rejects path traversal, .env, ailab-health.json, missing index.html
  const maliciousFileCases = [
    [{ '../escape.txt': 'x', 'index.html': 'ok' }, 'MCP_STATIC_FILE_PATH_INVALID'],
    [{ '.env': 'SECRET=1', 'index.html': 'ok' }, 'MCP_STATIC_FILE_PATH_INVALID'],
    [{ 'ailab-health.json': '{}', 'index.html': 'ok' }, 'MCP_RESERVED_HEALTH_FILE'],
    [{ 'app.js': 'console.log(1)' }, 'MCP_STATIC_INDEX_REQUIRED'],
  ];
  for (const [files, expectedErr] of maliciousFileCases) {
    const r = JSON.parse(
      (
        await (
          await remoteMcpHandler(
            mcpPost(fullKey, {
              jsonrpc: '2.0',
              id: 6,
              method: 'tools/call',
              params: { name: 'openinfinite_deploy_static', arguments: { slug: 'test-sec', files, wait: false } },
            }),
            store,
            env,
            { statfsImpl: fakeStatfs, rateLimiter: createRateLimiter() }
          )
        ).json()
      ).result.content[0].text
    );
    assert.equal(r.ok, false);
    assert.equal(r.error, expectedErr);
  }

  // 6. Deploy rate limiting blocks rapid flood (>10 deploys in 10 min)
  const tightLimiter = createRateLimiter();
  let gotRateLimited = false;
  for (let i = 0; i < 12; i++) {
    const r = JSON.parse(
      (
        await (
          await remoteMcpHandler(
            mcpPost(fullKey, {
              jsonrpc: '2.0',
              id: 100 + i,
              method: 'tools/call',
              params: {
                name: 'openinfinite_deploy_static',
                arguments: { slug: 'native-crm', files: { 'index.html': 'x' }, wait: false },
              },
            }),
            store,
            env,
            { statfsImpl: fakeStatfs, rateLimiter: tightLimiter }
          )
        ).json()
      ).result.content[0].text
    );
    if (r.error === 'MCP_DEPLOY_RATE_LIMITED') {
      gotRateLimited = true;
      break;
    }
  }
  assert.equal(gotRateLimited, true, 'must trigger MCP_DEPLOY_RATE_LIMITED after 10 deploy attempts');
});

test('V1.2.1 Platform MCP key nativeUpgrade opt-in boundary on /api/installer', async (t) => {
  const { env, store, adminCookie } = await seedPlatform(t);

  // Default key has nativeUpgrade: false -> rejected on /api/installer
  const defaultKey = (
    await (
      await mcpKeysHandler(
        adminReq('POST', adminCookie, {
          action: 'create',
          name: 'Static Only',
          scopes: { staticDeploy: true, nativeUpgrade: false },
        }),
        store,
        env
      )
    ).json()
  ).token;

  const denied = await installerHandler(
    new Request(`${ORIGIN}/api/installer?appId=app.ailab.native-crm`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${defaultKey}` },
    }),
    store,
    env,
    { statfsImpl: fakeStatfs }
  );
  assert.equal(denied.status, 403);
  assert.equal((await denied.json()).error, 'MCP_NATIVE_UPGRADE_DISABLED');

  // Opt-in nativeUpgrade key scoped to `native-crm` -> allowed to read/upgrade native-crm, rejected on install or flashcards
  const nativeKey = (
    await (
      await mcpKeysHandler(
        adminReq('POST', adminCookie, {
          action: 'create',
          name: 'Native CI Key',
          scopes: { staticDeploy: false, logs: true, nativeUpgrade: true },
          allowedApps: ['native-crm'],
        }),
        store,
        env
      )
    ).json()
  ).token;

  const allowedGet = await installerHandler(
    new Request(`${ORIGIN}/api/installer?appId=app.ailab.native-crm`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${nativeKey}` },
    }),
    store,
    env,
    { statfsImpl: fakeStatfs }
  );
  assert.equal(allowedGet.status, 200);
  assert.equal((await allowedGet.json()).app.id, 'app.ailab.native-crm');

  const disallowedApp = await installerHandler(
    new Request(`${ORIGIN}/api/installer?appId=app.ailab.flashcards`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${nativeKey}` },
    }),
    store,
    env,
    { statfsImpl: fakeStatfs }
  );
  assert.equal(disallowedApp.status, 403);
  assert.equal((await disallowedApp.json()).error, 'DEPLOY_TOKEN_SCOPE_MISMATCH');

  const blockedInstall = await installerHandler(
    new Request(`${ORIGIN}/api/installer`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${nativeKey}`,
        'x-installer-action': 'begin',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ operation: 'install', appId: 'app.ailab.native-crm', size: 128 }),
    }),
    store,
    env,
    { statfsImpl: fakeStatfs }
  );
  assert.equal(blockedInstall.status, 403);
  assert.equal((await blockedInstall.json()).error, 'DEPLOY_TOKEN_SCOPE_MISMATCH');
});
