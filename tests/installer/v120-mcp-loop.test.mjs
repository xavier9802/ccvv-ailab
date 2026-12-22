import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawn } from 'node:child_process';
import { localStore } from '../../apps/platform-web/lib/store.mjs';
import { initial, passwordHash } from '../../apps/platform-web/lib/catalog.mjs';
import { installerHandler } from '../../apps/platform-web/lib/installer.mjs';
import { checkDeployTokenEscalation } from '../../services/selfhost-worker/installer-engine.mjs';
import { statusPlugin, logsPlugin } from '../../scripts/ailab.mjs';
import { MCP_TOOLS, handleMcpRequest } from '../../scripts/openinfinite-mcp.mjs';
import { PLATFORM_VERSION } from '../../packages/contracts/version.mjs';

const ORIGIN = 'https://openinfinite.example.com';
const TOKEN_ALPHA = 'ailab_dep_alpha_secret_token_0123456789abcdef';
const TOKEN_BETA = 'ailab_dep_beta_secret_token_fedcba9876543210';
const sha256 = (v) => createHash('sha256').update(String(v)).digest('hex');

const fakeStatfs = async () => ({
  bavail: 20 * 1024 * 1024,
  blocks: 40 * 1024 * 1024,
  bsize: 4096,
});

async function seedInstallerHost(t) {
  const dir = await mkdtemp(join(tmpdir(), 'oi-v120-mcp-'));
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

  const nowIso = new Date().toISOString();
  const futureIso = new Date(Date.now() + 7 * 86400_000).toISOString();

  await store.transact((s) => {
    Object.assign(s, initial());
    s.apps.push(
      {
        id: 'app.ailab.alpha',
        name: 'Alpha Native App',
        description: 'Native test app',
        category: '工具',
        url: `${ORIGIN}/apps/alpha/`,
        version: '1.1.0',
        visible: true,
        archived: false,
        accessMode: 'authenticated',
        managementMode: 'managed',
        releases: [],
        config: {},
        createdAt: nowIso,
        releaseArchive: 'archive-alpha-1.1.0',
        installer: {
          appId: 'app.ailab.alpha',
          slug: 'alpha',
          version: '1.1.0',
          basePath: '/apps/alpha',
          healthPath: '/apps/alpha/api/health',
          readyPath: '/apps/alpha/api/ready',
          kind: 'native',
          database: 'postgresql',
          dbDataVersion: '1',
          auth: true,
          ai: false,
          memory: 256,
          cpu: 0.5,
          manifestDigest: 'a'.repeat(64),
        },
        managed: {
          status: 'RUNNING',
          basePath: '/apps/alpha',
          kind: 'native',
          memory: 256,
          cpu: 0.5,
        },
      },
      {
        id: 'app.ailab.beta',
        name: 'Beta Static App',
        description: 'Zero-memory static app',
        category: '知识管理',
        url: `${ORIGIN}/apps/beta/`,
        version: '1.0.0',
        visible: true,
        archived: false,
        accessMode: 'public',
        managementMode: 'managed',
        releases: [],
        config: {},
        createdAt: nowIso,
        releaseArchive: 'archive-beta-1.0.0',
        installer: {
          appId: 'app.ailab.beta',
          slug: 'beta',
          version: '1.0.0',
          basePath: '/apps/beta',
          healthPath: '/apps/beta/ailab-health.json',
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
          basePath: '/apps/beta',
          kind: 'static',
          memory: 0,
          cpu: 0,
        },
      }
    );
    s.deployTokens = [
      {
        id: 'dt-alpha',
        appId: 'app.ailab.alpha',
        tokenHash: sha256(TOKEN_ALPHA),
        createdAt: nowIso,
        expiresAt: futureIso,
        createdBy: 'admin',
      },
      {
        id: 'dt-beta',
        appId: 'app.ailab.beta',
        tokenHash: sha256(TOKEN_BETA),
        createdAt: nowIso,
        expiresAt: futureIso,
        createdBy: 'admin',
      },
    ];
    s.installerHistory = [
      { id: 'job-alpha-1', appId: 'app.ailab.alpha', operation: 'upgrade', status: 'SUCCEEDED', createdAt: nowIso },
      { id: 'job-beta-1', appId: 'app.ailab.beta', operation: 'install', status: 'SUCCEEDED', createdAt: nowIso },
    ];
    s.installerDiagnostics = {
      appId: 'app.ailab.beta',
      collectedAt: nowIso,
      containerStatus: 'static',
      restartCount: 0,
      stats: null,
      logs: 'beta-secret-diagnostic-line',
    };
    return { value: true };
  });

  return { dir, env, store };
}

