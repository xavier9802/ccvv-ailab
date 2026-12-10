import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import { buildAppZip, normalizePluginManifest } from '../../packages/contracts/app-zip.mjs';
import { provisionAppAi, aiCredentialPath, AI_TARGET } from '../../services/selfhost-worker/app-ai-manager.mjs';
import { nativeArgs } from '../../services/selfhost-worker/installer-engine.mjs';
import { aiGatewayHandler } from '../../apps/platform-web/lib/ai-gateway.mjs';
import { wechatHandler } from '../../apps/platform-web/lib/wechat-auth.mjs';
import { identityHandler } from '../../apps/platform-web/lib/identity.mjs';
import { installerHandler } from '../../apps/platform-web/lib/installer.mjs';
import { handler as platformHandler } from '../../apps/platform-web/lib/http.mjs';
import { passwordHash } from '../../apps/platform-web/lib/catalog.mjs';
import { localStore } from '../../apps/platform-web/lib/store.mjs';
import { initPlugin, verifyPlugin, deployPlugin } from '../../scripts/ailab.mjs';

function makeEnv(dir) {
  return {
    NODE_ENV: 'test',
    NP_STORAGE: 'postgres',
    NP_INSTALLER_ENABLED: 'true',
    NP_INSTALLER_INCOMING: join(dir, 'incoming'),
    NP_PUBLIC_ORIGIN: 'https://ailab.example.com',
    NP_SESSION_SECRET: 'x'.repeat(48),
    NP_ADMIN_PASSWORD_HASH: passwordHash('StrongPass123!'),
  };
}

async function loginAdmin(store, env) {
  const res = await platformHandler(
    new Request(`${env.NP_PUBLIC_ORIGIN}/api/platform`, {
      method: 'POST',
      headers: { origin: env.NP_PUBLIC_ORIGIN, 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'login', input: { name: 'admin', password: 'StrongPass123!' } }),
    }),
    store,
    env
  );
  assert.equal(res.status, 200);
  return res.headers.get('set-cookie').split(';')[0];
}

