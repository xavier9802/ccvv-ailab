import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateRawSync, crc32 as zlibCrc32 } from 'node:zlib';
import { webcrypto, generateKeyPairSync } from 'node:crypto';
import { buildAppZip, inspectAppZip, extractAppZip } from '../../packages/contracts/app-zip.mjs';
import { PLATFORM_VERSION } from '../../packages/contracts/version.mjs';
import { specFrom, requireNativeV5Policy } from '../../services/selfhost-worker/installer-engine.mjs';
import { writeConfigAtomically } from '../../services/selfhost-worker/app-config-manager.mjs';
import { ensureDirectoryStorage, checkStorage } from '../../services/selfhost-worker/app-storage-manager.mjs';
import { sameRelease, compatibleReplacement } from '../../services/selfhost-worker/release-engine.mjs';
import { configPublicInfo, decryptApplicationConfiguration } from '../../services/selfhost-worker/config-ingress.mjs';
import {
  inspectUploadPreview,
  packageConfigurationPreview,
  encryptApplicationConfiguration,
} from '../../apps/platform-web/lib/config-envelope-browser.mjs';
import { VERSION as CATALOG_VERSION, bootstrap, signSession, initial, mutate } from '../../apps/platform-web/lib/catalog.mjs';
import { adminEntry } from '../../packages/contracts/routing.mjs';
import { installerHandler } from '../../apps/platform-web/lib/installer.mjs';
import { initPlugin, packPlugin, commandSpec, buildDockerBuildArgs } from '../../scripts/ailab.mjs';

const digest = '1'.repeat(64);
const approvedImage = 'ghcr.io/xavier9802/ailab-node22-v1@sha256:' + '2'.repeat(64);

const manifest = {
  format: 1,
  id: 'com.example.demo',
  slug: 'demo',
  version: '1.0.0',
  name: 'Demo',
  description: 'ZIP fixture',
  kind: 'native',
  basePath: '/apps/demo',
  platform: '0.7.x',
  runtime: 'ailab-node22-v1',
  runtimeDigest: digest,
  entrypoint: 'server.js',
  arch: 'linux/amd64',
  memoryMiB: 256,
  cpu: 0.25,
  stateless: true,
  pwa: { manifest: '/apps/demo/manifest.webmanifest', serviceWorker: '/apps/demo/sw.js' },
};

const sbom = {
  spdxVersion: 'SPDX-2.3',
  dataLicense: 'CC0-1.0',
  SPDXID: 'SPDXRef-DOCUMENT',
  name: 'demo-fixture',
  documentNamespace: 'https://example.invalid/spdx/demo',
  creationInfo: { creators: ['Tool: fixture'], created: '2026-12-08T00:00:00Z' },
  packages: [{ name: 'demo-fixture', SPDXID: 'SPDXRef-Package-demo' }],
};

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'ailab-app-zip-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const stage = join(root, 'stage');
  const payload = join(stage, 'payload');
  await mkdir(join(payload, '.next', 'static'), { recursive: true });
  await mkdir(join(payload, 'node_modules', 'next'), { recursive: true });
  await mkdir(join(payload, 'public'), { recursive: true });
  await mkdir(join(stage, 'licenses'), { recursive: true });
  await writeFile(join(payload, 'server.js'), 'console.log("demo")');
  await writeFile(join(payload, '.next', 'BUILD_ID'), 'build-1');
  await writeFile(join(payload, '.next', 'static', 'main.js'), 'window.demo=true');
  await writeFile(join(payload, 'node_modules', 'next', 'package.json'), JSON.stringify({ name: 'next', version: '16.0.0' }));
  await writeFile(
    join(payload, 'public', 'manifest.webmanifest'),
    JSON.stringify({
      name: 'Demo',
      id: '/apps/demo/',
      scope: '/apps/demo/',
      start_url: '/apps/demo/',
      display: 'standalone',
      icons: [{ src: '/apps/demo/icon.svg', sizes: 'any' }],
    })
  );
  await writeFile(join(payload, 'public', 'sw.js'), 'self.addEventListener("fetch",()=>{});');
  await writeFile(join(payload, 'public', 'icon.svg'), '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"></svg>');
  await writeFile(join(stage, 'licenses', 'NOTICE'), 'Reviewed fixture notice');
  await writeFile(join(stage, 'sbom.spdx.json'), JSON.stringify(sbom));
  return { root, stage };
}