test('V1.2.0 scoped deploy-token observability: isolation, probe fallback, diagnostics lock & action boundaries', async (t) => {
  const { env, store } = await seedInstallerHost(t);

  // 1. GET /api/installer with Alpha token sees ONLY Alpha history and NEVER leaks Beta diagnostics
  const getAlpha = await installerHandler(
    new Request(`${ORIGIN}/api/installer`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${TOKEN_ALPHA}` },
    }),
    store,
    env,
    { statfsImpl: fakeStatfs }
  );
  assert.equal(getAlpha.status, 200);
  const alphaJson = await getAlpha.json();
  assert.equal(alphaJson.appId, 'app.ailab.alpha');
  assert.equal(alphaJson.app.id, 'app.ailab.alpha');
  assert.deepEqual(
    alphaJson.recentJobs.map((j) => j.id),
    ['job-alpha-1']
  );
  assert.equal(alphaJson.diagnostics, null, 'must never leak Beta diagnostics to Alpha deploy token');
  assert.equal(alphaJson.diagnosticPending, false);

  // 2. Rejects Cookie alongside deploy token
  const withCookie = await installerHandler(
    new Request(`${ORIGIN}/api/installer`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${TOKEN_ALPHA}`, Cookie: 'np_session=fake' },
    }),
    store,
    env,
    { statfsImpl: fakeStatfs }
  );
  assert.equal(withCookie.status, 403);
  assert.equal((await withCookie.json()).error, 'DEPLOY_TOKEN_NO_COOKIE');

  // 3. Rejects forbidden admin-only actions (lifecycle / force-uninstall / deploy-token-create)
  for (const action of ['lifecycle', 'force-uninstall', 'deploy-token-create', 'update-resources']) {
    const res = await installerHandler(
      new Request(`${ORIGIN}/api/installer`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${TOKEN_ALPHA}`,
          'x-installer-action': action,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ id: 'app.ailab.alpha', appId: 'app.ailab.alpha', operation: 'stop' }),
      }),
      store,
      env,
      { statfsImpl: fakeStatfs }
    );
    assert.equal(res.status, 403, `deploy token must not execute ${action}`);
  }

  // 4. Probe hits internal Docker container first (`http://np-app-alpha:3000`) and validates health/ready/root
  const probedUrls = [];
  const internalFetch = async (url) => {
    probedUrls.push(url);
    if (url === 'http://np-app-alpha:3000/apps/alpha/api/health') {
      return Response.json({ status: 'ok', appId: 'app.ailab.alpha', version: '1.1.0', basePath: '/apps/alpha' });
    }
    if (url === 'http://np-app-alpha:3000/apps/alpha/api/ready') {
      return Response.json({ status: 'ok', appId: 'app.ailab.alpha', version: '1.1.0', basePath: '/apps/alpha' });
    }
    if (url === 'http://np-app-alpha:3000/apps/alpha/') {
      return new Response('<html>ok</html>', { status: 200 });
    }
    throw new Error(`unexpected probe url: ${url}`);
  };

  const probeAlpha = await installerHandler(
    new Request(`${ORIGIN}/api/installer`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${TOKEN_ALPHA}`,
        'x-installer-action': 'probe',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ appId: 'app.ailab.alpha' }),
    }),
    store,
    env,
    { statfsImpl: fakeStatfs, fetchImpl: internalFetch }
  );
  assert.equal(probeAlpha.status, 200);
  const probeAlphaJson = await probeAlpha.json();
  assert.equal(probeAlphaJson.ok, true);
  assert.equal(probeAlphaJson.health.via, 'internal');
  assert.equal(probeAlphaJson.health.url, `${ORIGIN}/apps/alpha/api/health`);
  assert.equal(probeAlphaJson.ready.ok, true);
  assert.equal(probeAlphaJson.root.ok, true);
  assert.equal(probedUrls.length, 3);

  // 5. Probe falls back to public origin if internal Docker DNS fails (e.g. local non-Docker env)
  const fallbackFetch = async (url) => {
    if (url.startsWith('http://installer-static:8080')) {
      throw new Error('ENOTFOUND installer-static');
    }
    if (url === `${ORIGIN}/apps/beta/ailab-health.json`) {
      return Response.json({ status: 'ok', appId: 'app.ailab.beta', version: '1.0.0', basePath: '/apps/beta' });
    }
    if (url === `${ORIGIN}/apps/beta/`) {
      return new Response('<!doctype html>', { status: 200 });
    }
    throw new Error(`unexpected fallback url: ${url}`);
  };
  const probeBeta = await installerHandler(
    new Request(`${ORIGIN}/api/installer`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${TOKEN_BETA}`,
        'x-installer-action': 'probe',
        'content-type': 'application/json',
      },
      body: JSON.stringify({}),
    }),
    store,
    env,
    { statfsImpl: fakeStatfs, fetchImpl: fallbackFetch }
  );
  assert.equal(probeBeta.status, 200);
  const probeBetaJson = await probeBeta.json();
  assert.equal(probeBetaJson.ok, true);
  assert.equal(probeBetaJson.health.via, 'public');
  assert.equal(probeBetaJson.ready, null);

  // 6. Cross-app probe & diagnostics rejected with 403 DEPLOY_TOKEN_SCOPE_MISMATCH
  for (const action of ['probe', 'diagnostics']) {
    const cross = await installerHandler(
      new Request(`${ORIGIN}/api/installer`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${TOKEN_ALPHA}`,
          'x-installer-action': action,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ appId: 'app.ailab.beta' }),
      }),
      store,
      env,
      { statfsImpl: fakeStatfs, fetchImpl: internalFetch }
    );
    assert.equal(cross.status, 403);
    assert.equal((await cross.json()).error, 'DEPLOY_TOKEN_SCOPE_MISMATCH');
  }

  // 7. Diagnostics queuing & 409 DIAGNOSTICS_BUSY when another app holds an active request
  const diagAlpha = await installerHandler(
    new Request(`${ORIGIN}/api/installer`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${TOKEN_ALPHA}`,
        'x-installer-action': 'diagnostics',
        'content-type': 'application/json',
      },
      body: JSON.stringify({}),
    }),
    store,
    env,
    { statfsImpl: fakeStatfs }
  );
  assert.equal(diagAlpha.status, 200);
  const diagAlphaJson = await diagAlpha.json();
  assert.equal(diagAlphaJson.queued, true);
  assert.equal(diagAlphaJson.appId, 'app.ailab.alpha');

  const diagBetaBusy = await installerHandler(
    new Request(`${ORIGIN}/api/installer`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${TOKEN_BETA}`,
        'x-installer-action': 'diagnostics',
        'content-type': 'application/json',
      },
      body: JSON.stringify({}),
    }),
    store,
    env,
    { statfsImpl: fakeStatfs }
  );
  assert.equal(diagBetaBusy.status, 409);
  assert.equal((await diagBetaBusy.json()).error, 'DIAGNOSTICS_BUSY');
});

test('V1.2.0 Worker capability escalation guard blocks adding any new privilege via deploy token', () => {
  const baseSpec = {
    appId: 'app.ailab.demo',
    kind: 'native',
    database: null,
    storage: null,
    auth: false,
    ai: false,
    appData: false,
    appFiles: false,
  };

  // Same capabilities -> allowed
  assert.doesNotThrow(() => checkDeployTokenEscalation(baseSpec, { ...baseSpec }));

  // Reducing capabilities -> allowed
  assert.doesNotThrow(() =>
    checkDeployTokenEscalation(
      { ...baseSpec, auth: true, ai: true, appData: true, appFiles: true },
      { ...baseSpec, auth: true }
    )
  );

  // Escalating any single capability -> blocked
  const escalations = [
    { database: 'postgresql' },
    { storage: { mount: '/data' } },
    { auth: true },
    { ai: true },
    { appData: true },
    { appFiles: true },
  ];
  for (const patch of escalations) {
    assert.throws(
      () => checkDeployTokenEscalation(baseSpec, { ...baseSpec, ...patch }),
      /DEPLOY_TOKEN_CAPABILITY_ESCALATION_BLOCKED/,
      `must reject escalation: ${JSON.stringify(patch)}`
    );
  }
});

test('V1.2.0 CLI statusPlugin & logsPlugin end-to-end against installerHandler', async (t) => {
  const { env, store } = await seedInstallerHost(t);

  const probeFetch = async (url) => {
    if (url.endsWith('/apps/alpha/api/health')) {
      return Response.json({ status: 'ok', appId: 'app.ailab.alpha', version: '1.1.0', basePath: '/apps/alpha' });
    }
    if (url.endsWith('/apps/alpha/api/ready')) {
      return Response.json({ status: 'ok', appId: 'app.ailab.alpha', version: '1.1.0', basePath: '/apps/alpha' });
    }
    if (url.endsWith('/apps/alpha/')) {
      return new Response('ok', { status: 200 });
    }
    return new Response('not found', { status: 404 });
  };

  let pollCount = 0;
  const bridgeFetch = async (url, init = {}) => {
    const req = new Request(url, init);
    const res = await installerHandler(req, store, env, { statfsImpl: fakeStatfs, fetchImpl: probeFetch });
    // Simulate Worker fulfilling the queued diagnostic request on the first GET poll
    if (req.method === 'GET' && url.endsWith('/api/installer')) {
      pollCount++;
      if (pollCount === 2) {
        await store.transact((s) => {
          if (s.installerDiagnosticRequest?.appId === 'app.ailab.alpha') {
            delete s.installerDiagnosticRequest;
            s.installerDiagnostics = {
              appId: 'app.ailab.alpha',
              collectedAt: new Date().toISOString(),
              containerStatus: 'running',
              restartCount: 0,
              stats: { cpuPct: '0.4%', memUsage: '48MiB / 256MiB' },
              logs: ['line-1', 'line-2', 'line-3', 'line-4', 'line-5'].join('\n'),
            };
          }
          return { value: true };
        });
      }
    }
    return res;
  };

  const st = await statusPlugin({
    server: ORIGIN,
    token: TOKEN_ALPHA,
    probe: true,
    fetchImpl: bridgeFetch,
  });
  assert.equal(st.ok, true);
  assert.equal(st.appId, 'app.ailab.alpha');
  assert.equal(st.app.status, 'RUNNING');
  assert.equal(st.probe.ok, true);
  assert.equal(st.recentJobs.length, 1);

  const logs = await logsPlugin({
    server: ORIGIN,
    token: TOKEN_ALPHA,
    lines: 2,
    waitMs: 5000,
    pollIntervalMs: 25,
    fetchImpl: bridgeFetch,
  });
  assert.equal(logs.ok, true);
  assert.equal(logs.appId, 'app.ailab.alpha');
  assert.equal(logs.containerStatus, 'running');
  assert.equal(logs.logs, 'line-4\nline-5');
});

test('V1.2.0 MCP Server handleMcpRequest closed loop, token redaction & stdio subprocess framing', async (t) => {
  const workDir = await mkdtemp(join(tmpdir(), 'oi-v120-mcp-work-'));
  t.after(() => rm(workDir, { recursive: true, force: true }));
  const { env: hostEnv, store } = await seedInstallerHost(t);

  // 1. Handshake, ping, notification, unknown method/tool
  const initRes = await handleMcpRequest({
    jsonrpc: '2.0',
    id: 1,
    method: 'initialize',
    params: { protocolVersion: '2024-11-05' },
  });
  assert.equal(initRes.result.serverInfo.name, 'openinfinite-mcp');
  assert.equal(initRes.result.serverInfo.version, PLATFORM_VERSION);

  const pingRes = await handleMcpRequest({ jsonrpc: '2.0', id: 2, method: 'ping' });
  assert.deepEqual(pingRes.result, {});

  const notifRes = await handleMcpRequest({ jsonrpc: '2.0', method: 'notifications/initialized' });
  assert.equal(notifRes, null);

  const unknownMethod = await handleMcpRequest({ jsonrpc: '2.0', id: 3, method: 'resources/list' });
  assert.equal(unknownMethod.error.code, -32601);

  const unknownTool = await handleMcpRequest({
    jsonrpc: '2.0',
    id: 4,
    method: 'tools/call',
    params: { name: 'nonexistent_tool', arguments: {} },
  });
  assert.equal(unknownTool.error.code, -32601);

  // 2. tools/list exposes all 6 tools
  const listRes = await handleMcpRequest({ jsonrpc: '2.0', id: 5, method: 'tools/list' });
  assert.deepEqual(
    listRes.result.tools.map((x) => x.name),
    [
      'openinfinite_init',
      'openinfinite_pack',
      'openinfinite_verify',
      'openinfinite_deploy',
      'openinfinite_status',
      'openinfinite_logs',
    ]
  );
  assert.equal(MCP_TOOLS.length, 6);

  // 3. Closed loop: openinfinite_init (static) -> openinfinite_pack -> openinfinite_verify
  const projectDir = join(workDir, 'demo-cards');
  const callInit = await handleMcpRequest({
    jsonrpc: '2.0',
    id: 10,
    method: 'tools/call',
    params: {
      name: 'openinfinite_init',
      arguments: {
        slug: 'demo-cards',
        dir: projectDir,
        name: 'Demo Cards',
        static: true,
        spa: true,
        withAi: true,
        withData: true,
        withFiles: true,
      },
    },
  });
  assert.equal(callInit.result.isError, undefined);
  const initData = JSON.parse(callInit.result.content[0].text);
  assert.equal(initData.slug, 'demo-cards');
  assert.equal(initData.manifest.runtime, 'static');

  const callPack = await handleMcpRequest({
    jsonrpc: '2.0',
    id: 11,
    method: 'tools/call',
    params: {
      name: 'openinfinite_pack',
      arguments: { dir: projectDir },
    },
  });
  assert.equal(callPack.result.isError, undefined);
  const packData = JSON.parse(callPack.result.content[0].text);
  assert.equal(packData.runtime, 'static');
  assert.ok((await stat(packData.output)).size > 100);

  const callVerify = await handleMcpRequest({
    jsonrpc: '2.0',
    id: 12,
    method: 'tools/call',
    params: {
      name: 'openinfinite_verify',
      arguments: { zipPath: packData.output },
    },
  });
  assert.equal(callVerify.result.isError, undefined);
  const verifyData = JSON.parse(callVerify.result.content[0].text);
  assert.equal(verifyData.ok, true);

  // 4. openinfinite_status & openinfinite_logs via env credentials (no token in arguments)
  const bridgeFetch = (url, init = {}) =>
    installerHandler(new Request(url, init), store, hostEnv, {
      statfsImpl: fakeStatfs,
      fetchImpl: async (probeUrl) => {
        if (probeUrl.endsWith('/apps/beta/ailab-health.json')) {
          return Response.json({ status: 'ok', appId: 'app.ailab.beta', version: '1.0.0', basePath: '/apps/beta' });
        }
        return new Response('ok', { status: 200 });
      },
    });

  const mcpEnv = {
    OPENINFINITE_SERVER: ORIGIN,
    OPENINFINITE_DEPLOY_TOKEN: TOKEN_BETA,
  };
  const callStatus = await handleMcpRequest(
    {
      jsonrpc: '2.0',
      id: 13,
      method: 'tools/call',
      params: { name: 'openinfinite_status', arguments: { probe: true } },
    },
    { env: mcpEnv, fetchImpl: bridgeFetch }
  );
  assert.equal(callStatus.result.isError, undefined);
  const statusData = JSON.parse(callStatus.result.content[0].text);
  assert.equal(statusData.appId, 'app.ailab.beta');
  assert.equal(statusData.probe.ok, true);

  // 5. Token redaction in errors AND normal responses
  const secretErr = await handleMcpRequest(
    {
      jsonrpc: '2.0',
      id: 14,
      method: 'tools/call',
      params: { name: 'openinfinite_deploy', arguments: { target: '.' } },
    },
    {
      env: mcpEnv,
      deployFn: async () => {
        throw new Error(`HTTP 401 with token ${TOKEN_BETA} and extra ailab_dep_OtherLeak9999999999`);
      },
    }
  );
  assert.equal(secretErr.result.isError, true);
  const errText = secretErr.result.content[0].text;
  assert.equal(errText.includes(TOKEN_BETA), false, 'configured token must be redacted');
  assert.equal(errText.includes('ailab_dep_OtherLeak'), false, 'any ailab_dep_* token must be redacted');
  assert.equal(errText.includes('[REDACTED_DEPLOY_TOKEN]'), true);

  // 6. Real stdio subprocess smoke test (newline-delimited JSON-RPC)
  const mcpScript = resolve('scripts/openinfinite-mcp.mjs');
  const child = spawn(process.execPath, [mcpScript], { stdio: ['pipe', 'pipe', 'pipe'] });
  t.after(() => {
    if (child.exitCode === null) child.kill();
  });

  const lines = [];
  const stdoutReady = new Promise((res, rej) => {
    let buf = '';
    const timer = setTimeout(() => rej(new Error('MCP_STDIO_TIMEOUT')), 5000);
    child.stdout.on('data', (chunk) => {
      buf += chunk.toString('utf8');
      while (buf.includes('\n')) {
        const idx = buf.indexOf('\n');
        const line = buf.slice(0, idx).trim();
        buf = buf.slice(idx + 1);
        if (line) lines.push(JSON.parse(line));
        if (lines.length >= 2) {
          clearTimeout(timer);
          res(lines);
        }
      }
    });
    child.on('error', (err) => {
      clearTimeout(timer);
      rej(err);
    });
  });

  child.stdin.write(
    JSON.stringify({ jsonrpc: '2.0', id: 101, method: 'initialize', params: { protocolVersion: '2024-11-05' } }) + '\n'
  );
  child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
  child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 102, method: 'tools/list' }) + '\n');
  child.stdin.end();

  const responses = await stdoutReady;
  assert.equal(responses[0].id, 101);
  assert.equal(responses[0].result.serverInfo.name, 'openinfinite-mcp');
  assert.equal(responses[1].id, 102);
  assert.equal(responses[1].result.tools.length, 6);
});
