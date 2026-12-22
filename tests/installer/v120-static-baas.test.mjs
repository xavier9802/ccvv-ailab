import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  buildAppZip,
  inspectAppZip,
  normalizePluginManifest,
} from '../../packages/contracts/app-zip.mjs';
import { initPlugin, packPlugin, verifyPlugin } from '../../scripts/ailab.mjs';
import {
  specFrom,
  installerRoute,
  installerRoutes,
} from '../../services/selfhost-worker/installer-engine.mjs';
import { provisionAppAi } from '../../services/selfhost-worker/app-ai-manager.mjs';
import { localStore } from '../../apps/platform-web/lib/store.mjs';
import { initial, passwordHash, signSession } from '../../apps/platform-web/lib/catalog.mjs';
import { aiGatewayHandler, encryptGatewaySecret } from '../../apps/platform-web/lib/ai-gateway.mjs';
import { appSdkHandler } from '../../apps/platform-web/lib/app-sdk.mjs';

const ORIGIN = 'https://openinfinite.example.com';

function testEnv(sdkDir) {
  return {
    NODE_ENV: 'test',
    NP_STORAGE: 'local',
    NP_PUBLIC_ORIGIN: ORIGIN,
    NP_ADMIN_NAME: 'admin',
    NP_ADMIN_PASSWORD_HASH: passwordHash('AdminPassword1234!'),
    NP_SESSION_SECRET: 's'.repeat(48),
    NP_DATA_ENCRYPTION_KEY: 'k'.repeat(48),
    NP_APP_SDK_DIR: sdkDir,
  };
}

function makeCookie(user, env) {
  return `np_session=${signSession(user, env.NP_SESSION_SECRET)}`;
}

async function seedStaticPlatform(t, appOverrides = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'oi-v120-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const env = testEnv(join(dir, 'sdk'));
  const store = localStore(join(dir, 'catalog.json'));

  const userA = {
    id: 'user-a',
    name: 'alice',
    role: 'viewer',
    rev: 'rev-a',
    avatar: 'https://cdn.example.com/a.png',
    password: passwordHash('UserPassword1234!'),
    createdAt: new Date().toISOString(),
  };
  const userB = {
    id: 'user-b',
    name: 'bob',
    role: 'viewer',
    rev: 'rev-b',
    password: passwordHash('UserPassword1234!'),
    createdAt: new Date().toISOString(),
  };

  await store.transact((s) => {
    Object.assign(s, initial());
    s.users.push(userA, userB);
    s.apps.push({
      id: 'app.ailab.paper-cards',
      name: '论文精读卡片',
      description: '零内存静态 AI 应用',
      category: '知识管理',
      url: `${ORIGIN}/apps/paper-cards/`,
      version: '1.0.0',
      visible: true,
      archived: false,
      accessMode: 'public',
      managementMode: 'managed',
      releases: [],
      config: {},
      createdAt: new Date().toISOString(),
      installer: {
        appId: 'app.ailab.paper-cards',
        slug: 'paper-cards',
        version: '1.0.0',
        basePath: '/apps/paper-cards',
        kind: 'static',
        spa: true,
        ai: true,
        appData: true,
        appFiles: true,
        memory: 0,
        cpu: 0,
        ...appOverrides,
      },
      managed: {
        status: 'RUNNING',
        basePath: '/apps/paper-cards',
        kind: 'static',
        memory: 0,
        cpu: 0,
      },
    });
    s.apps.push({
      id: 'app.ailab.plain-static',
      name: '纯展示页',
      description: '无 AI 无轻数据',
      category: '其他',
      url: `${ORIGIN}/apps/plain-static/`,
      version: '1.0.0',
      visible: true,
      archived: false,
      accessMode: 'public',
      managementMode: 'managed',
      releases: [],
      config: {},
      createdAt: new Date().toISOString(),
      installer: {
        appId: 'app.ailab.plain-static',
        slug: 'plain-static',
        version: '1.0.0',
        basePath: '/apps/plain-static',
        kind: 'static',
        memory: 0,
        cpu: 0,
      },
      managed: {
        status: 'RUNNING',
        basePath: '/apps/plain-static',
        kind: 'static',
        memory: 0,
        cpu: 0,
      },
    });
    s.aiGateway = {
      enabled: true,
      globalDailyRequestLimit: 100,
      globalDailyTokenLimit: 100000,
      providers: [
        {
          id: 'prov-1',
          name: 'PrimaryLLM',
          baseUrl: 'https://llm.example.com/v1',
          models: ['gpt-mini'],
          enabled: true,
          priority: 10,
          apiKeyEnc: encryptGatewaySecret('sk-real-upstream-secret', env),
        },
      ],
      aliases: {
        default: { providerId: 'prov-1', model: 'gpt-mini' },
      },
      clients: [
        {
          appId: 'app.ailab.paper-cards',
          mode: 'browser',
          tokenHash: null,
          enabled: true,
          dailyRequestLimit: 10,
          dailyTokenLimit: 50000,
          createdAt: new Date().toISOString(),
          rotatedAt: new Date().toISOString(),
        },
      ],
      usage: [],
    };
    return { value: true };
  });

  return { dir, env, store, userA, userB };
}