async function minimalStage(t) {
  const root = await mkdtemp(join(tmpdir(), 'ailab-plugin-v2-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const stage = join(root, 'stage');
  const payload = join(stage, 'payload');
  await mkdir(join(payload, '.next', 'static'), { recursive: true });
  await mkdir(join(payload, 'node_modules', 'next'), { recursive: true });
  await writeFile(join(payload, 'server.js'), 'console.log("plugin")');
  await writeFile(join(payload, '.next', 'BUILD_ID'), 'build-2');
  await writeFile(join(payload, '.next', 'static', 'chunk.js'), 'window.plugin=true');
  await writeFile(join(payload, 'node_modules', 'next', 'package.json'), JSON.stringify({ name: 'next', version: '16.0.0' }));
  return { root, stage };
}

function buildStandardDeflatedZip(entries) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const { name, data } of entries) {
    const nameBuf = Buffer.from(name, 'utf8');
    const raw = Buffer.isBuffer(data) ? data : Buffer.from(data, 'utf8');
    const compressed = deflateRawSync(raw);
    const crc = zlibCrc32(raw) >>> 0;

    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4);
    lh.writeUInt16LE(0x800, 6);
    lh.writeUInt16LE(8, 8);
    lh.writeUInt32LE(crc, 14);
    lh.writeUInt32LE(compressed.length, 18);
    lh.writeUInt32LE(raw.length, 22);
    lh.writeUInt16LE(nameBuf.length, 26);

    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0);
    ch.writeUInt16LE(0x0314, 4);
    ch.writeUInt16LE(20, 6);
    ch.writeUInt16LE(0x800, 8);
    ch.writeUInt16LE(8, 10);
    ch.writeUInt32LE(crc, 16);
    ch.writeUInt32LE(compressed.length, 20);
    ch.writeUInt32LE(raw.length, 24);
    ch.writeUInt16LE(nameBuf.length, 28);
    ch.writeUInt32LE((0o100644 << 16) >>> 0, 38);
    ch.writeUInt32LE(offset, 42);

    locals.push(lh, nameBuf, compressed);
    centrals.push(ch, nameBuf);
    offset += lh.length + nameBuf.length + compressed.length;
  }
  const cdBuf = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cdBuf, eocd]);
}

// --- Legacy App ZIP 1.0 tests (must remain 100% compatible) ---

test('App ZIP packs, inspects and extracts a bounded standalone PWA', async (t) => {
  const { root, stage } = await fixture(t);
  const zip = join(root, 'demo.zip');
  const out = join(root, 'out');
  const packed = await buildAppZip({ stage, manifest, out: zip });
  assert.equal(packed.appId, manifest.id);
  const info = await inspectAppZip(zip);
  assert.equal(info.unsigned, true);
  assert.equal(info.formatVersion, 1);
  assert.equal(info.index.manifest.platform, '0.7.x');
  await extractAppZip(zip, info, out);
  assert.equal(await readFile(join(out, 'payload', 'server.js'), 'utf8'), 'console.log("demo")');
  assert.equal(await readFile(join(out, 'payload', 'public', 'sw.js'), 'utf8'), 'self.addEventListener("fetch",()=>{});');
});

test('App ZIP rejects traversal names before extraction', async (t) => {
  const { root, stage } = await fixture(t);
  const zip = join(root, 'bad.zip');
  await buildAppZip({ stage, manifest, out: zip });
  const bytes = await readFile(zip);
  const original = Buffer.from('payload/server.js');
  const bad = Buffer.from('payload/../foo.js');
  assert.equal(original.length, bad.length);
  let at = bytes.indexOf(original);
  assert.notEqual(at, -1);
  bytes.fill(bad, at, at + bad.length);
  at = bytes.indexOf(original, at + bad.length);
  assert.notEqual(at, -1);
  bytes.fill(bad, at, at + bad.length);
  await writeFile(zip, bytes);
  await assert.rejects(inspectAppZip(zip), /APP_ZIP_PATH_INVALID/);
});

test('App ZIP rejects corrupted payload bytes by CRC', async (t) => {
  const { root, stage } = await fixture(t);
  const zip = join(root, 'tampered.zip');
  await buildAppZip({ stage, manifest, out: zip });
  const info = await inspectAppZip(zip);
  const entry = info.entries.find((x) => x.name === 'payload/server.js');
  const bytes = await readFile(zip);
  const needle = Buffer.from('payload/server.js');
  assert.ok(entry);
  let at = bytes.indexOf(needle);
  assert.notEqual(at, -1);
  bytes.writeUInt32LE((entry.crc ^ 1) >>> 0, at - 16);
  at = bytes.indexOf(needle, at + needle.length);
  assert.notEqual(at, -1);
  bytes.writeUInt32LE((entry.crc ^ 1) >>> 0, at - 30);
  await writeFile(zip, bytes);
  const changed = await inspectAppZip(zip);
  await assert.rejects(extractAppZip(zip, changed, join(root, 'extract')), /APP_ZIP_CRC_MISMATCH/);
});

test('App ZIP refuses external symlinks in a build stage', async (t) => {
  const { root, stage } = await fixture(t);
  await symlink(tmpdir(), join(stage, 'payload', 'escape'));
  await assert.rejects(buildAppZip({ stage, manifest, out: join(root, 'symlink.zip') }), /APP_ZIP_SYMLINK_ESCAPE/);
});

