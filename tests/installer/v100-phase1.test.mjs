import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { normalizePluginManifest } from '../../packages/contracts/app-zip.mjs';
import {
  hostCapacityLimits,
  liteCapacityLimits,
  parseMemInfo,
  checkCapacity,
} from '../../services/selfhost-worker/docker.mjs';
import {
  installerRoute,
  legacyInstallerRoute,
  installerRoutes,
} from '../../services/selfhost-worker/installer-engine.mjs';
import { resourceSummary, installerHandler } from '../../apps/platform-web/lib/installer.mjs';
import { initial, mutate, publicApps, passwordHash, signSession } from '../../apps/platform-web/lib/catalog.mjs';
import { localStore } from '../../apps/platform-web/lib/store.mjs';
import { handler as platformHandler } from '../../apps/platform-web/lib/http.mjs';

test('v1.0.0 Phase 1: Plugin ZIP 2.0 accepts platform 1.0.x and flexible resource bounds (128..2048 MiB, 0.1..4.0 CPU)', () => {
  const m = normalizePluginManifest({
    slug: 'demo-v1',
    name: 'Demo V1',
    version: '1.0.0',
    platform: '1.0.x',
    memoryMiB: 512,
    cpu: 1.0,
  });
  assert.equal(m.manifest.id, 'app.ailab.demo-v1');
  assert.equal(m.manifest.memoryMiB, 512);
  assert.equal(m.manifest.cpu, 1.0);

  assert.throws(
    () => normalizePluginManifest({ slug: 'too-big', name: 'Big', version: '1.0.0', memoryMiB: 4096 }),
    /APP_ZIP_MANIFEST_INVALID/
  );
  assert.throws(
    () => normalizePluginManifest({ slug: 'too-fast', name: 'Fast', version: '1.0.0', cpu: 8 }),
    /APP_ZIP_MANIFEST_INVALID/
  );
});

test('v1.0.0 Phase 1: hostCapacityLimits supports profile presets (lite-2c2g, standard-4c8g, pro-8c16g) and env overrides', async () => {
  const lite = hostCapacityLimits({});
  assert.equal(lite.profile, 'lite-2c2g');
  assert.equal(lite.maxApps, 0);
  assert.equal(lite.maxInstalled, 0);
  assert.equal(lite.maxMemoryMiB, 1024);
  assert.equal(lite.maxAppMemoryMiB, 512);

  const std = hostCapacityLimits({ NP_HOST_PROFILE: 'standard-4c8g' });
  assert.equal(std.profile, 'standard-4c8g');
  assert.equal(std.maxApps, 0);
  assert.equal(std.maxMemoryMiB, 5120);
  assert.equal(std.maxAppMemoryMiB, 2048);

  const custom = liteCapacityLimits({
    NP_HOST_PROFILE: 'standard-4c8g',
    NP_LITE_MAX_APPS: '6',
    NP_LITE_MAX_MEMORY_MIB: '2048',
  });
  assert.equal(custom.maxApps, 6);
  assert.equal(custom.maxMemoryMiB, 2048);

  const parsed = parseMemInfo(
    'MemTotal:        2048000 kB\nMemFree:          123456 kB\nMemAvailable:    1024000 kB\nSwapTotal:       1048576 kB\nSwapFree:         524288 kB\n'
  );
  assert.deepEqual(parsed, {
    memTotalMiB: 2000,
    memAvailableMiB: 1000,
    swapTotalMiB: 1024,
    swapFreeMiB: 512,
  });

  await checkCapacity(
    { memory: 512, cpu: 1.0 },
    [],
    '.',
    {
      env: { NP_HOST_PROFILE: 'standard-4c8g' },
      meminfo: 'MemTotal: 8192000 kB\nMemAvailable: 4096000 kB\n',
      disk: { bavail: 10000000, bsize: 4096 },
    }
  );
});

test('v1.0.0 Phase 1: installerRoute adds Traefik compress middleware and installerRoutes stays compatible with legacy v0.9.2 routes', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'ailab-route-v1-'));
  t.after(() => rm(dir, { recursive: true, force: true }));

  const spec = {
    slug: 'medkb',
    kind: 'native',
    basePath: '/apps/medkb',
    pwa: { manifest: '/apps/medkb/manifest.webmanifest', serviceWorker: '/apps/medkb/sw.js' },
  };
  const origin = 'https://ailab.example.com';

  const modern = installerRoute(spec, origin);
  assert.deepEqual(modern.http.middlewares['np-app-medkb-compress'], { compress: {} });
  assert.deepEqual(modern.http.routers['np-app-medkb'].middlewares, ['np-app-medkb-compress', 'np-app-medkb-pwa']);

  // Simulate an existing v0.9.2 route file (no compress middleware)
  const legacyFile = join(dir, 'np-app-medkb.yml');
  await writeFile(legacyFile, JSON.stringify(legacyInstallerRoute(spec, origin), null, 2) + '\n', 'utf8');

  const routes = installerRoutes(origin, dir);
  assert.equal(await routes.exists(spec), true);
  assert.equal(await routes.owned(spec), true);
  await routes.remove(spec);
  assert.equal(await routes.exists(spec), false);

  // Publishing now writes the new route with compress middleware
  await routes.publish(spec);
  assert.equal(await routes.owned(spec), true);
});