test('v1.0.0 Phase 2: Unified AI Gateway (capabilities.ai) encrypts keys, proxies OpenAI chat/stream, falls back, and enforces budgets', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'ailab-ai-v1-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const env = makeEnv(dir);
  const store = localStore(join(dir, 'catalog.json'));

  const norm = normalizePluginManifest({
    slug: 'med-ai',
    name: 'Med AI',
    version: '1.0.0',
    platform: '1.0.x',
    capabilities: { ai: true },
  });
  assert.equal(norm.manifest.ai, true);

  const spec = {
    appId: norm.manifest.id,
    slug: norm.manifest.slug,
    version: norm.manifest.version,
    basePath: norm.manifest.basePath,
    kind: 'native',
    image: 'ghcr.io/example/runtime@sha256:' + 'a'.repeat(64),
    memory: 256,
    cpu: 0.25,
    manifestDigest: 'b'.repeat(64),
    entrypoint: 'server.js',
    ai: true,
  };
  const args = nativeArgs(spec, 'inst1', '/opt/ailab/runtime/installer');
  assert.ok(args.includes(`AILAB_AI_FILE=${AI_TARGET}`));
  assert.ok(args.some((a) => a.includes(`dst=${AI_TARGET},readonly`)));

  // Provision running app + AI credentials
  await store.transact(async (s) => {
    s.apps.push({
      id: spec.appId,
      name: 'Med AI',
      description: '',
      category: '其他',
      url: `${env.NP_PUBLIC_ORIGIN}${spec.basePath}/`,
      version: spec.version,
      visible: true,
      archived: false,
      managementMode: 'managed',
      releases: [],
      config: {},
      createdAt: new Date().toISOString(),
      installer: spec,
      managed: { ...spec, status: 'RUNNING' },
    });
    await provisionAppAi(s, spec, { root: dir, chownFn: null });
    return { value: true };
  });

  const credFile = JSON.parse(await readFile(aiCredentialPath(spec, dir), 'utf8'));
  assert.equal(credFile.baseUrl, 'http://core:3000/api/ai/v1');
  assert.ok(credFile.apiKey.startsWith('ailab_ai_'));

  const cookie = await loginAdmin(store, env);
  const adminPost = async (body, fetchImpl) => {
    const r = await aiGatewayHandler(
      new Request(`${env.NP_PUBLIC_ORIGIN}/api/ai/admin`, {
        method: 'POST',
        headers: { cookie, origin: env.NP_PUBLIC_ORIGIN, 'content-type': 'application/json' },
        body: JSON.stringify(body),
      }),
      store,
      ['admin'],
      env,
      fetchImpl ? { fetchImpl } : {}
    );
    return { status: r.status, json: await r.json() };
  };

  // Add primary & backup providers
  const p1 = await adminPost({
    action: 'save-provider',
    name: 'PrimaryLLM',
    baseUrl: 'https://primary.llm.invalid/v1',
    apiKey: 'sk-primary-secret-key-9999',
    models: ['deepseek-chat'],
    priority: 10,
  });
  assert.equal(p1.status, 200);
  const p1Id = p1.json.providers[0].id;
  assert.equal(p1.json.providers[0].hasApiKey, true);
  assert.equal(JSON.stringify(p1.json).includes('sk-primary-secret-key-9999'), false);

  const p2 = await adminPost({
    action: 'save-provider',
    name: 'BackupLLM',
    baseUrl: 'https://backup.llm.invalid/v1',
    apiKey: 'sk-backup-secret-key-8888',
    models: ['qwen-plus'],
    priority: 20,
  });
  const p2Id = p2.json.providers.find((x) => x.name === 'BackupLLM').id;

  // Enable gateway, configure alias default -> primary with backup fallback, daily limit = 2 requests
  const cfg = await adminPost({
    action: 'save-config',
    enabled: true,
    globalDailyRequestLimit: 2,
    aliases: {
      default: { providerId: p1Id, model: 'deepseek-chat', fallbackProviderId: p2Id, fallbackModel: 'qwen-plus' },
    },
  });
  assert.equal(cfg.status, 200);
  assert.equal(cfg.json.enabled, true);

  // Reject browser Origin
  const browserRes = await aiGatewayHandler(
    new Request('http://core:3000/api/ai/v1/models', {
      headers: { Authorization: `Bearer ${credFile.apiKey}`, Origin: env.NP_PUBLIC_ORIGIN },
    }),
    store,
    ['v1', 'models'],
    env
  );
  assert.equal(browserRes.status, 403);

  // List models
  const modelsRes = await aiGatewayHandler(
    new Request('http://core:3000/api/ai/v1/models', {
      headers: { Authorization: `Bearer ${credFile.apiKey}` },
    }),
    store,
    ['v1', 'models'],
    env
  );
  assert.equal(modelsRes.status, 200);
  const modelsBody = await modelsRes.json();
  assert.ok(modelsBody.data.some((m) => m.id === 'default'));

  // Chat completion: primary returns 503 -> automatic fallback to BackupLLM (qwen-plus)!
  const calls = [];
  const mockFetch = async (url, init) => {
    calls.push({ url, auth: init.headers.Authorization, body: JSON.parse(init.body) });
    if (url.startsWith('https://primary.llm.invalid')) {
      return new Response('overloaded', { status: 503 });
    }
    return Response.json({
      id: 'chatcmpl-1',
      choices: [{ message: { role: 'assistant', content: '来自备用模型回复' } }],
      usage: { prompt_tokens: 120, completion_tokens: 80 },
    });
  };

  const chatRes = await aiGatewayHandler(
    new Request('http://core:3000/api/ai/v1/chat/completions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${credFile.apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: 'default', messages: [{ role: 'user', content: 'hi' }] }),
    }),
    store,
    ['v1', 'chat', 'completions'],
    env,
    { fetchImpl: mockFetch }
  );
  assert.equal(chatRes.status, 200);
  assert.equal(chatRes.headers.get('x-ailab-ai-model'), 'qwen-plus');
  assert.equal(calls.length, 2);
  assert.equal(calls[0].auth, 'Bearer sk-primary-secret-key-9999');
  assert.equal(calls[1].auth, 'Bearer sk-backup-secret-key-8888');
  assert.equal(calls[1].body.model, 'qwen-plus');

  // Streaming SSE pass-through (request #2)
  const streamRes = await aiGatewayHandler(
    new Request('http://core:3000/api/ai/v1/chat/completions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${credFile.apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: 'default', stream: true, messages: [{ role: 'user', content: 'stream' }] }),
    }),
    store,
    ['v1', 'chat', 'completions'],
    env,
    {
      fetchImpl: async () =>
        new Response('data: {"choices":[{"delta":{"content":"ok"}}]}\n\ndata: [DONE]\n\n', {
          status: 200,
          headers: { 'Content-Type': 'text/event-stream' },
        }),
    }
  );
  assert.equal(streamRes.status, 200);
  assert.ok((await streamRes.text()).includes('[DONE]'));

  // Request #3 exceeds globalDailyRequestLimit (2) -> 429
  const budgetRes = await aiGatewayHandler(
    new Request('http://core:3000/api/ai/v1/chat/completions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${credFile.apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: 'default', messages: [{ role: 'user', content: 'over' }] }),
    }),
    store,
    ['v1', 'chat', 'completions'],
    env,
    { fetchImpl: mockFetch }
  );
  assert.equal(budgetRes.status, 429);
});