test('App ZIP refuses missing runtime identity and non-SPDX evidence', async (t) => {
  const { root, stage } = await fixture(t);
  const bad = { ...manifest, runtimeDigest: '0'.repeat(64) };
  await assert.rejects(buildAppZip({ stage, manifest: bad, out: join(root, 'bad-manifest.zip') }), /APP_ZIP_MANIFEST_INVALID/);
  await writeFile(join(stage, 'sbom.spdx.json'), JSON.stringify({ spdxVersion: 'SPDX-2.3', packages: [] }));
  await assert.rejects(buildAppZip({ stage, manifest, out: join(root, 'bad-sbom.zip') }), /APP_ZIP_SPDX_INVALID/);
});

// --- V0.8.0 Plugin ZIP 2.0 tests ---

test('Plugin ZIP 2.0 packs with only 3 fields (no runtimeDigest, SBOM, licenses, or PWA) and auto-binds host runtime', async (t) => {
  const { root, stage } = await minimalStage(t);
  const zip = join(root, 'simple-plugin.zip');
  const packed = await buildAppZip({
    stage,
    manifest: { slug: 'quick-note', name: '快捷笔记', version: '1.0.0' },
    out: zip,
  });
  assert.equal(packed.formatVersion, 2);
  assert.equal(packed.appId, 'app.ailab.quick-note');

  const info = await inspectAppZip(zip);
  assert.equal(info.formatVersion, 2);
  assert.equal(info.unsigned, true);
  assert.equal(info.index.manifest.basePath, '/apps/quick-note');
  assert.equal(info.index.manifest.runtime, 'ailab-node22-v1');
  assert.equal(info.index.manifest.runtimeDigest, undefined);
  assert.equal(info.index.manifest.pwa, undefined);

  const policy = { enableNativeV5: true, runtimes: { 'ailab-node22-v1': approvedImage } };
  const spec = specFrom(info, policy);
  assert.equal(spec.image, approvedImage);
  assert.equal(spec.basePath, '/apps/quick-note');
  assert.equal(spec.memory, 256);
  assert.equal(spec.cpu, 0.25);

  const preview = await inspectUploadPreview(new Blob([await readFile(zip)]), webcrypto);
  assert.equal(preview.format, 'plugin-zip-v2');
  assert.equal(preview.app.slug, 'quick-note');
  assert.equal(preview.capabilities.database, false);
  assert.equal(preview.capabilities.storage, null);
  assert.equal(preview.capabilities.pwa, false);
});

test('Plugin ZIP 2.0 accepts standard deflated ZIP with ailab.json anywhere and friendly config preview/encryption', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'ailab-deflated-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const ailabJson = {
    slug: 'ai-helper',
    name: 'AI 助手',
    version: '1.2.0',
    config: [{ name: 'OPENAI_API_KEY', label: '模型密钥', description: '服务端调用密钥', required: true, secret: true }],
  };
  const zipBuf = buildStandardDeflatedZip([
    { name: 'payload/server.js', data: 'console.log("ok")' },
    { name: 'payload/.next/BUILD_ID', data: 'b1' },
    { name: 'payload/.next/static/app.js', data: '1' },
    { name: 'payload/node_modules/next/package.json', data: '{"name":"next"}' },
    { name: 'ailab.json', data: JSON.stringify(ailabJson) },
  ]);
  const zip = join(root, 'standard.zip');
  await writeFile(zip, zipBuf);

  const info = await inspectAppZip(zip);
  assert.equal(info.formatVersion, 2);
  assert.equal(info.configMeta.OPENAI_API_KEY.label, '模型密钥');
  assert.deepEqual(info.index.manifest.configuration, [{ name: 'OPENAI_API_KEY', required: true, secret: true }]);

  const blob = new Blob([zipBuf]);
  const preview = await inspectUploadPreview(blob, webcrypto);
  assert.equal(preview.format, 'plugin-zip-v2');
  assert.equal(preview.digest, info.manifestDigest);
  assert.equal(preview.configMeta.OPENAI_API_KEY.label, '模型密钥');

  const compatPreview = await packageConfigurationPreview(blob, webcrypto);
  assert.equal(compatPreview.digest, info.manifestDigest);

  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 3072 });
  const key = configPublicInfo(privateKey);
  const jobId = '12345678-1234-1234-1234-123456789012';
  const env = await encryptApplicationConfiguration({ OPENAI_API_KEY: 'sk-test' }, jobId, preview.digest, key, webcrypto);
  const spec = specFrom(info, { enableNativeV5: true, runtimes: { 'ailab-node22-v1': approvedImage } });
  assert.deepEqual(decryptApplicationConfiguration(env, jobId, spec, privateKey), { OPENAI_API_KEY: 'sk-test' });
});

