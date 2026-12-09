import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { buildAppZip, inspectAppZip, normalizePluginIcon } from '../../packages/contracts/app-zip.mjs';
import { releaseDescriptor, checkReleaseBinding, marketPlan } from '../../packages/contracts/marketplace.mjs';
import { specFrom, nativeArgs, assertNative } from '../../services/selfhost-worker/installer-engine.mjs';
import {
  IDENTITY_TARGET,
  identityPath,
  provisionAppIdentity,
  removeIdentityFile,
} from '../../services/selfhost-worker/app-identity-manager.mjs';
import { mutate, publicApps } from '../../apps/platform-web/lib/catalog.mjs';
import { readPublicDirectory, safeAppIcon } from '../../apps/platform-web/lib/public-directory.mjs';
import { initPlugin, packPlugin, generateReleaseDescriptor } from '../../scripts/ailab.mjs';

const approvedImage = 'ghcr.io/xavier9802/ailab-node22-v1@sha256:' + '2'.repeat(64);
const policy = {
  enableNativeV5: true,
  allowAdminUnsignedStateful: true,
  runtimes: { 'ailab-node22-v1': approvedImage },
};

async function createNextPluginDir(dir, ailabJson) {
  await mkdir(join(dir, '.next', 'standalone', '.next'), { recursive: true });
  await mkdir(join(dir, '.next', 'standalone', 'node_modules', 'next'), { recursive: true });
  await mkdir(join(dir, '.next', 'static'), { recursive: true });
  await writeFile(join(dir, '.next', 'standalone', 'server.js'), 'console.log("ok");\n');
  await writeFile(join(dir, '.next', 'standalone', '.next', 'BUILD_ID'), 'build-m2');
  await writeFile(
    join(dir, '.next', 'standalone', 'node_modules', 'next', 'package.json'),
    JSON.stringify({ name: 'next', version: '16.0.0' })
  );
  await writeFile(join(dir, '.next', 'static', 'app.js'), 'console.log("static");\n');
  await writeFile(join(dir, 'ailab.json'), JSON.stringify(ailabJson, null, 2));
}

