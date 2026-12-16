import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { initial, passwordHash, signSession, bootstrap } from '../../apps/platform-web/lib/catalog.mjs';
import { localStore } from '../../apps/platform-web/lib/store.mjs';
import { readPlatformSnapshot } from '../../apps/platform-web/lib/http.mjs';
import { identityHandler } from '../../apps/platform-web/lib/identity.mjs';
import { installerHandler, isJobExpired, pending } from '../../apps/platform-web/lib/installer.mjs';
import {
  nativeArgs,
  installerRoute,
  installerRoutes,
  activate,
  writeInstallerSpec,
} from '../../services/selfhost-worker/installer-engine.mjs';
import { ownerLabels } from '../../services/selfhost-worker/docker.mjs';
import { readGatewayIdentity, isGatewayLoginRequired } from '../../sdk/native/identity.mjs';

const origin = 'https://ailab.fixture.invalid';
const secret = 'v110-hardening-session-secret-'.repeat(2);
const adminPass = 'AdminPass12345!';
const viewerPass = 'ViewerPass12345!';
const baseEnv = {
  NP_STORAGE: 'postgres',
  NODE_ENV: 'production',
  NP_PUBLIC_ORIGIN: origin,
  NP_ADMIN_NAME: 'admin',
  NP_ADMIN_PASSWORD_HASH: passwordHash(adminPass),
  NP_SESSION_SECRET: secret,
  NP_INSTALLER_ENABLED: 'true',
  NP_MANAGED_ENABLED: 'false',
};

const reader = {
  id: 'u-reader',
  name: 'reader',
  role: 'viewer',
  password: passwordHash(viewerPass),
  rev: 'r1',
};

const adminToken = () => signSession(bootstrap(baseEnv), secret);
const viewerToken = () => signSession(reader, secret);