test('v1.0.0 Phase 1: resourceSummary and update-resources validate host profile limits and active/reserved accounting', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'ailab-res-v1-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await mkdir(join(dir, 'incoming'), { recursive: true });

  const state = initial();
  state.apps.push({
    id: 'app.ailab.alpha',
    name: 'Alpha',
    description: '',
    category: '其他',
    url: 'https://ailab.example.com/apps/alpha/',
    version: '1.0.0',
    visible: true,
    archived: false,
    managementMode: 'managed',
    releases: [],
    config: {},
    createdAt: new Date().toISOString(),
    installer: { kind: 'native', memory: 256, cpu: 0.25, slug: 'alpha', basePath: '/apps/alpha', manifestDigest: 'a'.repeat(64) },
    managed: { status: 'RUNNING', basePath: '/apps/alpha', memory: 256, cpu: 0.25 },
  });
  state.apps.push({
    id: 'app.ailab.beta',
    name: 'Beta',
    description: '',
    category: '其他',
    url: 'https://ailab.example.com/apps/beta/',
    version: '1.0.0',
    visible: false,
    archived: false,
    managementMode: 'managed',
    releases: [],
    config: {},
    createdAt: new Date().toISOString(),
    installer: { kind: 'native', memory: 256, cpu: 0.25, slug: 'beta', basePath: '/apps/beta', manifestDigest: 'b'.repeat(64) },
    managed: { status: 'STOPPED', basePath: '/apps/beta', memory: 256, cpu: 0.25 },
  });

  const summary = resourceSummary(
    state,
    { bavail: 1000, bsize: 4096, blocks: 2000 },
    { NP_HOST_PROFILE: 'lite-2c2g' },
    { memTotalMiB: 2048, memAvailableMiB: 1200 }
  );
  assert.equal(summary.limit.containers, 0);
  assert.equal(summary.limit.memoryMiB, 1024);
  assert.equal(summary.reserved.containers, 2);
  assert.equal(summary.reserved.memoryMiB, 512);
  assert.equal(summary.active.containers, 1);
  assert.equal(summary.active.memoryMiB, 256);
  assert.equal(summary.hostMemory.memAvailableMiB, 1200);

  // Test update-resources endpoint
  const secret = 's'.repeat(40);
  const env = {
    NODE_ENV: 'test',
    NP_STORAGE: 'postgres',
    NP_INSTALLER_ENABLED: 'true',
    NP_INSTALLER_INCOMING: join(dir, 'incoming'),
    NP_PUBLIC_ORIGIN: 'https://ailab.example.com',
    NP_SESSION_SECRET: secret,
    NP_ADMIN_PASSWORD_HASH: passwordHash('StrongPass123!'),
    NP_HOST_PROFILE: 'lite-2c2g',
  };
  const store = localStore(join(dir, 'catalog.json'));
  await store.transact((s) => {
    s.apps.push(...state.apps);
    return { value: true };
  });
  const adminToken = signSession(
    { id: 'root', name: 'admin', role: 'admin', rev: (await store.read(), 'x') },
    secret
  );
  // Obtain valid session via platform login
  const loginRes = await platformHandler(
    new Request('https://ailab.example.com/api/platform', {
      method: 'POST',
      headers: { origin: 'https://ailab.example.com', 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'login', input: { name: 'admin', password: 'StrongPass123!' } }),
    }),
    store,
    env
  );
  assert.equal(loginRes.status, 200);
  const cookie = loginRes.headers.get('set-cookie').split(';')[0];
  assert.ok(adminToken);

  const badRes = await installerHandler(
    new Request('https://ailab.example.com/api/installer', {
      method: 'POST',
      headers: {
        cookie,
        origin: 'https://ailab.example.com',
        'x-installer-action': 'update-resources',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ id: 'app.ailab.alpha', memory: 1024, cpu: 0.5 }),
    }),
    store,
    env,
    { statfsImpl: async () => ({ bavail: 10000000, bsize: 4096 }) }
  );
  assert.equal(badRes.status, 400);
  assert.equal((await badRes.json()).error, 'RESOURCE_LIMIT_INVALID');

  const okRes = await installerHandler(
    new Request('https://ailab.example.com/api/installer', {
      method: 'POST',
      headers: {
        cookie,
        origin: 'https://ailab.example.com',
        'x-installer-action': 'update-resources',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ id: 'app.ailab.alpha', memory: 384, cpu: 0.5 }),
    }),
    store,
    env,
    { statfsImpl: async () => ({ bavail: 10000000, bsize: 4096 }) }
  );
  assert.equal(okRes.status, 200);
  const job = await okRes.json();
  assert.equal(job.operation, 'update-resources');
  assert.equal(job.memory, 384);
  assert.equal(job.cpu, 0.5);
});