test('v1.0.0 Phase 2: Unified WeChat Login (MP + Open Platform + UnionID merge + MP_verify + autoGrant member)', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'ailab-wx-v1-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const env = makeEnv(dir);
  const store = localStore(join(dir, 'catalog.json'));

  const appId = 'app.ailab.medkb';
  await store.transact((s) => {
    s.apps.push({
      id: appId,
      name: '青岩医学知识库',
      description: '',
      category: '知识管理',
      url: `${env.NP_PUBLIC_ORIGIN}/apps/medkb/`,
      version: '1.0.0',
      visible: true,
      archived: false,
      managementMode: 'managed',
      releases: [],
      config: {},
      createdAt: new Date().toISOString(),
      managed: { status: 'RUNNING', basePath: '/apps/medkb' },
    });
    return { value: true };
  });

  const cookie = await loginAdmin(store, env);

  // Create OAuth2 client for app
  const cRes = await identityHandler(
    new Request(`${env.NP_PUBLIC_ORIGIN}/api/identity/admin`, {
      method: 'POST',
      headers: { cookie, origin: env.NP_PUBLIC_ORIGIN, 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'create', appId, trustedPath: true }),
    }),
    store,
    'admin',
    env
  );
  assert.equal(cRes.status, 200);
  const client = await cRes.json();

  // Save WeChat config + MP_verify file + autoGrantApps
  const wxSave = await identityHandler(
    new Request(`${env.NP_PUBLIC_ORIGIN}/api/identity/admin`, {
      method: 'POST',
      headers: { cookie, origin: env.NP_PUBLIC_ORIGIN, 'content-type': 'application/json' },
      body: JSON.stringify({
        action: 'wechat-save',
        enabled: true,
        mpAppId: 'wx1111222233334444',
        mpAppSecret: 'mp-secret-123456',
        openAppId: 'wx5555666677778888',
        openAppSecret: 'open-secret-654321',
        autoRegister: true,
        autoGrantApps: [appId],
        verifyFileName: 'MP_verify_AbCd1234.txt',
        verifyFileContent: 'verify-token-xyz',
      }),
    }),
    store,
    'admin',
    env
  );
  assert.equal(wxSave.status, 200);

  // Serve MP_verify file
  const vfRes = await wechatHandler(
    new Request(`${env.NP_PUBLIC_ORIGIN}/api/identity/wechat/verify-file?name=MP_verify_AbCd1234.txt`),
    store,
    'verify-file',
    env
  );
  assert.equal(vfRes.status, 200);
  assert.equal(await vfRes.text(), 'verify-token-xyz');

  // Check authorize page shows WeChat button for MicroMessenger UA
  const verifier = 'v'.repeat(43);
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  const stateParam = 's'.repeat(43);
  const authQs = new URLSearchParams({
    clientId: client.clientId,
    redirectUri: client.redirectUri,
    state: stateParam,
    challenge,
  }).toString();

  const authPageRes = await identityHandler(
    new Request(`${env.NP_PUBLIC_ORIGIN}/api/identity/authorize?${authQs}`, {
      headers: { 'user-agent': 'Mozilla/5.0 MicroMessenger/8.0' },
    }),
    store,
    'authorize',
    env
  );
  const authHtml = await authPageRes.text();
  assert.ok(authHtml.includes('微信一键登录'));
  assert.ok(authHtml.includes('/api/identity/wechat/start'));

  // Start WeChat OAuth flow (MP)
  const startRes = await wechatHandler(
    new Request(
      `${env.NP_PUBLIC_ORIGIN}/api/identity/wechat/start?channel=mp&returnTo=${encodeURIComponent(`/api/identity/authorize?${authQs}`)}`,
      { headers: { 'user-agent': 'MicroMessenger/8.0' } }
    ),
    store,
    'start',
    env
  );
  assert.equal(startRes.status, 302);
  const wxLoc = new URL(startRes.headers.get('location'));
  assert.equal(wxLoc.hostname, 'open.weixin.qq.com');
  const nonce = wxLoc.searchParams.get('state');
  const stateCookie = startRes.headers.get('set-cookie').split(';')[0];

  // Callback with mocked WeChat token + userinfo
  const wxFetch = async (url) => {
    if (url.includes('/sns/oauth2/access_token')) {
      return Response.json({ access_token: 'wx_at', openid: 'mp_openid_001', unionid: 'union_shared_999' });
    }
    return Response.json({
      openid: 'mp_openid_001',
      unionid: 'union_shared_999',
      nickname: '青岩医生',
      headimgurl: 'https://thirdwx.qlogo.cn/avatar.jpg',
    });
  };

  const cbRes = await wechatHandler(
    new Request(`${env.NP_PUBLIC_ORIGIN}/api/identity/wechat/callback?code=CODE1&state=${nonce}`, {
      headers: { cookie: stateCookie },
    }),
    store,
    'callback',
    env,
    { fetchImpl: wxFetch }
  );
  assert.equal(cbRes.status, 303);
  const setCookies = cbRes.headers.getSetCookie ? cbRes.headers.getSetCookie() : [cbRes.headers.get('set-cookie')];
  const userSessionCookie = setCookies.find((c) => c.startsWith('np_session=')).split(';')[0];

  // Second login via PC QR with SAME unionid merges into the same user (still 1 user!)
  const startPc = await wechatHandler(
    new Request(`${env.NP_PUBLIC_ORIGIN}/api/identity/wechat/start?channel=open&returnTo=/`),
    store,
    'start',
    env
  );
  const pcNonce = new URL(startPc.headers.get('location')).searchParams.get('state');
  const pcStateCookie = startPc.headers.get('set-cookie').split(';')[0];
  const cbPc = await wechatHandler(
    new Request(`${env.NP_PUBLIC_ORIGIN}/api/identity/wechat/callback?code=CODE2&state=${pcNonce}`, {
      headers: { cookie: pcStateCookie },
    }),
    store,
    'callback',
    env,
    {
      fetchImpl: async (url) =>
        url.includes('/sns/oauth2/access_token')
          ? Response.json({ access_token: 'wx_at2', openid: 'open_openid_002', unionid: 'union_shared_999' })
          : Response.json({ openid: 'open_openid_002', unionid: 'union_shared_999', nickname: '青岩医生' }),
    }
  );
  assert.equal(cbPc.status, 303);
  const afterMerge = await store.read();
  assert.equal(afterMerge.users.length, 1);
  assert.equal(afterMerge.users[0].wechat.mpOpenId, 'mp_openid_001');
  assert.equal(afterMerge.users[0].wechat.openOpenId, 'open_openid_002');

  // User approves authorize -> autoGrantApps grants 'member' -> exchange code returns avatar & member role
  const approveRes = await identityHandler(
    new Request(`${env.NP_PUBLIC_ORIGIN}/api/identity/authorize`, {
      method: 'POST',
      headers: {
        cookie: userSessionCookie,
        origin: env.NP_PUBLIC_ORIGIN,
        'content-type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({
        action: 'approve',
        clientId: client.clientId,
        redirectUri: client.redirectUri,
        state: stateParam,
        challenge,
      }),
    }),
    store,
    'authorize',
    env
  );
  assert.equal(approveRes.status, 303);
  const authCode = new URL(approveRes.headers.get('location')).searchParams.get('code');

  const tokRes = await identityHandler(
    new Request('http://core:3000/api/identity/token', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        clientId: client.clientId,
        clientSecret: client.clientSecret,
        code: authCode,
        verifier,
        redirectUri: client.redirectUri,
      }),
    }),
    store,
    'token',
    env
  );
  assert.equal(tokRes.status, 200);
  const tokBody = await tokRes.json();
  assert.equal(tokBody.profile.role, 'member');
  assert.equal(tokBody.profile.name, '青岩医生');
  assert.equal(tokBody.profile.avatar, 'https://thirdwx.qlogo.cn/avatar.jpg');
});