async function makeStore(t) {
  const dir = await mkdtemp(join(tmpdir(), 'ailab-v110-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const store = localStore(join(dir, 'catalog.json'));
  return { dir, store };
}

test('Issue #4: readPlatformSnapshot resolves SSR admin snapshot without login flash', async (t) => {
  const { store } = await makeStore(t);
  await store.transact((s) => {
    s.users.push(reader);
    return { value: true };
  });

  const anon = await readPlatformSnapshot('', store, baseEnv);
  assert.equal(anon.user, null);
  assert.equal(anon.audit, undefined);

  const adminSnap = await readPlatformSnapshot(adminToken(), store, baseEnv);
  assert.equal(adminSnap.user?.role, 'admin');
  assert.ok(Array.isArray(adminSnap.audit));
  assert.ok(Array.isArray(adminSnap.apps));

  const viewerSnap = await readPlatformSnapshot(viewerToken(), store, baseEnv);
  assert.equal(viewerSnap.user?.role, 'viewer');
  assert.equal(viewerSnap.audit, undefined);
});

test('Issue #2: stale AWAITING_CONFIG expires automatically, reset-job unlocks NEEDS_ATTENTION, and force-uninstall works in any state', async (t) => {
  const { dir, store } = await makeStore(t);
  const incoming = join(dir, 'incoming');
  await mkdir(incoming, { recursive: true });
  const env = { ...baseEnv, NP_INSTALLER_INCOMING: incoming };
  const fakeStatfs = async () => ({ bavail: 20 * 1024 * 1024, bsize: 4096, blocks: 40 * 1024 * 1024 });

  // Expired AWAITING_CONFIG is non-pending
  const expiredJob = {
    id: 'j-exp',
    status: 'AWAITING_CONFIG',
    expiresAt: new Date(Date.now() - 60_000).toISOString(),
  };
  assert.equal(isJobExpired(expiredJob), true);
  assert.equal(pending(expiredJob), false);

  // Seed app stuck in NEEDS_ATTENTION alongside a stuck global installerJob
  await store.transact((s) => {
    s.apps.push({
      id: 'com.test.stuck',
      name: 'Stuck App',
      description: '',
      category: '其他',
      url: origin + '/apps/stuck/',
      version: '1.0.0',
      visible: false,
      createdAt: new Date().toISOString(),
      installer: {
        kind: 'native',
        slug: 'stuck',
        basePath: '/apps/stuck',
        memory: 256,
        cpu: 0.25,
        database: 'postgresql',
        manifestDigest: 'a'.repeat(64),
      },
      managed: { status: 'NEEDS_ATTENTION', basePath: '/apps/stuck', memory: 256, cpu: 0.25 },
    });
    s.installerJob = {
      id: 'j-stuck',
      appId: 'com.test.stuck',
      operation: 'install',
      status: 'NEEDS_ATTENTION',
      error: 'INSTALLER_SPEC_MISMATCH',
      createdAt: new Date().toISOString(),
    };
    return { value: true };
  });

  // force-uninstall succeeds directly even when global job and app are both NEEDS_ATTENTION
  const forceRes = await installerHandler(
    new Request(origin + '/api/installer', {
      method: 'POST',
      headers: {
        Origin: origin,
        Cookie: 'np_session=' + adminToken(),
        'Content-Type': 'application/json',
        'X-Installer-Action': 'force-uninstall',
      },
      body: JSON.stringify({ id: 'com.test.stuck', purgeData: true }),
    }),
    store,
    env,
    { statfsImpl: fakeStatfs }
  );
  assert.equal(forceRes.status, 200, await forceRes.clone().text());
  const queued = await forceRes.json();
  assert.equal(queued.operation, 'force-uninstall');
  assert.equal(queued.purgeData, true);
  assert.equal(queued.status, 'QUEUED');

  // reset-job can dismiss a queued/stuck job cleanly
  const resetRes = await installerHandler(
    new Request(origin + '/api/installer', {
      method: 'POST',
      headers: {
        Origin: origin,
        Cookie: 'np_session=' + adminToken(),
        'Content-Type': 'application/json',
        'X-Installer-Action': 'reset-job',
      },
      body: JSON.stringify({}),
    }),
    store,
    env,
    { statfsImpl: fakeStatfs }
  );
  assert.equal(resetRes.status, 200, await resetRes.clone().text());
  const resetBody = await resetRes.json();
  assert.equal(resetBody.reset, true);
  assert.equal((await store.read()).installerJob, null);
});

test('Issue #1 & #2: nativeArgs sets V8 heap + oom-score-adj + optional swap, cold-standby install succeeds on full RAM, and force-uninstall is idempotent', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'ailab-engine-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const root = join(dir, 'installer');
  const routeDir = join(dir, 'routes');
  await mkdir(routeDir, { recursive: true });
  const instance = 'a'.repeat(32);
  const spec = {
    appId: 'com.test.demo',
    slug: 'demo',
    version: '1.0.0',
    kind: 'native',
    basePath: '/apps/demo',
    healthPath: '/apps/demo/api/health',
    image: 'ghcr.io/xavier9802/ailab-node22-v1@sha256:' + 'b'.repeat(64),
    memory: 256,
    cpu: 0.25,
    entrypoint: 'server.js',
    manifestDigest: 'c'.repeat(64),
  };

  // Verify nativeArgs memory governance flags
  const args = nativeArgs(spec, instance, '/opt/next-platform/runtime/installer', { swapMiB: 128 });
  assert.ok(args.includes('--oom-score-adj') && args[args.indexOf('--oom-score-adj') + 1] === '300');
  assert.ok(args.includes('NODE_OPTIONS=--max-old-space-size=174'));
  assert.equal(args[args.indexOf('--memory-swap') + 1], '384m');

  // Verify cold-standby install when capacityCheck throws HOST_MEMORY_LOW
  const prepared = join(dir, 'prepared');
  await mkdir(join(prepared, 'payload'), { recursive: true });
  await writeFile(join(prepared, 'payload', 'server.js'), 'console.log("ok")');
  let created = false;
  let inspectedCalls = 0;
  const fakeCall = async (cmd) => {
    if (cmd[0] === 'image' && cmd[1] === 'inspect') {
      return JSON.stringify([{ Id: 'sha256:1', Architecture: 'amd64', Os: 'linux', RepoDigests: [spec.image] }]);
    }
    if (cmd[0] === 'inspect' && cmd[2] === 'container') {
      inspectedCalls++;
      if (!created) return '';
      return JSON.stringify([
        {
          Id: 'c1',
          State: { Running: false },
          Config: {
            Image: spec.image,
            User: '1000:1000',
            WorkingDir: '/app',
            Entrypoint: ['node'],
            Cmd: ['/app/server.js'],
            Labels: ownerLabels(spec, instance),
          },
          HostConfig: {
            Privileged: false,
            NetworkMode: 'next-platform-ingress',
            PortBindings: {},
            Memory: spec.memory * 1048576,
            NanoCpus: Math.round(spec.cpu * 1e9),
            ReadonlyRootfs: true,
            Tmpfs: { '/app/.next/cache': '' },
          },
          Mounts: [
            {
              Type: 'bind',
              Source: '/opt/next-platform/runtime/installer/releases/demo/1.0.0/payload',
              Destination: '/app',
              RW: false,
            },
          ],
        },
      ]);
    }
    if (cmd[0] === 'ps') return '';
    if (cmd[0] === 'create') {
      created = true;
      return 'c1';
    }
    return '';
  };

  const installResult = await activate(spec, 'install', {
    instance,
    origin,
    hostRoot: '/opt/next-platform/runtime/installer',
    root,
    prepared,
    allowColdStandby: true,
    call: fakeCall,
    routes: installerRoutes(origin, routeDir),
    capacityCheck: async () => {
      throw Error('HOST_MEMORY_LOW');
    },
  });
  assert.equal(installResult, 'STOPPED');
  assert.equal(created, true);

  // Verify writeInstallerSpec keeps disk spec synced after resourceOverride
  assert.equal(await writeInstallerSpec({ ...spec, memory: 192, cpu: 0.2 }, root), true);

  // Verify force-uninstall succeeds cleanly even if container already vanished
  created = false;
  const forceResult = await activate(spec, 'force-uninstall', {
    instance,
    origin,
    hostRoot: '/opt/next-platform/runtime/installer',
    root,
    call: fakeCall,
    routes: installerRoutes(origin, routeDir),
    probe: async () => {
      throw Error('ROUTE_NOT_CLOSED');
    },
  });
  assert.equal(forceResult, 'REMOVED');
  assert.ok(inspectedCalls >= 1);
});

test('Issue #3: Identity Center per-app accessMode, Traefik forwardAuth route sync, /api/identity/forward-auth & /api/identity/login', async (t) => {
  const { dir, store } = await makeStore(t);
  await store.transact((s) => {
    s.users.push(reader);
    s.apps.push({
      id: 'com.test.portal',
      name: 'Portal Tool',
      createdAt: '2026-01-01T00:00:00.000Z',
      url: origin + '/apps/portal/',
      visible: true,
      archived: false,
      version: '1.0.0',
      installer: { kind: 'native', slug: 'portal', basePath: '/apps/portal', memory: 256, cpu: 0.25 },
      managed: { status: 'RUNNING', basePath: '/apps/portal', memory: 256, cpu: 0.25 },
    });
    return { value: true };
  });

  // 1. Default public -> forward-auth passes anonymously
  const pubRes = await identityHandler(
    new Request(origin + '/api/identity/forward-auth', {
      headers: { 'X-Forwarded-Uri': '/apps/portal/dashboard', Accept: 'text/html' },
    }),
    store,
    'forward-auth',
    baseEnv
  );
  assert.equal(pubRes.status, 200);
  assert.equal(pubRes.headers.get('X-AILAB-Access-Mode'), 'public');

  // 2. Admin switches app to 'authenticated' -> queues route sync
  const setMode = await identityHandler(
    new Request(origin + '/api/identity/admin', {
      method: 'POST',
      headers: {
        Origin: origin,
        Cookie: 'np_session=' + adminToken(),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ action: 'set-access-mode', appId: 'com.test.portal', accessMode: 'authenticated' }),
    }),
    store,
    'admin',
    baseEnv
  );
  assert.equal(setMode.status, 200);
  const setBody = await setMode.json();
  assert.equal(setBody.accessMode, 'authenticated');
  assert.equal(setBody.routeSyncQueued, true);

  // 3. Unauthenticated browser request -> 302 redirect to /api/identity/login
  const anonPage = await identityHandler(
    new Request(origin + '/api/identity/forward-auth', {
      headers: { 'X-Forwarded-Uri': '/apps/portal/page?x=1', Accept: 'text/html' },
    }),
    store,
    'forward-auth',
    baseEnv
  );
  assert.equal(anonPage.status, 302);
  assert.match(anonPage.headers.get('location') || '', /^\/api\/identity\/login\?returnTo=%2Fapps%2Fportal%2Fpage/);

  // 4. Health/ready probe is always exempt even under auth
  const healthProbe = await identityHandler(
    new Request(origin + '/api/identity/forward-auth', {
      headers: { 'X-Forwarded-Uri': '/apps/portal/api/health' },
    }),
    store,
    'forward-auth',
    baseEnv
  );
  assert.equal(healthProbe.status, 200);

  // 5. Unauthenticated API call gets 401 JSON
  const anonApi = await identityHandler(
    new Request(origin + '/api/identity/forward-auth', {
      headers: { 'X-Forwarded-Uri': '/apps/portal/api/items', Accept: 'application/json' },
    }),
    store,
    'forward-auth',
    baseEnv
  );
  assert.equal(anonApi.status, 401);

  // 6. Authenticated viewer passes with trusted identity headers, parsed cleanly by SDK
  const authed = await identityHandler(
    new Request(origin + '/api/identity/forward-auth', {
      headers: {
        'X-Forwarded-Uri': '/apps/portal/',
        Cookie: 'np_session=' + viewerToken(),
      },
    }),
    store,
    'forward-auth',
    baseEnv
  );
  assert.equal(authed.status, 200);
  const gwUser = readGatewayIdentity({ headers: authed.headers });
  assert.deepEqual(gwUser, {
    userId: 'u-reader',
    name: 'reader',
    role: 'viewer',
    accessMode: 'authenticated',
  });
  assert.equal(isGatewayLoginRequired({ headers: authed.headers }), true);

  // 7. Standalone /api/identity/login sets SameSite=Lax cookie & redirects to returnTo
  const loginPost = await identityHandler(
    new Request(origin + '/api/identity/login', {
      method: 'POST',
      headers: { Origin: origin, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ name: 'reader', password: viewerPass, returnTo: '/apps/portal/' }),
    }),
    store,
    'login',
    baseEnv
  );
  assert.equal(loginPost.status, 303);
  assert.equal(loginPost.headers.get('location'), '/apps/portal/');
  assert.match(loginPost.headers.get('set-cookie') || '', /SameSite=Lax/);

  // 8. Admin-only mode blocks viewer with 403 and allows admin
  await identityHandler(
    new Request(origin + '/api/identity/admin', {
      method: 'POST',
      headers: { Origin: origin, Cookie: 'np_session=' + adminToken(), 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'set-access-mode', appId: 'com.test.portal', accessMode: 'admin' }),
    }),
    store,
    'admin',
    baseEnv
  );
  const viewerDenied = await identityHandler(
    new Request(origin + '/api/identity/forward-auth', {
      headers: { 'X-Forwarded-Uri': '/apps/portal/', Cookie: 'np_session=' + viewerToken() },
    }),
    store,
    'forward-auth',
    baseEnv
  );
  assert.equal(viewerDenied.status, 403);

  // 9. Traefik route attaches forwardAuth when accessMode !== 'public' and sync() updates atomically
  const routeDir = join(dir, 'routes');
  await mkdir(routeDir, { recursive: true });
  const rSpec = { slug: 'portal', basePath: '/apps/portal', kind: 'native' };
  const routes = installerRoutes(origin, routeDir);
  await routes.publish(rSpec, { accessMode: 'public' });
  assert.equal(await routes.owned(rSpec), true);
  assert.equal(await routes.sync(rSpec, { accessMode: 'authenticated' }), true);
  assert.equal(await routes.owned(rSpec), true);
  const authRoute = installerRoute(rSpec, origin, { accessMode: 'authenticated' });
  assert.equal(
    authRoute.http.middlewares['np-app-portal-auth'].forwardAuth.address,
    'http://core:3000/api/identity/forward-auth'
  );
});