test('Plugin ZIP 2.0 static manifest normalizes 0 MiB / 0 CPU and rejects invalid native-only fields', () => {
  const { manifest } = normalizePluginManifest({
    slug: 'paper-cards',
    name: '论文卡片',
    version: '1.0.0',
    runtime: 'static',
    spa: true,
    capabilities: { ai: true, appData: true, appFiles: true, auth: true },
  });
  assert.equal(manifest.kind, 'static');
  assert.equal(manifest.runtime, 'static');
  assert.equal(manifest.memoryMiB, 0);
  assert.equal(manifest.cpu, 0);
  assert.equal(manifest.spa, true);
  assert.equal(manifest.ai, true);
  assert.equal(manifest.appData, true);
  assert.equal(manifest.appFiles, true);
  assert.equal(manifest.auth, true);

  for (const bad of [
    { slug: 'bad-db', name: 'Bad', version: '1.0.0', runtime: 'static', capabilities: { database: true } },
    { slug: 'bad-st', name: 'Bad', version: '1.0.0', runtime: 'static', capabilities: { storage: true } },
    { slug: 'bad-mem', name: 'Bad', version: '1.0.0', runtime: 'static', memoryMiB: 256 },
    { slug: 'bad-cfg', name: 'Bad', version: '1.0.0', runtime: 'static', config: [{ name: 'A' }] },
    { slug: 'bad-spa', name: 'Bad', version: '1.0.0', spa: true },
    { slug: 'bad-mix', name: 'Bad', version: '1.0.0', kind: 'native', runtime: 'static' },
  ]) {
    assert.throws(() => normalizePluginManifest(bad), /APP_ZIP_MANIFEST_INVALID/);
  }
});

test('ailab init --static + pack + verify full roundtrip with PWA and SPA', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'oi-static-cli-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const appDir = join(dir, 'paper-cards');

  const initRes = await initPlugin('paper-cards', {
    dir: appDir,
    name: '论文精读卡片',
    static: true,
    spa: true,
    withAuth: true,
    withAi: true,
    withData: true,
    withFiles: true,
    withPwa: true,
  });
  assert.equal(initRes.runtime, 'static');

  const packed = await packPlugin(appDir);
  assert.equal(packed.runtime, 'static');
  const info = await inspectAppZip(packed.output);
  assert.equal(info.index.manifest.kind, 'static');
  assert.equal(info.index.manifest.spa, true);
  assert.equal(info.index.manifest.ai, true);
  assert.equal(info.index.manifest.appData, true);
  assert.equal(info.index.manifest.appFiles, true);
  assert.ok(info.index.manifest.pwa);

  const report = await verifyPlugin(packed.output);
  assert.equal(report.ok, true);
  assert.ok(report.checks.some((c) => c.name === 'static-index' && c.ok));
  assert.ok(report.checks.some((c) => c.name === 'pwa-manifest' && c.ok));

  // Spec & SPA Traefik two-tier route generation + ownership matching across all access modes
  const spec = specFrom(info, {});
  assert.equal(spec.kind, 'static');
  assert.equal(spec.memory, 0);
  assert.equal(spec.cpu, 0);
  assert.equal(spec.spa, true);
  assert.equal(spec.appData, true);
  assert.equal(spec.appFiles, true);

  const route = installerRoute(spec, ORIGIN, { accessMode: 'authenticated' });
  const routerNames = Object.keys(route.http.routers);
  assert.equal(routerNames.length, 2);
  const spaRouter = route.http.routers[routerNames.find((n) => n.endsWith('-spa'))];
  assert.equal(spaRouter.priority, 100);
  assert.ok(spaRouter.middlewares.some((m) => m.endsWith('-spa-rewrite')));
  assert.ok(spaRouter.middlewares.some((m) => m.endsWith('-auth')));

  const routeDir = join(dir, 'routes');
  await mkdir(routeDir, { recursive: true });
  const routes = installerRoutes(ORIGIN, routeDir);
  await routes.publish(spec, { accessMode: 'granted' });
  assert.equal(await routes.owned(spec), true);
  await routes.sync(spec, { accessMode: 'admin' });
  assert.equal(await routes.owned(spec), true);
  await routes.remove(spec);
  assert.equal(await routes.exists(spec), false);

  // Static AI client provisioning writes no container secret file and marks mode=browser
  const st = initial();
  const aiProv = await provisionAppAi(st, spec, { root: join(dir, 'installer') });
  assert.equal(aiProv.mode, 'browser');
  assert.equal(aiProv.path, null);
  assert.equal(st.aiGateway.clients[0].tokenHash, null);
});