test('v1.0.0 Phase 2: initPlugin --with-ai, verifyPlugin live standalone probe, and scoped deploy token + deployPlugin', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'ailab-cli-v1-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await mkdir(join(dir, 'incoming'), { recursive: true });

  // 1. initPlugin --with-ai
  const initRes = await initPlugin('ai-demo', { dir: join(dir, 'ai-demo'), name: 'AI Demo', withAi: true });
  assert.equal(initRes.manifest.capabilities.ai, true);
  const helperCode = await readFile(join(dir, 'ai-demo', 'lib', 'ailab-ai.ts'), 'utf8');
  assert.ok(helperCode.includes('AILAB_AI_FILE'));

  // 2. Build a real minimal runnable Plugin ZIP 2.0 and test verifyPlugin
  const stage = join(dir, 'stage');
  await mkdir(join(stage, 'payload', '.next', 'static'), { recursive: true });
  await mkdir(join(stage, 'payload', 'node_modules', 'next'), { recursive: true });
  await writeFile(join(stage, 'payload', '.next', 'BUILD_ID'), 'test-build\n');
  await writeFile(join(stage, 'payload', '.next', 'static', 'app.js'), 'console.log("ok");\n');
  await writeFile(join(stage, 'payload', 'node_modules', 'next', 'package.json'), '{"name":"next","version":"16.5.0"}\n');
  await writeFile(
    join(stage, 'payload', 'server.js'),
    `const http = require('node:http');
const port = Number(process.env.PORT || 3000);
const base = process.env.AILAB_BASE_PATH || '/apps/demo-run';
const appId = process.env.AILAB_APP_ID || 'app.ailab.demo-run';
const version = process.env.AILAB_APP_VERSION || '1.0.1';
const srv = http.createServer((req, res) => {
  if (req.url === base + '/api/health') {
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify({ status: 'ok', appId, version, basePath: base }));
    return;
  }
  res.writeHead(200, { 'Content-Type': 'text/html' });
  res.end('<h1>Demo</h1>');
});
srv.listen(port, '127.0.0.1');
`
  );
  const zipPath = join(dir, 'demo-run-1.0.1.zip');
  await buildAppZip({
    stage,
    manifest: { slug: 'demo-run', name: 'Demo Run', version: '1.0.1', platform: '1.0.x' },
    out: zipPath,
    format: 2,
  });

  const report = await verifyPlugin(zipPath, { timeoutMs: 10000 });
  assert.equal(report.ok, true, JSON.stringify(report.checks));
  assert.ok(report.checks.some((c) => c.name === 'health-probe' && c.ok));

  // 3. Scoped deploy token creation, scope guard, and deployPlugin end-to-end
  const env = makeEnv(dir);
  const store = localStore(join(dir, 'catalog.json'));
  const targetAppId = 'app.ailab.demo-run';
  await store.transact((s) => {
    s.apps.push({
      id: targetAppId,
      name: 'Demo Run',
      description: '',
      category: '其他',
      url: `${env.NP_PUBLIC_ORIGIN}/apps/demo-run/`,
      version: '1.0.0',
      visible: true,
      archived: false,
      managementMode: 'managed',
      releases: [],
      config: {},
      releaseArchive: '11111111-1111-4111-8111-111111111111',
      createdAt: new Date().toISOString(),
      installer: {
        appId: targetAppId,
        slug: 'demo-run',
        version: '1.0.0',
        kind: 'native',
        basePath: '/apps/demo-run',
        memory: 256,
        cpu: 0.25,
        manifestDigest: 'a'.repeat(64),
      },
      managed: { status: 'RUNNING', basePath: '/apps/demo-run', memory: 256, cpu: 0.25 },
    });
    return { value: true };
  });

  const cookie = await loginAdmin(store, env);
  const fakeStatfs = async () => ({ bavail: 10_000_000, bsize: 4096 });
  const tokCreate = await installerHandler(
    new Request(`${env.NP_PUBLIC_ORIGIN}/api/installer`, {
      method: 'POST',
      headers: {
        cookie,
        origin: env.NP_PUBLIC_ORIGIN,
        'x-installer-action': 'deploy-token-create',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ appId: targetAppId, ttlDays: 7 }),
    }),
    store,
    env,
    { statfsImpl: fakeStatfs }
  );
  assert.equal(tokCreate.status, 200);
  const { token: deployToken } = await tokCreate.json();
  assert.ok(deployToken.startsWith('ailab_dep_'));

  // Reject wrong appId or install operation
  const wrongOp = await installerHandler(
    new Request(`${env.NP_PUBLIC_ORIGIN}/api/installer`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${deployToken}`,
        'x-installer-action': 'begin',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ operation: 'install', size: 1024 }),
    }),
    store,
    env,
    { statfsImpl: fakeStatfs }
  );
  assert.equal(wrongOp.status, 403);

  // Full deployPlugin flow using in-process installerHandler as fetch transport
  const res = await deployPlugin(zipPath, {
    server: env.NP_PUBLIC_ORIGIN,
    token: deployToken,
    skipVerify: true,
    fetchImpl: async (url, init = {}) => {
      const r = await installerHandler(new Request(url, init), store, env, { statfsImpl: fakeStatfs });
      // Simulate worker completing job immediately after submit
      if (init.headers?.['x-installer-action'] === 'submit' && r.status === 200) {
        await store.transact((s) => {
          if (s.installerJob) s.installerJob.status = 'SUCCEEDED';
          return { value: true };
        });
      }
      return r;
    },
  });
  assert.equal(res.ok, true);
  assert.equal(res.appId, targetAppId);
  assert.equal(res.version, '1.0.1');
});