test('Plugin ZIP 2.0 stateful capabilities require explicit host policy approval and admin consent', async (t) => {
  const { root, stage } = await minimalStage(t);
  const zip = join(root, 'stateful.zip');
  await buildAppZip({
    stage,
    manifest: {
      slug: 'crm-lite',
      name: '轻量 CRM',
      version: '1.0.0',
      capabilities: {
        storage: true,
        database: true,
        dbSchema: {
          migrations: [
            {
              revision: 1,
              operations: [
                {
                  kind: 'createTable',
                  table: 'contacts',
                  primaryKey: 'id',
                  columns: [
                    { name: 'id', type: 'uuid', nullable: false },
                    { name: 'name', type: 'text', nullable: false },
                  ],
                },
              ],
            },
          ],
        },
      },
    },
    out: zip,
  });

  const info = await inspectAppZip(zip);
  assert.equal(info.index.manifest.stateless, false);
  assert.equal(info.index.manifest.database, 'postgresql');
  assert.deepEqual(info.index.manifest.storage, { quotaMiB: 256, cache: true, dataVersion: '1' });

  const strictPolicy = { enableNativeV5: true, runtimes: { 'ailab-node22-v1': approvedImage } };
  assert.throws(() => specFrom(info, strictPolicy), /UNSIGNED_STATEFUL_NOT_APPROVED/);

  const approvedPolicy = { ...strictPolicy, allowAdminUnsignedStateful: true };
  const spec = specFrom(info, approvedPolicy);
  assert.equal(spec.database, 'postgresql');
  assert.equal(spec.readyPath, '/apps/crm-lite/api/ready');
  assert.equal(spec.storage.quotaMiB, 256);
  assert.equal(spec.dbSchema.migrations.length, 1);

  // Verify installer API persists approvedCapabilities and validates shape
  const incomingRoot = await mkdtemp(join(tmpdir(), 'ailab-cap-api-'));
  t.after(() => rm(incomingRoot, { recursive: true, force: true }));
  const env = {
    NP_INSTALLER_INCOMING: incomingRoot,
    NP_INSTALLER_ENABLED: 'true',
    NP_MANAGED_ENABLED: 'false',
    NP_STORAGE: 'postgres',
    NP_SESSION_SECRET: 'x'.repeat(48),
    NP_ADMIN_PASSWORD_HASH: 'placeholder',
    NP_PUBLIC_ORIGIN: 'https://example.com',
  };
  let state = initial();
  const store = {
    read: async () => structuredClone(state),
    transact: async (fn) => {
      const copy = structuredClone(state);
      const r = await fn(copy);
      state = copy;
      return r.value;
    },
  };
  const cookie = 'np_session=' + signSession(bootstrap(env), env.NP_SESSION_SECRET);
  const call = (action, body, extra = {}) =>
    installerHandler(
      new Request('https://example.com/api/installer', {
        method: 'POST',
        headers: { 'x-installer-action': action, origin: env.NP_PUBLIC_ORIGIN, cookie, ...extra },
        body: action === 'chunk' ? body : JSON.stringify(body),
      }),
      store,
      env,
      { statfsImpl: async () => ({ bavail: 20 * 1024 * 1024, bsize: 4096 }) }
    );

  const begun = await (await call('begin', { size: 16 })).json();
  await call('chunk', Buffer.alloc(16, 1), { 'x-upload-id': begun.id, 'x-offset': '0' });
  const badCap = await call('submit', { id: begun.id, trusted: true, approvedCapabilities: { root: true } });
  assert.equal(badCap.status, 400);
  const ok = await call('submit', {
    id: begun.id,
    trusted: true,
    approvedCapabilities: { database: true, storage: true },
  });
  assert.equal(ok.status, 200);
  const job = await ok.json();
  assert.deepEqual(job.approvedCapabilities, { database: true, storage: true });
});