test('capabilities.auth propagates through Plugin ZIP 2.0, nativeArgs, assertNative, and provisionAppIdentity', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'ailab-m2-auth-'));
  try {
    const projectDir = join(dir, 'proj');
    await createNextPluginDir(projectDir, {
      slug: 'sso-demo',
      name: 'SSO Demo',
      version: '1.0.0',
      icon: 'shield',
      capabilities: { auth: true },
    });

    const packed = await packPlugin(projectDir, { skipBuild: true });
    const info = await inspectAppZip(packed.output);
    assert.equal(info.index.manifest.auth, true);
    assert.equal(info.index.manifest.icon, 'shield');

    const spec = specFrom(info, policy);
    assert.equal(spec.auth, true);
    assert.equal(spec.icon, 'shield');

    const hostRoot = '/opt/next-platform/runtime/installer';
    const args = nativeArgs(spec, 'inst-1', hostRoot);
    assert.ok(args.includes(`type=bind,src=${identityPath(spec, hostRoot)},dst=${IDENTITY_TARGET},readonly`));
    assert.ok(args.includes(`AILAB_AUTH_FILE=${IDENTITY_TARGET}`));

    // Provision identity credentials atomically and verify reuse on upgrade
    const state = { apps: [] };
    const createdAt = '2026-12-09T08:00:00.000Z';
    const first = await provisionAppIdentity(state, spec, {
      appCreatedAt: createdAt,
      origin: 'https://ailab.example.com',
      root: dir,
      chownFn: null,
    });
    assert.equal(first.reused, false);
    assert.equal(first.callback, 'https://ailab.example.com/apps/sso-demo/api/ailab/callback');
    assert.equal(state.identity.clients.length, 1);
    assert.equal(state.identity.grants.length, 1);
    assert.equal(state.identity.grants[0].userId, 'root');
    assert.equal(state.identity.grants[0].role, 'manager');

    const cred = JSON.parse(await readFile(first.path, 'utf8'));
    assert.equal(cred.clientId, first.clientId);
    assert.equal(cred.issuer, 'https://ailab.example.com');
    assert.equal(cred.internalIssuer, 'http://core:3000');
    assert.equal(cred.tokenUrl, 'http://core:3000/api/identity/token');
    assert.ok(cred.clientSecret.length >= 32);

    // Second call (upgrade) reuses existing secret file cleanly
    const second = await provisionAppIdentity(state, spec, {
      appCreatedAt: createdAt,
      origin: 'https://ailab.example.com',
      root: dir,
      chownFn: null,
    });
    assert.equal(second.reused, true);
    assert.equal(second.clientId, first.clientId);

    // assertNative checks exact mount count including /run/ailab-auth/client.json
    const fakeContainer = {
      Config: {
        Image: spec.image,
        User: '1000:1000',
        WorkingDir: '/app',
        Entrypoint: ['node'],
        Cmd: ['/app/server.js'],
        Labels: {
          'np.managed': '1',
          'np.instance': 'inst-1',
          'np.app': spec.appId,
          'np.version': spec.version,
          'np.manifest': spec.manifestDigest,
        },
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
        { Type: 'bind', Source: `${hostRoot}/releases/${spec.slug}/${spec.version}/payload`, Destination: '/app', RW: false },
        { Type: 'bind', Source: identityPath(spec, hostRoot), Destination: IDENTITY_TARGET, RW: false },
      ],
    };
    assert.doesNotThrow(() => assertNative(fakeContainer, spec, 'inst-1', hostRoot));

    // Missing auth mount fails assertNative
    fakeContainer.Mounts.pop();
    assert.throws(() => assertNative(fakeContainer, spec, 'inst-1', hostRoot), /CONTAINER_OWNERSHIP_MISMATCH/);

    // removeIdentityFile deletes credential file cleanly
    await removeIdentityFile(spec.appId, dir);
    await assert.rejects(() => stat(first.path), { code: 'ENOENT' });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('initPlugin --with-auth scaffolds capabilities.auth and PKCE SSO routes', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'ailab-m2-init-auth-'));
  try {
    const target = join(dir, 'my-sso-app');
    const res = await initPlugin('my-sso-app', { dir: target, withAuth: true });
    assert.equal(res.manifest.capabilities.auth, true);
    const libSrc = await readFile(join(target, 'lib', 'ailab-auth.ts'), 'utf8');
    assert.match(libSrc, /\/run\/ailab-auth\/client\.json/);
    const loginSrc = await readFile(join(target, 'app', 'api', 'ailab', 'login', 'route.ts'), 'utf8');
    assert.match(loginSrc, /createPkcePair/);
    const cbSrc = await readFile(join(target, 'app', 'api', 'ailab', 'callback', 'route.ts'), 'utf8');
    assert.match(cbSrc, /client\.tokenUrl/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('plugin icon validation, catalog edit/register, and public directory projection', () => {
  assert.equal(normalizePluginIcon('compass'), 'compass');
  assert.equal(normalizePluginIcon('🧭'), '🧭');
  assert.equal(normalizePluginIcon('/icon.svg'), '/icon.svg');
  assert.throws(() => normalizePluginIcon('javascript:alert(1)'), /APP_ICON_INVALID/);
  assert.throws(() => normalizePluginIcon('https://evil.example/a.svg'), /APP_ICON_INVALID/);
  assert.throws(() => normalizePluginIcon('<svg>'), /APP_ICON_INVALID/);

  assert.equal(safeAppIcon('bot'), 'bot');
  assert.equal(safeAppIcon('javascript:1'), null);

  const user = { id: 'root', name: 'admin', role: 'admin' };
  const state = { apps: [], users: [], jobs: [], audit: [] };
  mutate(
    state,
    'register',
    {
      name: 'Portal Tool',
      category: '开发工具',
      url: 'https://tool.example.com/',
      version: '1.0.0',
      icon: '🧭',
    },
    user
  );
  state.apps[0].visible = true;
  const pub = publicApps(state);
  assert.equal(pub[0].icon, '🧭');
  const dirRows = readPublicDirectory({ publicApps: pub });
  assert.equal(dirRows[0].icon, '🧭');

  mutate(state, 'edit', { id: state.apps[0].id, name: 'Portal Tool', category: '开发工具', url: 'https://tool.example.com/', icon: '' }, user);
  assert.equal(state.apps[0].icon, undefined);
  assert.equal(Object.hasOwn(publicApps(state)[0], 'icon'), false);
});

test('Plugin ZIP 2.0 team marketplace descriptor generation, validation, and release binding', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'ailab-m2-market-'));
  try {
    const projectDir = join(dir, 'team-plugin');
    await createNextPluginDir(projectDir, {
      slug: 'team-hub',
      name: 'Team Hub',
      version: '1.1.0',
      description: 'Internal team plugin',
    });

    const packed = await packPlugin(projectDir, { skipBuild: true });
    const outFile = join(dir, 'ailab-release.json');
    const { descriptor } = await generateReleaseDescriptor(packed.output, {
      repository: 'acme/team-hub',
      out: outFile,
    });
    assert.equal(descriptor.format, 2);
    assert.equal(descriptor.asset, 'team-hub-1.1.0.zip');
    assert.equal(descriptor.keyId, 'admin-upload');
    assert.equal(descriptor.tag, 'v1.1.0');

    const persisted = releaseDescriptor(JSON.parse(await readFile(outFile, 'utf8')));
    assert.deepEqual(persisted, descriptor);

    const info = await inspectAppZip(packed.output);
    assert.equal(checkReleaseBinding(descriptor, info), true);

    // Tampered sha256 or manifestDigest fails binding check
    assert.throws(
      () => checkReleaseBinding({ ...descriptor, sha256: 'f'.repeat(64) }, info),
      /MARKET_SIGNED_INDEX_MISMATCH/
    );
    assert.throws(
      () => checkReleaseBinding({ ...descriptor, manifestDigest: 'e'.repeat(64) }, info),
      /MARKET_SIGNED_INDEX_MISMATCH/
    );

    // Format 1 still rejects .zip asset
    assert.throws(
      () => releaseDescriptor({ ...descriptor, format: 1 }),
      /MARKET_DESCRIPTOR_INVALID/
    );

    // marketPlan computes install vs upgrade cleanly for format 2
    assert.deepEqual(marketPlan({ apps: [] }, descriptor), { operation: 'install' });
    const upgradePlan = marketPlan(
      {
        apps: [
          {
            id: descriptor.appId,
            version: '1.0.0',
            releaseArchive: 'prev-archive',
            managed: { status: 'RUNNING' },
            installer: { kind: 'native', keyId: 'admin-upload', manifestDigest: '1'.repeat(64) },
          },
        ],
      },
      descriptor
    );
    assert.equal(upgradePlan.operation, 'upgrade');
    assert.equal(upgradePlan.baselineVersion, '1.0.0');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