test('v1.0.0 Phase 1: portal visibility (public/authenticated/managers) and audit pagination/filtering work end-to-end', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'ailab-vis-v1-'));
  t.after(() => rm(dir, { recursive: true, force: true }));

  const env = {
    NODE_ENV: 'test',
    NP_PUBLIC_ORIGIN: 'https://ailab.example.com',
    NP_SESSION_SECRET: 's'.repeat(40),
    NP_ADMIN_PASSWORD_HASH: passwordHash('StrongPass123!'),
  };
  const store = localStore(join(dir, 'catalog.json'));

  const loginAs = async (name, password) => {
    const res = await platformHandler(
      new Request('https://ailab.example.com/api/platform', {
        method: 'POST',
        headers: { origin: env.NP_PUBLIC_ORIGIN, 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'login', input: { name, password } }),
      }),
      store,
      env
    );
    assert.equal(res.status, 200);
    return res.headers.get('set-cookie').split(';')[0];
  };

  const adminCookie = await loginAs('admin', 'StrongPass123!');
  const post = async (action, input) => {
    const r = await platformHandler(
      new Request('https://ailab.example.com/api/platform', {
        method: 'POST',
        headers: { cookie: adminCookie, origin: env.NP_PUBLIC_ORIGIN, 'content-type': 'application/json' },
        body: JSON.stringify({ action, input }),
      }),
      store,
      env
    );
    assert.equal(r.status, 200, await r.text());
  };

  await post('user-add', { name: 'viewer1', password: 'ViewerPass123!', role: 'viewer' });
  const viewerCookie = await loginAs('viewer1', 'ViewerPass123!');

  for (const [slug, vis] of [
    ['pub-app', 'public'],
    ['auth-app', 'authenticated'],
    ['mgr-app', 'managers'],
  ]) {
    await post('register', {
      name: slug,
      description: 'desc',
      category: '其他',
      url: `https://${slug}.example.com/`,
      version: '1.0.0',
    });
    const st = await store.read();
    const id = st.apps.find((a) => a.name === slug).id;
    await post('visibility', { id, visible: true, visibility: vis });
  }

  // Anonymous visitor sees only public app
  const anonJson = await (await platformHandler(new Request('https://ailab.example.com/api/platform'), store, env)).json();
  assert.deepEqual(
    anonJson.apps.map((a) => a.name),
    ['pub-app']
  );

  // Logged-in viewer sees public + authenticated
  const viewerJson = await (
    await platformHandler(
      new Request('https://ailab.example.com/api/platform', { headers: { cookie: viewerCookie } }),
      store,
      env
    )
  ).json();
  assert.deepEqual(
    viewerJson.apps.map((a) => a.name).sort(),
    ['auth-app', 'pub-app']
  );

  // Admin sees all 3 in publicApps
  const adminJson = await (
    await platformHandler(
      new Request('https://ailab.example.com/api/platform', { headers: { cookie: adminCookie } }),
      store,
      env
    )
  ).json();
  assert.deepEqual(
    adminJson.publicApps.map((a) => a.name).sort(),
    ['auth-app', 'mgr-app', 'pub-app']
  );

  // Direct publicApps() unit sanity
  assert.equal(publicApps(await store.read(), null).length, 1);

  // Audit pagination & filter
  const auditForbidden = await platformHandler(
    new Request('https://ailab.example.com/api/platform?auditOnly=1', { headers: { cookie: viewerCookie } }),
    store,
    env
  );
  assert.equal(auditForbidden.status, 403);

  const page1 = await (
    await platformHandler(
      new Request('https://ailab.example.com/api/platform?auditOnly=1&limit=2&offset=0&action=visibility', {
        headers: { cookie: adminCookie },
      }),
      store,
      env
    )
  ).json();
  assert.equal(page1.auditPage.total, 3);
  assert.equal(page1.auditPage.items.length, 2);
  assert.ok(page1.auditPage.items.every((e) => e.action === 'visibility'));

  const page2 = await (
    await platformHandler(
      new Request('https://ailab.example.com/api/platform?auditOnly=1&limit=2&offset=2&action=visibility', {
        headers: { cookie: adminCookie },
      }),
      store,
      env
    )
  ).json();
  assert.equal(page2.auditPage.total, 3);
  assert.equal(page2.auditPage.items.length, 1);
});