test('ailab CLI init & pack work cross-platform, strip .env/.DS_Store, and detect non-Linux native binaries', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'ailab-cli-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const projectDir = join(root, 'invoice-app');

  const created = await initPlugin('invoice-app', {
    dir: projectDir,
    name: '发票工具',
    withDb: true,
    withStorage: true,
    withPwa: true,
  });
  assert.equal(created.basePath, '/apps/invoice-app');

  // Simulate `next build` standalone output + stray secrets/junk
  await mkdir(join(projectDir, '.next', 'standalone', '.next'), { recursive: true });
  await mkdir(join(projectDir, '.next', 'standalone', 'node_modules', 'next'), { recursive: true });
  await mkdir(join(projectDir, '.next', 'static', 'chunks'), { recursive: true });
  await writeFile(join(projectDir, '.next', 'standalone', 'server.js'), 'console.log("invoice")');
  await writeFile(join(projectDir, '.next', 'standalone', '.next', 'BUILD_ID'), 'build-cli');
  await writeFile(join(projectDir, '.next', 'standalone', 'node_modules', 'next', 'package.json'), '{"name":"next"}');
  await writeFile(join(projectDir, '.next', 'static', 'chunks', 'main.js'), 'window.ok=1');
  await writeFile(join(projectDir, '.next', 'standalone', '.env.local'), 'SECRET=should_not_leak');
  await writeFile(join(projectDir, 'public', '.DS_Store'), 'junk');

  const packed = await packPlugin(projectDir, { skipBuild: true });
  assert.equal(packed.formatVersion, 2);
  const info = await inspectAppZip(packed.output);
  assert.equal(info.index.manifest.slug, 'invoice-app');
  assert.equal(info.index.manifest.database, 'postgresql');
  assert.equal(info.index.manifest.storage.quotaMiB, 256);
  assert.ok(info.index.manifest.pwa);
  assert.ok(!info.entries.some((e) => e.name.includes('.env') || e.name.includes('.DS_Store')));

  // Drop a fake macOS Mach-O `.node` addon and verify pack blocks it with clear guidance
  const addonDir = join(projectDir, '.next', 'standalone', 'node_modules', 'fake-sharp');
  await mkdir(addonDir, { recursive: true });
  await writeFile(join(addonDir, 'binding.node'), Buffer.from([0xcf, 0xfa, 0xed, 0xfe, 0x00, 0x00]));
  await assert.rejects(packPlugin(projectDir, { skipBuild: true }), /AILAB_NON_LINUX_NATIVE_BINARY/);

  // Replace with a fake Linux ELF `.node` addon and verify pack succeeds
  await writeFile(join(addonDir, 'binding.node'), Buffer.from([0x7f, 0x45, 0x4c, 0x46, 0x02, 0x01]));
  const packedLinux = await packPlugin(projectDir, { skipBuild: true });
  assert.equal(packedLinux.formatVersion, 2);
});

test('platform version metadata is unified across root, web, worker, contracts, catalog, and ota-request', async () => {
  const rootPkg = JSON.parse(await readFile(new URL('../../package.json', import.meta.url), 'utf8'));
  const webPkg = JSON.parse(await readFile(new URL('../../apps/platform-web/package.json', import.meta.url), 'utf8'));
  const workerPkg = JSON.parse(await readFile(new URL('../../services/selfhost-worker/package.json', import.meta.url), 'utf8'));
  const otaReq = JSON.parse(await readFile(new URL('../../release/ota-request.json', import.meta.url), 'utf8'));
  assert.equal(PLATFORM_VERSION, '1.1.2');
  assert.equal(CATALOG_VERSION, PLATFORM_VERSION);
  assert.equal(rootPkg.version, PLATFORM_VERSION);
  assert.equal(webPkg.version, PLATFORM_VERSION);
  assert.equal(workerPkg.version, PLATFORM_VERSION);
  assert.equal(otaReq.version, PLATFORM_VERSION);
});

test('P0-1: Plugin ZIP 2.0 archive re-verification stays compatible after host runtime rotation via pinnedImage', async (t) => {
  const { root, stage } = await minimalStage(t);
  const zip = join(root, 'rotate-runtime.zip');
  await buildAppZip({ stage, manifest: { slug: 'rot-app', name: '轮换测试', version: '1.0.0' }, out: zip });
  const info = await inspectAppZip(zip);

  const oldImage = 'ghcr.io/xavier9802/ailab-node22-v1@sha256:' + 'a'.repeat(64);
  const newImage = 'ghcr.io/xavier9802/ailab-node22-v1@sha256:' + 'b'.repeat(64);
  const revokedImage = 'ghcr.io/xavier9802/ailab-node22-v1@sha256:' + 'c'.repeat(64);

  const initialSpec = specFrom(info, { enableNativeV5: true, runtimes: { 'ailab-node22-v1': oldImage } });
  assert.equal(initialSpec.image, oldImage);

  const rotatedPolicy = {
    enableNativeV5: true,
    runtimes: { 'ailab-node22-v1': newImage },
    runtimeHistory: { 'ailab-node22-v1': [oldImage] },
  };
  // Fresh install binds to latest host runtime
  assert.equal(specFrom(info, rotatedPolicy).image, newImage);
  // Re-verifying existing installed archive with pinnedImage preserves exact release spec
  const reverified = specFrom(info, rotatedPolicy, { pinnedImage: initialSpec.image });
  assert.equal(sameRelease(initialSpec, reverified), true);
  // Revoked image digest not in runtimes or runtimeHistory is rejected
  assert.throws(() => specFrom(info, rotatedPolicy, { pinnedImage: revokedImage }), /RUNTIME_NOT_APPROVED/);
});

