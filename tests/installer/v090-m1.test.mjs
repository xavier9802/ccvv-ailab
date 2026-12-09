import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, webcrypto } from 'node:crypto';
import { mkdtemp, mkdir, writeFile, readFile, rm, symlink, lstat, stat, realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { packPlugin } from '../../scripts/ailab.mjs';
import { adminEntry } from '../../packages/contracts/routing.mjs';
import { mutate, passwordHash, signSession } from '../../apps/platform-web/lib/catalog.mjs';
import { installerHandler } from '../../apps/platform-web/lib/installer.mjs';
import { encryptApplicationConfiguration } from '../../apps/platform-web/lib/config-envelope-browser.mjs';
import { inspectAppZip } from '../../packages/contracts/app-zip.mjs';
import { collectContainerDiagnostics, redactDiagnostics } from '../../services/selfhost-worker/app-diagnostics.mjs';
import { provisionDatabase, purgeDatabase, secretPath } from '../../services/selfhost-worker/database-provisioner.mjs';
import { ensureDirectoryStorage, purgeDirectoryStorage, storagePaths } from '../../services/selfhost-worker/app-storage-manager.mjs';
import {
  configPublicInfo,
  decryptApplicationConfiguration,
  extractPublicConfig,
} from '../../services/selfhost-worker/config-ingress.mjs';
import { sameRelease } from '../../services/selfhost-worker/release-engine.mjs';

function makeEnv(root) {
  return {
    NP_INSTALLER_ENABLED: 'true',
    NP_STORAGE: 'postgres',
    NP_SESSION_SECRET: 's'.repeat(48),
    NP_ADMIN_NAME: 'admin',
    NP_ADMIN_PASSWORD_HASH: passwordHash('StrongPass1234!'),
    NP_PUBLIC_ORIGIN: 'https://ailab.example.com',
    NP_INSTALLER_INCOMING: root,
  };
}

function makeStore(initial) {
  let state = structuredClone(initial);
  return {
    async read() {
      return structuredClone(state);
    },
    async transact(fn) {
      const draft = structuredClone(state);
      const res = await fn(draft);
      state = draft;
      return res.value;
    },
    snapshot() {
      return structuredClone(state);
    },
  };
}

function makeAuthReq(url, env, { method = 'GET', headers = {}, body } = {}) {
  const token = signSession({ id: 'root', rev: '0' }, env.NP_SESSION_SECRET);
  const h = new Headers({
    cookie: `np_session=${token}`,
    origin: env.NP_PUBLIC_ORIGIN,
    ...headers,
  });
  return new Request(url, {
    method,
    headers: h,
    body: body === undefined ? undefined : typeof body === 'string' || body instanceof Uint8Array ? body : JSON.stringify(body),
  });
}

test('packPlugin auto-detects /manage and /admin routes when ailab.json omits adminPath', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'ailab-m1-pack-'));
  try {
    await mkdir(join(dir, 'app', 'manage'), { recursive: true });
    await mkdir(join(dir, '.next', 'standalone', '.next'), { recursive: true });
    await mkdir(join(dir, '.next', 'standalone', 'node_modules', 'next'), { recursive: true });
    await mkdir(join(dir, '.next', 'static'), { recursive: true });
    await writeFile(join(dir, 'app', 'manage', 'page.tsx'), 'export default function Manage() { return null; }\n');
    await writeFile(join(dir, '.next', 'standalone', 'server.js'), 'console.log("ok");\n');
    await writeFile(join(dir, '.next', 'standalone', '.next', 'BUILD_ID'), 'build-m1');
    await writeFile(
      join(dir, '.next', 'standalone', 'node_modules', 'next', 'package.json'),
      JSON.stringify({ name: 'next', version: '16.0.0' })
    );
    await writeFile(join(dir, '.next', 'static', 'app.js'), 'console.log("static");\n');
    await writeFile(
      join(dir, 'ailab.json'),
      JSON.stringify({
        name: 'M1 Demo',
        slug: 'm1-demo',
        version: '1.0.0',
      })
    );

    const packed = await packPlugin(dir, { skipBuild: true });
    assert.equal(packed.adminPath, '/manage');

    const inspected = await inspectAppZip(packed.output);
    assert.equal(inspected.index.manifest.adminPath, '/manage');
    assert.equal(inspected.formatVersion, 2);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('catalog register/edit validates adminPath and routing adminEntry respects override', () => {
  const user = { id: 'root', name: 'admin', role: 'admin' };
  const state = {
    apps: [
      {
        id: 'app.ailab.demo',
        name: 'Demo',
        description: '',
        category: '其他',
        url: 'https://ailab.example.com/apps/demo/',
        version: '1.0.0',
        visible: true,
        archived: false,
        releases: [],
        config: {},
        managed: { status: 'RUNNING', basePath: '/apps/demo', frontend: '/' },
        installer: { kind: 'dynamic', basePath: '/apps/demo', adminPath: '/admin' },
      },
    ],
    jobs: [],
    users: [],
    audit: [],
  };

  assert.equal(adminEntry(state.apps[0]), '/apps/demo/admin');

  // Override installer adminPath with relative path
  mutate(state, 'edit', { id: 'app.ailab.demo', name: 'Demo', category: '其他', adminPath: '/manage' }, user);
  assert.equal(state.apps[0].adminPath, '/manage');
  assert.equal(adminEntry(state.apps[0]), '/apps/demo/manage');

  // Reject path traversal and full URL on installer app
  assert.throws(
    () => mutate(state, 'edit', { id: 'app.ailab.demo', name: 'Demo', category: '其他', adminPath: '../etc' }, user),
    /ADMIN_PATH_INVALID/
  );
  assert.throws(
    () =>
      mutate(
        state,
        'edit',
        { id: 'app.ailab.demo', name: 'Demo', category: '其他', adminPath: 'https://evil.example.com/admin' },
        user
      ),
    /ADMIN_PATH_INVALID/
  );

  // Clearing adminPath falls back to installer.adminPath
  mutate(state, 'edit', { id: 'app.ailab.demo', name: 'Demo', category: '其他', adminPath: '' }, user);
  assert.equal(state.apps[0].adminPath, undefined);
  assert.equal(adminEntry(state.apps[0]), '/apps/demo/admin');

  // Register external app with HTTPS adminPath
  mutate(
    state,
    'register',
    {
      name: 'External Tool',
      category: '开发工具',
      url: 'https://ext.example.com/',
      version: '1.0.0',
      adminPath: 'https://ext.example.com/console',
    },
    user
  );
  const ext = state.apps.find((a) => a.name === 'External Tool');
  assert.equal(ext.adminPath, 'https://ext.example.com/console');
  assert.equal(adminEntry(ext), 'https://ext.example.com/console');

  // Edit external app to relative adminPath
  mutate(
    state,
    'edit',
    {
      id: ext.id,
      name: 'External Tool',
      category: '开发工具',
      url: 'https://ext.example.com/',
      adminPath: '/manage',
    },
    user
  );
  assert.equal(adminEntry(ext), 'https://ext.example.com/manage');
});

test('redactDiagnostics scrubs credentials, bearer tokens, declared secrets, and truncates long logs', async () => {
  const raw = [
    'Connected to postgresql://ailab_u_abc:supersecretpass@db:5432/ailab_d_abc',
    'Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.abcdef123456',
    'API_KEY=sk-live-9999999999',
    'Explicit secret leaked: MY_EXACT_SECRET_VALUE_42',
  ].join('\n');

  const redacted = redactDiagnostics(raw, ['MY_EXACT_SECRET_VALUE_42']);
  assert.ok(!redacted.includes('supersecretpass'));
  assert.ok(!redacted.includes('eyJhbGciOiJIUzI1NiJ9.abcdef123456'));
  assert.ok(!redacted.includes('sk-live-9999999999'));
  assert.ok(!redacted.includes('MY_EXACT_SECRET_VALUE_42'));
  assert.ok(redacted.includes('postgresql://[REDACTED]@db:5432/ailab_d_abc'));

  // Truncate > 24 KiB keeping tail
  const huge = 'A'.repeat(30 * 1024) + 'TAIL_MARKER_END';
  const trimmed = redactDiagnostics(huge, []);
  assert.ok(trimmed.startsWith('...(truncated)...\n'));
  assert.ok(trimmed.endsWith('TAIL_MARKER_END'));

  // collectContainerDiagnostics with mocked docker call
  const calls = [];
  const diag = await collectContainerDiagnostics(
    { appId: 'app.ailab.demo', slug: 'demo' },
    {
      secrets: ['SECRET_TOKEN_XYZ'],
      call: async (args) => {
        calls.push(args[0]);
        if (args[0] === 'inspect') return { stdout: 'running\t2026-12-09T01:00:00Z\t2\n', stderr: '' };
        if (args[0] === 'stats') return { stdout: '1.25%\t64MiB / 256MiB\t25.00%\t14\n', stderr: '' };
        if (args[0] === 'logs') return { stdout: 'Boot ok SECRET_TOKEN_XYZ\n', stderr: '' };
        throw Error('UNEXPECTED');
      },
    }
  );
  assert.deepEqual(calls, ['inspect', 'stats', 'logs']);
  assert.equal(diag.containerStatus, 'running');
  assert.equal(diag.restartCount, 2);
  assert.deepEqual(diag.stats, {
    cpuPercent: '1.25%',
    memUsage: '64MiB / 256MiB',
    memPercent: '25.00%',
    pids: 14,
  });
  assert.ok(!diag.logs.includes('SECRET_TOKEN_XYZ'));
  assert.ok(diag.logs.includes('[REDACTED]'));

  // Missing container fallback
  const missing = await collectContainerDiagnostics(
    { appId: 'app.ailab.demo', slug: 'demo' },
    {
      call: async () => {
        throw Error('No such container');
      },
    }
  );
  assert.equal(missing.containerStatus, 'missing');
  assert.equal(missing.stats, null);
});

test('provisionDatabase reuseExisting and purgeDatabase work safely with deterministic identifiers', async () => {
  const root = await mkdtemp(join(tmpdir(), 'ailab-m1-db-'));
  const adminUrlFile = join(root, 'admin-url');
  await writeFile(adminUrlFile, 'postgresql://postgres:pw@db:5432/postgres\n');
  const env = {
    NP_DATABASE_PROVISIONING: 'true',
    NP_DB_ADMIN_URL_FILE: adminUrlFile,
  };
  const spec = { appId: 'app.ailab.reuse', database: 'postgresql' };

  try {
    // 1. Existing DB rejected when reuseExisting=false
    const fakeExistingSql = () => {
      const fn = async (strings) => {
        const q = strings.join('?');
        if (q.includes('aclexplode')) return [];
        if (q.includes('UNION ALL')) return [{ '?column?': 1 }, { '?column?': 1 }];
        if (q.includes('JOIN pg_roles')) return [{ '?column?': 1 }];
        return [];
      };
      fn.unsafe = async () => [];
      fn.end = async () => {};
      return fn;
    };

    await assert.rejects(
      () => provisionDatabase(spec, { env, root, connect: fakeExistingSql, reuseExisting: false }),
      /DB_RESOURCE_EXISTS_REQUIRES_REVIEW/
    );

    // 2. Existing DB reused when reuseExisting=true, rotating password atomically
    const executed = [];
    const fakeReuseSql = () => {
      const fn = async (strings) => {
        const q = strings.join('?');
        if (q.includes('aclexplode')) return [];
        if (q.includes('UNION ALL')) return [{ '?column?': 1 }, { '?column?': 1 }];
        if (q.includes('JOIN pg_roles')) return [{ '?column?': 1 }];
        return [];
      };
      fn.unsafe = async (cmd) => {
        executed.push(cmd);
        return [];
      };
      fn.end = async () => {};
      return fn;
    };

    const reused = await provisionDatabase(spec, {
      env,
      root,
      connect: fakeReuseSql,
      reuseExisting: true,
      random: () => 'a'.repeat(64),
    });
    assert.equal(reused.reused, true);
    assert.ok(reused.database.startsWith('ailab_d_'));
    assert.ok(reused.role.startsWith('ailab_u_'));
    assert.ok(executed.some((c) => c.startsWith(`ALTER ROLE ${reused.role} WITH LOGIN PASSWORD '`)));
    const secretContent = await readFile(secretPath(spec, root), 'utf8');
    assert.ok(secretContent.includes(`postgresql://${reused.role}:${'a'.repeat(64)}@db:5432/${reused.database}`));

    // 3. purgeDatabase terminates backends, drops exact DB and role, and unlinks secret file
    const purgedSql = [];
    const fakePurgeSql = () => {
      const fn = async (strings, ...vals) => {
        purgedSql.push({ q: strings.join('?'), vals });
        return [];
      };
      fn.unsafe = async (cmd) => {
        purgedSql.push({ unsafe: cmd });
        return [];
      };
      fn.end = async () => {};
      return fn;
    };

    const purged = await purgeDatabase(spec.appId, { env, root, connect: fakePurgeSql });
    assert.equal(purged.purged, true);
    assert.equal(purged.database, reused.database);
    assert.equal(purged.role, reused.role);
    assert.ok(purgedSql.some((x) => x.unsafe === `DROP DATABASE IF EXISTS ${reused.database}`));
    assert.ok(purgedSql.some((x) => x.unsafe === `DROP ROLE IF EXISTS ${reused.role}`));
    await assert.rejects(() => stat(secretPath(spec, root)), { code: 'ENOENT' });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('purgeDirectoryStorage removes directory storage, rejects symlinks and mounted block volumes', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'ailab-m1-storage-')));
  const appId = 'app.ailab.storagetest';
  try {
    const spec = { appId, storageMode: 'directory', storage: { quotaMiB: 256, cache: true } };
    const paths = await ensureDirectoryStorage(spec, root, {
      statfsImpl: async () => ({ bavail: 20 * 1024 * 1024, bsize: 4096 }),
    });
    await writeFile(join(paths.data, 'sample.txt'), 'hello');

    // Reject separate block device (volume.dev !== parent.dev)
    await assert.rejects(
      () =>
        purgeDirectoryStorage(appId, root, {
          lstatImpl: async (p) => {
            const st = await lstat(p);
            return p === paths.volume
              ? Object.assign(Object.create(Object.getPrototypeOf(st)), st, { dev: st.dev + 1 })
              : st;
          },
        }),
      /APP_STORAGE_BLOCK_VOLUME_REQUIRES_OPERATOR/
    );

    // Normal directory purge succeeds
    const res = await purgeDirectoryStorage(appId, root);
    assert.equal(res.purged, true);
    await assert.rejects(() => lstat(paths.volume), { code: 'ENOENT' });

    // Symlink target is refused
    const outside = join(root, 'outside-target');
    await mkdir(outside, { recursive: true });
    await symlink(outside, paths.volume);
    await assert.rejects(() => purgeDirectoryStorage(appId, root), /APP_STORAGE_DIRECTORY_UNSAFE/);
    // Outside target must still exist
    assert.ok((await lstat(outside)).isDirectory());
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('extractPublicConfig hides secrets and decryptApplicationConfiguration preserves existing secrets on incremental rotation', async () => {
  const schema = [
    { name: 'APP_AI_MODEL', secret: false, required: true },
    { name: 'OPENAI_API_KEY', secret: true, required: true },
    { name: 'APP_ADMIN_SECRET', secret: true, required: false },
  ];
  const initialValues = {
    APP_AI_MODEL: 'gpt-4o-mini',
    OPENAI_API_KEY: 'sk-old-secret-1234',
    APP_ADMIN_SECRET: 'old-admin-secret',
  };

  const preview = extractPublicConfig(schema, initialValues);
  assert.deepEqual(preview.publicConfig, { APP_AI_MODEL: 'gpt-4o-mini' });
  assert.deepEqual(preview.configuredKeys, ['APP_AI_MODEL', 'OPENAI_API_KEY', 'APP_ADMIN_SECRET']);
  assert.equal(preview.publicConfig.OPENAI_API_KEY, undefined);
  assert.equal(preview.publicConfig.APP_ADMIN_SECRET, undefined);

  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 3072 });
  const key = configPublicInfo(privateKey);
  const jobId = '12345678-1234-1234-1234-123456789012';
  const spec = { manifestDigest: 'b'.repeat(64), configuration: schema };

  // Browser submits updated non-secret APP_AI_MODEL, leaves OPENAI_API_KEY blank (keep), updates APP_ADMIN_SECRET
  const patchPayload = { APP_AI_MODEL: 'gpt-4.1', OPENAI_API_KEY: '', APP_ADMIN_SECRET: 'new-admin-secret' };
  const envelope = await encryptApplicationConfiguration(patchPayload, jobId, spec.manifestDigest, key, webcrypto);
  const merged = decryptApplicationConfiguration(envelope, jobId, spec, privateKey, {
    existingValues: initialValues,
  });

  assert.deepEqual(merged, {
    APP_AI_MODEL: 'gpt-4.1',
    OPENAI_API_KEY: 'sk-old-secret-1234',
    APP_ADMIN_SECRET: 'new-admin-secret',
  });
});

test('installerHandler supports diagnostics, purge-retained, reuseRetainedData, and keepExistingSecrets', async () => {
  const root = await mkdtemp(join(tmpdir(), 'ailab-m1-api-'));
  const env = makeEnv(root);
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 3072 });
  const configKey = configPublicInfo(privateKey);
  const statfsOk = async () => ({ bavail: 20 * 1024 * 1024, bsize: 4096 });

  const baseState = {
    apps: [
      {
        id: 'app.ailab.running',
        name: 'Running App',
        description: '',
        category: '其他',
        url: 'https://ailab.example.com/apps/running/',
        version: '1.0.0',
        visible: true,
        archived: false,
        releases: [],
        config: {},
        adminPath: '/manage',
        publicConfig: { APP_MODEL: 'gpt-4o' },
        configuredKeys: ['APP_MODEL', 'OPENAI_API_KEY'],
        releaseArchive: { path: '/installer/releases/x.zip' },
        managed: { status: 'RUNNING', basePath: '/apps/running', memory: 256, cpu: 0.25 },
        installer: {
          kind: 'dynamic',
          basePath: '/apps/running',
          adminPath: '/admin',
          manifestDigest: 'c'.repeat(64),
          configuration: [
            { name: 'APP_MODEL', secret: false, required: true },
            { name: 'OPENAI_API_KEY', secret: true, required: true },
          ],
        },
      },
    ],
    retainedResources: [
      {
        appId: 'app.ailab.orphan',
        slug: 'orphan',
        name: 'Orphan App',
        uninstalledAt: '2026-12-09T00:00:00.000Z',
        database: { database: 'ailab_d_1234', role: 'ailab_u_1234' },
        storage: { mode: 'directory', quotaMiB: 256 },
      },
    ],
    installerConfigKey: configKey,
    installerDiagnostics: {
      appId: 'app.ailab.running',
      collectedAt: '2026-12-09T01:00:00.000Z',
      containerStatus: 'running',
      startedAt: '2026-12-09T00:30:00.000Z',
      restartCount: 0,
      stats: { cpuPercent: '0.5%', memUsage: '40MiB / 256MiB', memPercent: '15%', pids: 8 },
      logs: 'ready',
    },
    users: [],
    jobs: [],
    audit: [],
  };

  try {
    const store = makeStore(baseState);
    // Fix root session rev to match bootstrap(env).rev
    const getBootRev = () => {
      // Sign using real bootstrap rev from passwordHash
      return null;
    };
    void getBootRev;
    // Actually use a real admin user in store.users so rev matches cleanly
    const adminUser = {
      id: 'u-admin',
      name: 'tester',
      role: 'admin',
      rev: 'r1',
      password: env.NP_ADMIN_PASSWORD_HASH,
    };
    const stateWithAdmin = { ...baseState, users: [adminUser] };
    const s = makeStore(stateWithAdmin);
    const token = signSession(adminUser, env.NP_SESSION_SECRET);
    const callApi = async (method, action, body) => {
      const headers = {
        cookie: `np_session=${token}`,
        origin: env.NP_PUBLIC_ORIGIN,
      };
      if (action) headers['x-installer-action'] = action;
      const req = new Request('https://ailab.example.com/api/installer', {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const res = await installerHandler(req, s, env, { statfsImpl: statfsOk });
      return { status: res.status, body: await res.json() };
    };

    // 1. GET returns adminPath override, publicConfig, configuredKeys, retainedResources, diagnostics
    const getRes = await callApi('GET');
    assert.equal(getRes.status, 200);
    assert.equal(getRes.body.apps[0].adminPath, '/manage');
    assert.deepEqual(getRes.body.apps[0].publicConfig, { APP_MODEL: 'gpt-4o' });
    assert.deepEqual(getRes.body.apps[0].configuredKeys, ['APP_MODEL', 'OPENAI_API_KEY']);
    assert.equal(getRes.body.retainedResources.length, 1);
    assert.equal(getRes.body.diagnostics.appId, 'app.ailab.running');
    assert.equal(getRes.body.diagnosticPending, false);

    // 2. POST diagnostics queues installerDiagnosticRequest
    const diagRes = await callApi('POST', 'diagnostics', { appId: 'app.ailab.running' });
    assert.equal(diagRes.status, 200);
    assert.equal(diagRes.body.queued, true);
    assert.equal(s.snapshot().installerDiagnosticRequest.appId, 'app.ailab.running');

    // 3. POST purge-retained checks confirmation, installed conflict, and queues job
    const badConfirm = await callApi('POST', 'purge-retained', { appId: 'app.ailab.orphan', confirmAppId: 'wrong' });
    assert.equal(badConfirm.status, 409);
    assert.equal(badConfirm.body.error, 'PURGE_CONFIRMATION_REQUIRED');

    const installedConflict = await callApi('POST', 'purge-retained', {
      appId: 'app.ailab.running',
      confirmAppId: 'app.ailab.running',
    });
    assert.equal(installedConflict.status, 409);
    assert.equal(installedConflict.body.error, 'APP_STILL_INSTALLED');

    const purgeOk = await callApi('POST', 'purge-retained', {
      appId: 'app.ailab.orphan',
      confirmAppId: 'app.ailab.orphan',
    });
    assert.equal(purgeOk.status, 200);
    assert.equal(purgeOk.body.operation, 'purge-retained');
    assert.equal(purgeOk.body.status, 'QUEUED');

    // Clear active job and test rotate-submit with keepExistingSecrets
    await s.transact((draft) => {
      draft.installerJob.status = 'SUCCEEDED';
      return { value: null };
    });
    const rotBegin = await callApi('POST', 'rotate-begin', { appId: 'app.ailab.running' });
    assert.equal(rotBegin.status, 200);
    const rotEnv = await encryptApplicationConfiguration(
      { APP_MODEL: 'gpt-4.1', OPENAI_API_KEY: '' },
      rotBegin.body.id,
      'c'.repeat(64),
      configKey,
      webcrypto
    );
    const rotSubmit = await callApi('POST', 'rotate-submit', {
      id: rotBegin.body.id,
      configEnvelope: rotEnv,
      keepExistingSecrets: true,
    });
    assert.equal(rotSubmit.status, 200);
    assert.equal(s.snapshot().installerJob.keepExistingSecrets, true);
    assert.equal(s.snapshot().installerJob.status, 'QUEUED');

    // Clear active job and test submit with reuseRetainedData
    await s.transact((draft) => {
      draft.installerJob.status = 'SUCCEEDED';
      return { value: null };
    });
    const beginRes = await callApi('POST', 'begin', { size: 32, operation: 'install' });
    assert.equal(beginRes.status, 200);
    const chunkReq = new Request('https://ailab.example.com/api/installer', {
      method: 'POST',
      headers: {
        cookie: `np_session=${token}`,
        origin: env.NP_PUBLIC_ORIGIN,
        'x-installer-action': 'chunk',
        'x-upload-id': beginRes.body.id,
        'x-offset': '0',
      },
      body: new Uint8Array(32),
    });
    const chunkRes = await installerHandler(chunkReq, s, env, { statfsImpl: statfsOk });
    assert.equal(chunkRes.status, 200);

    const submitRes = await callApi('POST', 'submit', {
      id: beginRes.body.id,
      trusted: true,
      reuseRetainedData: true,
    });
    assert.equal(submitRes.status, 200);
    assert.equal(s.snapshot().installerJob.reuseRetainedData, true);
    assert.equal(s.snapshot().installerJob.status, 'QUEUED');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('sameRelease matches PostgreSQL JSONB length-then-lexicographical nested key reordering', () => {
  const simulatePgJsonb = (v) =>
    Array.isArray(v)
      ? v.map(simulatePgJsonb)
      : v && typeof v === 'object'
        ? Object.fromEntries(
            Object.keys(v)
              .sort((a, b) => a.length - b.length || (a < b ? -1 : a > b ? 1 : 0))
              .map((k) => [k, simulatePgJsonb(v[k])])
          )
        : v;

  const freshSpec = {
    appId: 'app.ailab.five-intranet-nav',
    version: '1.4.2',
    slug: 'five-intranet-nav',
    basePath: '/apps/five-intranet-nav',
    kind: 'native',
    configuration: [{ name: 'APP_ADMIN_PASSWORD', required: true, secret: true }],
    storage: { quotaMiB: 256, cache: true, dataVersion: '1' },
    storageMode: 'directory',
    database: 'postgresql',
    dbDataVersion: '1',
  };
  const fromPgJsonb = simulatePgJsonb(freshSpec);
  // Prove raw JSON.stringify differs due to JSONB key order
  assert.notEqual(JSON.stringify(freshSpec.storage), JSON.stringify(fromPgJsonb.storage));
  assert.notEqual(JSON.stringify(freshSpec.configuration), JSON.stringify(fromPgJsonb.configuration));
  // sameRelease must treat them as identical
  assert.equal(sameRelease(fromPgJsonb, freshSpec), true);
  // Real value changes must still fail
  assert.equal(sameRelease(fromPgJsonb, { ...freshSpec, version: '1.4.3' }), false);
  assert.equal(
    sameRelease(fromPgJsonb, { ...freshSpec, storage: { quotaMiB: 512, cache: true, dataVersion: '1' } }),
    false
  );
});