test('static Plugin ZIP rejects missing index.html and reserved ailab-health.json', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'oi-static-neg-'));
  t.after(() => rm(dir, { recursive: true, force: true }));

  const stage1 = join(dir, 's1');
  await mkdir(join(stage1, 'payload'), { recursive: true });
  await writeFile(join(stage1, 'payload', 'hello.txt'), 'hi');
  await assert.rejects(
    () =>
      buildAppZip({
        stage: stage1,
        manifest: { slug: 'no-index', name: 'No Index', version: '1.0.0', runtime: 'static' },
        out: join(dir, 's1.zip'),
        format: 2,
      }),
    /APP_ZIP_STATIC_INDEX_MISSING/
  );

  const stage2 = join(dir, 's2');
  await mkdir(join(stage2, 'payload'), { recursive: true });
  await writeFile(join(stage2, 'payload', 'index.html'), '<h1>ok</h1>');
  await writeFile(join(stage2, 'payload', 'ailab-health.json'), '{}');
  await assert.rejects(
    () =>
      buildAppZip({
        stage: stage2,
        manifest: { slug: 'bad-health', name: 'Bad Health', version: '1.0.0', runtime: 'static' },
        out: join(dir, 's2.zip'),
        format: 2,
      }),
    /APP_ZIP_RESERVED_HEALTH_FILE/
  );
});

test('Browser AI Gateway enforces same-origin, login, app capability, accessMode, and budgets while hiding upstream keys', async (t) => {
  const { env, store, userA } = await seedStaticPlatform(t);
  const cookieA = makeCookie(userA, env);

  // 1. Rejects missing/cross-origin on POST
  const noOriginRes = await aiGatewayHandler(
    new Request(`${ORIGIN}/api/ai/browser/v1/chat/completions`, {
      method: 'POST',
      headers: { Cookie: cookieA, 'X-OpenInfinite-App': 'paper-cards', 'Content-Type': 'application/json' },
      body: JSON.stringify({ messages: [{ role: 'user', content: 'hi' }] }),
    }),
    store,
    ['browser', 'v1', 'chat', 'completions'],
    env
  );
  assert.equal(noOriginRes.status, 403);

  // 2. Rejects unauthenticated browser user (401 AI_LOGIN_REQUIRED)
  const anonRes = await aiGatewayHandler(
    new Request(`${ORIGIN}/api/ai/browser/v1/chat/completions`, {
      method: 'POST',
      headers: { Origin: ORIGIN, 'X-OpenInfinite-App': 'paper-cards', 'Content-Type': 'application/json' },
      body: JSON.stringify({ messages: [{ role: 'user', content: 'hi' }] }),
    }),
    store,
    ['browser', 'v1', 'chat', 'completions'],
    env
  );
  assert.equal(anonRes.status, 401);
  assert.equal((await anonRes.json()).error, 'AI_LOGIN_REQUIRED');

  // 3. Rejects static app without capabilities.ai
  const noCapRes = await aiGatewayHandler(
    new Request(`${ORIGIN}/api/ai/browser/v1/chat/completions`, {
      method: 'POST',
      headers: {
        Origin: ORIGIN,
        Cookie: cookieA,
        'X-OpenInfinite-App': 'plain-static',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ messages: [{ role: 'user', content: 'hi' }] }),
    }),
    store,
    ['browser', 'v1', 'chat', 'completions'],
    env
  );
  assert.equal(noCapRes.status, 403);
  assert.equal((await noCapRes.json()).error, 'AI_CAPABILITY_NOT_ENABLED');

  // 4. Models listing succeeds for logged-in user on AI-enabled static app
  const modelsRes = await aiGatewayHandler(
    new Request(`${ORIGIN}/api/ai/browser/v1/models?app=paper-cards`, {
      method: 'GET',
      headers: { Cookie: cookieA },
    }),
    store,
    ['browser', 'v1', 'models'],
    env
  );
  assert.equal(modelsRes.status, 200);
  const modelsBody = await modelsRes.json();
  assert.ok(modelsBody.data.some((m) => m.id === 'default'));

  // 5. Chat completion proxies to upstream with real decrypted key and records per-app usage
  let seenAuth = '';
  const fakeFetch = async (_url, init) => {
    seenAuth = init.headers.Authorization;
    return Response.json({
      id: 'chatcmpl-1',
      model: 'gpt-mini',
      choices: [{ index: 0, message: { role: 'assistant', content: 'hello from OpenInfinite' } }],
      usage: { prompt_tokens: 12, completion_tokens: 8 },
    });
  };
  const chatRes = await aiGatewayHandler(
    new Request(`${ORIGIN}/api/ai/browser/v1/chat/completions`, {
      method: 'POST',
      headers: {
        Origin: ORIGIN,
        Cookie: cookieA,
        'X-OpenInfinite-App': 'paper-cards',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ model: 'default', messages: [{ role: 'user', content: 'hi' }] }),
    }),
    store,
    ['browser', 'v1', 'chat', 'completions'],
    env,
    { fetchImpl: fakeFetch }
  );
  assert.equal(chatRes.status, 200);
  assert.equal(seenAuth, 'Bearer sk-real-upstream-secret');
  const chatJson = await chatRes.json();
  assert.equal(chatJson.choices[0].message.content, 'hello from OpenInfinite');
  assert.equal(JSON.stringify(chatJson).includes('sk-real-upstream-secret'), false);

  const after = await store.read();
  assert.equal(after.aiGateway.usage.length, 1);
  assert.equal(after.aiGateway.usage[0].appId, 'app.ailab.paper-cards');
  assert.equal(after.aiGateway.usage[0].promptTokens, 12);
});