test('P0-2 & P1-3: opt-in directory storage auto-provisions safely and schema-less DB plugin upgrades cleanly', async (t) => {
  const { root, stage } = await minimalStage(t);
  const zipV1 = join(root, 'stateful-v1.zip');
  const zipV2 = join(root, 'stateful-v2.zip');
  await buildAppZip({
    stage,
    manifest: { slug: 'wiki-box', name: 'Wiki', version: '1.0.0', capabilities: { database: true, storage: true } },
    out: zipV1,
  });
  await buildAppZip({
    stage,
    manifest: { slug: 'wiki-box', name: 'Wiki', version: '1.1.0', capabilities: { database: true, storage: true } },
    out: zipV2,
  });

  const policy = {
    enableNativeV5: true,
    allowAdminUnsignedStateful: true,
    allowAdminUnsignedStorageDirectory: true,
    runtimes: { 'ailab-node22-v1': approvedImage },
  };
  const s1 = specFrom(await inspectAppZip(zipV1), policy);
  const s2 = specFrom(await inspectAppZip(zipV2), policy);
  assert.equal(s1.storageMode, 'directory');
  assert.equal(s1.dbDataVersion, '1');
  assert.equal(compatibleReplacement(s1, s2, 'upgrade'), true);
  assert.equal(compatibleReplacement(s2, s1, 'rollback'), true);
  assert.throws(
    () => compatibleReplacement(s1, { ...s2, dbDataVersion: '2' }, 'upgrade'),
    /DATABASE_UPGRADE_UNSUPPORTED/
  );

  // Real directory-backed storage auto-provisioning and verification (deterministic disk check)
  const storageRoot = await mkdtemp(join(tmpdir(), 'ailab-dir-storage-'));
  t.after(() => rm(storageRoot, { recursive: true, force: true }));
  const realRoot = await (await import('node:fs/promises')).realpath(storageRoot);
  await assert.rejects(
    ensureDirectoryStorage(s1, realRoot, { statfsImpl: async () => ({ bavail: 1024, bsize: 4096 }) }),
    /HOST_DISK_LOW/
  );
  await ensureDirectoryStorage(s1, realRoot, {
    statfsImpl: async () => ({ bavail: 20 * 1024 * 1024, bsize: 4096 }),
  });
  await checkStorage(s1, realRoot);
});

test('P1-1: Windows commandSpec never runs docker through cmd.exe shell and preserves paths with spaces', () => {
  const winDocker = commandSpec('docker', ['run', '--rm'], { platform: 'win32' });
  assert.equal(winDocker.shell, false);
  const winNpm = commandSpec('npm', ['run', 'build'], { platform: 'win32' });
  assert.equal(winNpm.shell, true);
  const macNpm = commandSpec('npm', ['run', 'build'], { platform: 'darwin' });
  assert.equal(macNpm.shell, false);

  const args = buildDockerBuildArgs('/tmp/my plugin app', 'npm', { hasPackageLock: true });
  assert.ok(args.includes('npm ci && npm run build'));
  assert.ok(args.some((a) => a.endsWith('/my plugin app:/work')));
});

test('Zero-code blocker fixes: Plugin ZIP 2.0 skips legacy enableNativeV5 gate, atomic config overwrite avoids EEXIST, and --with-db ready route satisfies health identity contract', async (t) => {
  const { root, stage } = await minimalStage(t);
  const zip = join(root, 'plugin-v2-no-v5-flag.zip');
  await buildAppZip({
    stage,
    manifest: { slug: 'ready-demo', name: 'Ready Demo', version: '1.0.0' },
    out: zip,
  });
  const info = await inspectAppZip(zip);

  // 1. Plugin ZIP 2.0 passes requireNativeV5Policy even without legacy enableNativeV5 toggle
  assert.doesNotThrow(() => requireNativeV5Policy(info, {}));
  // Signed NPKG3 still requires enableNativeV5
  assert.throws(
    () => requireNativeV5Policy({ index: { format: 3, manifest: info.index.manifest } }, {}),
    /NATIVE_V5_HOST_READINESS_REQUIRED/
  );

  // 2. Repeated atomic config write on same target succeeds (reinstall after prior failure)
  const cfgDir = join(root, 'app-config');
  await mkdir(cfgDir, { recursive: true, mode: 0o700 });
  const cfgFile = join(cfgDir, 'a'.repeat(64) + '.json');
  await writeConfigAtomically(cfgDir, cfgFile, { API_KEY: 'first' }, { chownFn: null });
  await writeConfigAtomically(cfgDir, cfgFile, { API_KEY: 'second' }, { chownFn: null });
  assert.deepEqual(JSON.parse(await readFile(cfgFile, 'utf8')), { API_KEY: 'second' });

  // 3. initPlugin --with-db generates /api/ready matching docker.mjs health() identity fields
  const scaffoldDir = join(root, 'scaffold-ready');
  await initPlugin('ready-check', { dir: scaffoldDir, withDb: true });
  const readySrc = await readFile(join(scaffoldDir, 'app', 'api', 'ready', 'route.ts'), 'utf8');
  assert.match(readySrc, /status:\s*hasDb\s*\?\s*'ok'/);
  assert.match(readySrc, /AILAB_APP_ID/);
  assert.match(readySrc, /AILAB_APP_VERSION/);
  assert.match(readySrc, /AILAB_BASE_PATH/);
  assert.ok(readySrc.includes('await sql`select 1`'));
  assert.match(readySrc, /connect_timeout: 3/);
  assert.match(readySrc, /sql\.end/);
});

test('Module B: Plugin ZIP 2.0 adminPath resolves via adminEntry, installed plugin metadata edit preserves url/version, and DB plugin uninstall requires confirmDatabaseRetain', async (t) => {
  const { root, stage } = await minimalStage(t);
  const zip = join(root, 'with-admin-path.zip');
  await buildAppZip({
    stage,
    manifest: { slug: 'nav-hub', name: '导航中心', version: '1.0.0', adminPath: '/manage', capabilities: { database: true } },
    out: zip,
  });
  const info = await inspectAppZip(zip);
  assert.equal(info.index.manifest.adminPath, '/manage');

  // Invalid adminPath rejected
  await assert.rejects(
    buildAppZip({
      stage,
      manifest: { slug: 'nav-bad', name: 'Bad', version: '1.0.0', adminPath: '/manage/../etc' },
      out: join(root, 'bad-admin.zip'),
    }),
    /APP_ZIP_MANIFEST_INVALID/
  );

  const policy = {
    enableNativeV5: true,
    allowAdminUnsignedStateful: true,
    runtimes: { 'ailab-node22-v1': approvedImage },
  };
  const spec = specFrom(info, policy);
  assert.equal(spec.adminPath, '/manage');
  assert.equal(adminEntry({ installer: spec, managed: { status: 'RUNNING' } }), '/apps/nav-hub/manage');
  assert.equal(adminEntry({ installer: spec, managed: { status: 'STOPPED' } }), null);

  // Catalog edit on installer-managed plugin updates display metadata without mutating url/version
  const state = initial();
  const env = {
    NP_PUBLIC_ORIGIN: 'https://ailab.example',
    NP_SESSION_SECRET: 's'.repeat(48),
    NP_ADMIN_PASSWORD_HASH: 'hash',
    NP_INSTALLER_ENABLED: 'true',
    NP_MANAGED_ENABLED: 'false',
    NP_STORAGE: 'postgres',
    NP_INSTALLER_INCOMING: join(root, 'incoming'),
  };
  await mkdir(env.NP_INSTALLER_INCOMING, { recursive: true });
  state.apps.push({
    id: spec.appId,
    name: '导航中心',
    description: '旧简介',
    category: '其他',
    url: 'https://ailab.example/apps/nav-hub/',
    version: '1.0.0',
    visible: true,
    archived: false,
    managementMode: 'installed',
    releases: [],
    config: {},
    installer: spec,
    managed: { ...spec, status: 'RUNNING' },
    createdAt: new Date().toISOString(),
  });
  const adminUser = bootstrap(env);
  mutate(
    state,
    'edit',
    {
      id: spec.appId,
      name: '新导航中心',
      description: '更新后的简介',
      category: '办公效率',
      url: 'https://evil.example/',
      version: '9.9.9',
    },
    adminUser,
    env
  );
  assert.equal(state.apps[0].name, '新导航中心');
  assert.equal(state.apps[0].category, '办公效率');
  assert.equal(state.apps[0].description, '更新后的简介');
  assert.equal(state.apps[0].url, 'https://ailab.example/apps/nav-hub/');
  assert.equal(state.apps[0].version, '1.0.0');

  // Safe DB plugin uninstall: blocked without confirmDatabaseRetain, allowed with explicit confirmation
  const cookie = 'np_session=' + signSession(adminUser, env.NP_SESSION_SECRET);
  const store = {
    read: async () => state,
    transact: async (fn) => {
      const res = await fn(state);
      return res.value;
    },
  };
  const makeReq = (body) =>
    new Request('https://ailab.example/api/installer', {
      method: 'POST',
      headers: {
        cookie,
        origin: env.NP_PUBLIC_ORIGIN,
        'Content-Type': 'application/json',
        'X-Installer-Action': 'lifecycle',
      },
      body: JSON.stringify(body),
    });

  const denied = await installerHandler(makeReq({ id: spec.appId, operation: 'uninstall' }), store, env, {
    statfsImpl: async () => ({ bavail: 20 * 1024 * 1024, bsize: 4096 }),
  });
  assert.equal(denied.status, 409);

  const allowed = await installerHandler(
    makeReq({ id: spec.appId, operation: 'uninstall', confirmDatabaseRetain: true }),
    store,
    env,
    { statfsImpl: async () => ({ bavail: 20 * 1024 * 1024, bsize: 4096 }) }
  );
  assert.equal(allowed.status, 200);
  assert.equal(state.installerJob.operation, 'uninstall');
  assert.equal(state.installerJob.confirmDatabaseRetain, true);
});