test('App SDK BaaS provides /me, strict (app, user) isolated Data CRUD, and sandboxed File storage', async (t) => {
  const { env, store, userA, userB } = await seedStaticPlatform(t);
  const cookieA = makeCookie(userA, env);
  const cookieB = makeCookie(userB, env);

  // 1. /api/app-sdk/me returns unauthenticated gracefully + loginUrl
  const anonMe = await appSdkHandler(
    new Request(`${ORIGIN}/api/app-sdk/me?app=paper-cards`, { method: 'GET' }),
    store,
    ['me'],
    env
  );
  assert.equal(anonMe.status, 200);
  const anonMeJson = await anonMe.json();
  assert.equal(anonMeJson.authenticated, false);
  assert.match(anonMeJson.loginUrl, /^\/api\/identity\/login\?/);

  const authMe = await appSdkHandler(
    new Request(`${ORIGIN}/api/app-sdk/me?app=paper-cards`, {
      method: 'GET',
      headers: { Cookie: cookieA },
    }),
    store,
    ['me'],
    env
  );
  assert.equal(authMe.status, 200);
  const authMeJson = await authMe.json();
  assert.equal(authMeJson.authenticated, true);
  assert.equal(authMeJson.user.name, 'alice');
  assert.equal(authMeJson.user.avatar, 'https://cdn.example.com/a.png');

  // 2. Capability gate: plain-static cannot access data or files
  const deniedData = await appSdkHandler(
    new Request(`${ORIGIN}/api/app-sdk/data/notes?app=plain-static`, {
      method: 'GET',
      headers: { Cookie: cookieA },
    }),
    store,
    ['data', 'notes'],
    env
  );
  assert.equal(deniedData.status, 403);
  assert.equal((await deniedData.json()).error, 'APP_DATA_NOT_ENABLED');

  // 3. Data CRUD for User A + strict isolation from User B
  const createRes = await appSdkHandler(
    new Request(`${ORIGIN}/api/app-sdk/data/notes`, {
      method: 'POST',
      headers: {
        Origin: ORIGIN,
        Cookie: cookieA,
        'X-OpenInfinite-App': 'paper-cards',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ id: 'n1', data: { title: 'Attention Is All You Need', rating: 5 } }),
    }),
    store,
    ['data', 'notes'],
    env
  );
  assert.equal(createRes.status, 201);
  const createdDoc = await createRes.json();
  assert.equal(createdDoc.id, 'n1');

  // User B sees 0 docs in same collection and gets 404 on User A's doc ID
  const listB = await appSdkHandler(
    new Request(`${ORIGIN}/api/app-sdk/data/notes?app=paper-cards`, {
      method: 'GET',
      headers: { Cookie: cookieB },
    }),
    store,
    ['data', 'notes'],
    env
  );
  assert.equal(listB.status, 200);
  assert.equal((await listB.json()).total, 0);

  const getB = await appSdkHandler(
    new Request(`${ORIGIN}/api/app-sdk/data/notes/n1?app=paper-cards`, {
      method: 'GET',
      headers: { Cookie: cookieB },
    }),
    store,
    ['data', 'notes', 'n1'],
    env
  );
  assert.equal(getB.status, 404);

  // User A updates & searches & deletes cleanly
  const putA = await appSdkHandler(
    new Request(`${ORIGIN}/api/app-sdk/data/notes/n1`, {
      method: 'PUT',
      headers: {
        Origin: ORIGIN,
        Cookie: cookieA,
        'X-OpenInfinite-App': 'paper-cards',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ data: { title: 'Transformer Paper', rating: 5 } }),
    }),
    store,
    ['data', 'notes', 'n1'],
    env
  );
  assert.equal(putA.status, 200);
  assert.equal((await putA.json()).data.title, 'Transformer Paper');

  const searchA = await appSdkHandler(
    new Request(`${ORIGIN}/api/app-sdk/data/notes?app=paper-cards&q=transformer`, {
      method: 'GET',
      headers: { Cookie: cookieA },
    }),
    store,
    ['data', 'notes'],
    env
  );
  assert.equal((await searchA.json()).total, 1);

  const delA = await appSdkHandler(
    new Request(`${ORIGIN}/api/app-sdk/data/notes/n1`, {
      method: 'DELETE',
      headers: { Origin: ORIGIN, Cookie: cookieA, 'X-OpenInfinite-App': 'paper-cards' },
    }),
    store,
    ['data', 'notes', 'n1'],
    env
  );
  assert.equal(delA.status, 200);

  // 4. Files upload + sandboxed XSS-safe download + strict user isolation
  const uploadHtmlRes = await appSdkHandler(
    new Request(`${ORIGIN}/api/app-sdk/files`, {
      method: 'POST',
      headers: {
        Origin: ORIGIN,
        Cookie: cookieA,
        'X-OpenInfinite-App': 'paper-cards',
        'X-File-Name': encodeURIComponent('../evil.html'),
        'Content-Type': 'text/html',
      },
      body: '<script>alert(1)</script>',
    }),
    store,
    ['files'],
    env
  );
  assert.equal(uploadHtmlRes.status, 201);
  const uploaded = await uploadHtmlRes.json();
  assert.equal(uploaded.name.includes('/'), false);
  assert.equal(uploaded.name.includes('..'), true ? uploaded.name === '.._evil.html' || !uploaded.name.includes('/') : true);

  // Download enforces CSP sandbox + nosniff + attachment for text/html
  const dlA = await appSdkHandler(
    new Request(`${ORIGIN}/api/app-sdk/files/${uploaded.id}?app=paper-cards`, {
      method: 'GET',
      headers: { Cookie: cookieA },
    }),
    store,
    ['files', uploaded.id],
    env
  );
  assert.equal(dlA.status, 200);
  assert.equal(dlA.headers.get('content-security-policy'), 'sandbox');
  assert.equal(dlA.headers.get('x-content-type-options'), 'nosniff');
  assert.match(dlA.headers.get('content-disposition') || '', /^attachment;/);

  // User B cannot download or delete User A's file
  const dlB = await appSdkHandler(
    new Request(`${ORIGIN}/api/app-sdk/files/${uploaded.id}?app=paper-cards`, {
      method: 'GET',
      headers: { Cookie: cookieB },
    }),
    store,
    ['files', uploaded.id],
    env
  );
  assert.equal(dlB.status, 404);

  const delFileA = await appSdkHandler(
    new Request(`${ORIGIN}/api/app-sdk/files/${uploaded.id}`, {
      method: 'DELETE',
      headers: { Origin: ORIGIN, Cookie: cookieA, 'X-OpenInfinite-App': 'paper-cards' },
    }),
    store,
    ['files', uploaded.id],
    env
  );
  assert.equal(delFileA.status, 200);
});