test('v1.1.1: checkCapacity excludes stopped containers, allows 2C2G soft overcommit (2048 MiB / 2.4 CPU) guarded by live MemAvailable', async () => {
  const { checkCapacity, liteCapacityLimits } = await import('../../services/selfhost-worker/docker.mjs');
  const okDisk = { bavail: 10 * 1024 * 1024, bsize: 4096 };
  const okMem = 'MemTotal:       2097152 kB\nMemAvailable:   1048576 kB\n';
  const real2c2gMem = 'MemTotal:       2097152 kB\nMemAvailable:    962560 kB\n'; // ~940 MiB free
  const lowMem = 'MemTotal:       2097152 kB\nMemAvailable:    327680 kB\n'; // 320 MiB free
  const makeContainer = (memMiB, cpu, running = true) => ({
    State: { Running: running },
    HostConfig: { Memory: memMiB * 1048576, NanoCpus: Math.round(cpu * 1e9) },
  });

  // Default 2C2G limits: unlimited app count (0), 2048 MiB / 2.4 CPU soft limit ceiling, guarded by real MemAvailable
  const defaults = liteCapacityLimits({});
  assert.equal(defaults.maxApps, 0);
  assert.equal(defaults.maxInstalled, 0);
  assert.equal(defaults.maxMemoryMiB, 2048);
  assert.equal(defaults.maxCpu, 2.4);
  assert.equal(defaults.minFreeMiB, 192);

  // Real-world 2C2G case: 2 running apps summing 768 MiB / 0.75 CPU with 940 MiB MemAvailable -> 3rd 512 MiB app starts cleanly!
  await checkCapacity(
    { memory: 512, cpu: 0.5 },
    [makeContainer(512, 0.5, true), makeContainer(256, 0.25, true)],
    '/routes',
    { env: {}, meminfo: real2c2gMem, disk: okDisk }
  );

  // 4 running apps (384 MiB / 0.4 CPU each = 1536 MiB / 1.6 CPU) + 2 stopped apps: 5th 512 MiB app fits within 2048 MiB / 2.4 CPU
  const fourHeavy = [
    makeContainer(384, 0.4, true),
    makeContainer(384, 0.4, true),
    makeContainer(384, 0.4, true),
    makeContainer(384, 0.4, true),
    makeContainer(512, 0.5, false),
    makeContainer(512, 0.5, false),
  ];
  await checkCapacity({ memory: 512, cpu: 0.5 }, fourHeavy, '/routes', {
    env: {},
    meminfo: okMem,
    disk: okDisk,
  });

  // Pushing static limit sum past 2048 MiB rejects with LITE_CAPACITY_EXCEEDED
  await assert.rejects(
    checkCapacity({ memory: 512, cpu: 0.5 }, [...fourHeavy, makeContainer(256, 0.2, true)], '/routes', {
      env: {},
      meminfo: okMem,
      disk: okDisk,
    }),
    /LITE_CAPACITY_EXCEEDED/
  );

  // Explicit NP_LITE_MAX_APPS=4 env override still enforces hard count cap when operator opts in
  await assert.rejects(
    checkCapacity({ memory: 128, cpu: 0.2 }, fourHeavy, '/routes', {
      env: { NP_LITE_MAX_APPS: '4' },
      meminfo: okMem,
      disk: okDisk,
    }),
    /LITE_CAPACITY_EXCEEDED/
  );

  // Real host MemAvailable guard blocks OOM risk (320 MiB avail < 144 + 192 = 336 MiB)
  await assert.rejects(
    checkCapacity({ memory: 256, cpu: 0.25 }, [], '/routes', {
      env: {},
      meminfo: lowMem,
      disk: okDisk,
    }),
    /HOST_MEMORY_LOW/
  );

  // Shrinking memory of an already-running container (previousMemoryMiB=256 -> 192) succeeds even under lowMem
  await checkCapacity({ memory: 192, cpu: 0.25 }, [], '/routes', {
    env: {},
    meminfo: lowMem,
    disk: okDisk,
    previousMemoryMiB: 256,
  });

  // Environment variable override allows custom host tuning
  await checkCapacity({ memory: 256, cpu: 0.25 }, fourHeavy, '/routes', {
    env: { NP_LITE_MAX_APPS: '6', NP_LITE_MAX_MEMORY_MIB: '3072', NP_LITE_MAX_CPU: '3.0' },
    meminfo: okMem,
    disk: okDisk,
  });
});
