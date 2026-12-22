import { open, readFile, writeFile, mkdir, rename, rm, stat, statfs, unlink, lstat } from 'node:fs/promises';
import { join } from 'node:path';
import { inspectPackage, extractPackage } from '../../packages/contracts/npkg2.mjs';
import { inspectAppZip, extractAppZip } from '../../packages/contracts/app-zip.mjs';
import { command, routeConfig, health, checkCapacity, containerName, ownerLabels } from './docker.mjs';
import { DB_NETWORK, secretPath, databaseIdentity } from './database-provisioner.mjs';
import { nativeLayout } from '../../packages/contracts/native-layout.mjs';
import { configurationSchema } from '../../packages/contracts/app-config.mjs';
import { storageSchema } from '../../packages/contracts/app-storage.mjs';
import { databaseSchema } from '../../packages/contracts/app-db-schema.mjs';
import { pwaProfile } from '../../packages/contracts/app-pwa.mjs';
import { canonicalEqual } from '../../packages/contracts/selfhost.mjs';
import { verifyPwa } from './app-pwa-check.mjs';
import { storagePaths, checkStorage, ensureDirectoryStorage } from './app-storage-manager.mjs';
import { configPath, configBootstrap, loadConfiguration, CONFIG_TARGET } from './app-config-manager.mjs';
import { identityPath, IDENTITY_TARGET } from './app-identity-manager.mjs';
import { aiCredentialPath, AI_TARGET } from './app-ai-manager.mjs';

const fail = (code) => {
  throw Error(code);
};

const ROOT = '/installer';
const RUNTIME_REF_RE = /^[-a-z0-9.]+(?::[0-9]+)?\/[a-z0-9._/-]+@sha256:[a-f0-9]{64}$/;

const exists = async (p) => {
  try {
    await stat(p);
    return true;
  } catch (e) {
    if (e.code === 'ENOENT') return false;
    throw e;
  }
};

export function validateHostRoot(hostRoot) {
  if (
    typeof hostRoot !== 'string' ||
    !/^\/[a-zA-Z0-9._/-]+$/.test(hostRoot) ||
    hostRoot.includes('//') ||
    hostRoot.split('/').some((seg) => seg === '..' || seg === '.')
  ) {
    fail('HOST_ROOT_INVALID');
  }
}

// Mount targets must be real directories inside the immutable package; never follow package symlinks.
export async function prepareNativeCache(payload, entrypoint) {
  const layout = nativeLayout(entrypoint);
  let cursor = payload;
  for (const component of ['', ...layout.cache.split('/')]) {
    if (component) cursor = join(cursor, component);
    try {
      const st = await lstat(cursor);
      if (!st.isDirectory() || st.isSymbolicLink()) fail('NATIVE_CACHE_PATH_UNSAFE');
    } catch (e) {
      if (e.code !== 'ENOENT' || !component) throw e;
      await mkdir(cursor, { mode: 0o755 });
      const st = await lstat(cursor);
      if (!st.isDirectory() || st.isSymbolicLink()) fail('NATIVE_CACHE_PATH_UNSAFE');
    }
  }
  return cursor;
}

export function requireNativeV5Policy(info, policy) {
  // Plugin ZIP 2.0 (ailab.json) natively uses the unified V5 layout without
  // requiring the legacy NPKG3 readiness toggle on pre-V0.8.0 hosts.
  if (info.unsigned && info.formatVersion === 2) return;
  const m = info.index.manifest;
  if (
    (info.index.format === 3 || (m.entrypoint !== undefined && m.entrypoint !== 'server.js')) &&
    policy?.enableNativeV5 !== true
  ) {
    fail('NATIVE_V5_HOST_READINESS_REQUIRED');
  }
}

export const releasePath = (s, root = ROOT) => join(root, 'releases', s.slug, s.version);

// Runtime rotation keeps every approved old digest pinned for existing releases.
// When digest is omitted (Plugin ZIP 2.0 auto-runtime), resolve directly to the host's
// current approved immutable runtime image reference.
export function approvedRuntime(policy, runtime, digest) {
  if (runtime !== 'ailab-node22-v1') fail('RUNTIME_NOT_APPROVED');

  if (digest === undefined || digest === null) {
    const current = policy?.runtimes?.[runtime];
    if (typeof current !== 'string' || !RUNTIME_REF_RE.test(current)) {
      fail('RUNTIME_NOT_APPROVED');
    }
    return current;
  }

  if (typeof digest !== 'string' || !/^[a-f0-9]{64}$/.test(digest)) {
    fail('RUNTIME_NOT_APPROVED');
  }
  const history = policy?.runtimeHistory?.[runtime] ?? [];
  if (!Array.isArray(history) || history.length > 8) fail('RUNTIME_POLICY_INVALID');
  const refs = [policy?.runtimes?.[runtime], ...history].filter(
    (v) => typeof v === 'string' && RUNTIME_REF_RE.test(v) && v.endsWith('@sha256:' + digest)
  );
  if (new Set(refs).size !== 1) fail('RUNTIME_NOT_APPROVED');
  return refs[0];
}

export function runtimeSpecApproved(policy, s) {
  try {
    return approvedRuntime(policy, 'ailab-node22-v1', s.image?.split('@sha256:')[1]) === s.image;
  } catch {
    return false;
  }
}

function unsignedStatefulAllowed(policy, capability) {
  if (policy?.allowAdminUnsignedStateful === true) return true;
  const adminUpload = policy?.adminUpload;
  if (!adminUpload || typeof adminUpload !== 'object') return false;
  return adminUpload[capability] === true;
}

export function specFrom(info, policy, { pinnedImage } = {}) {
  const m = info.index.manifest;
  const s = {
    appId: m.id,
    version: m.version,
    slug: m.slug,
    basePath: m.basePath,
    frontend: '/',
    kind: m.kind,
    manifestDigest: info.manifestDigest ?? info.packageDigest,
    keyId: info.keyId,
    healthPath: m.basePath + (m.kind === 'native' ? '/api/health' : '/ailab-health.json'),
    memory: m.memoryMiB ?? 0,
    cpu: m.cpu ?? 0,
  };

  if (info.unsigned) s.packageDigest = info.packageDigest;
  if (typeof m.adminPath === 'string') s.adminPath = m.adminPath;
  if (typeof m.icon === 'string') s.icon = m.icon;
  if (m.auth === true) s.auth = true;
  if (m.ai === true) s.ai = true;
  if (m.appData === true) s.appData = true;
  if (m.appFiles === true) s.appFiles = true;
  if (m.kind === 'static' && m.spa === true) s.spa = true;
  if (m.pwa !== undefined) s.pwa = pwaProfile(m.pwa, m.basePath);

  if (m.kind === 'native') {
    const requestedDigest =
      m.runtimeDigest ?? (typeof pinnedImage === 'string' ? pinnedImage.split('@sha256:')[1] : undefined);
    const ref = approvedRuntime(policy, m.runtime, requestedDigest);
    s.image = ref;
    if (info.index.format === 3) s.packageFormat = 3;
    if (info.index.format === 3 && m.configuration !== undefined) {
      s.configuration = configurationSchema(m.configuration);
    }

    if (info.index.format === 3 && m.storage !== undefined) {
      if (info.unsigned) {
        if (!unsignedStatefulAllowed(policy, 'allowStorage')) {
          fail('UNSIGNED_STATEFUL_NOT_APPROVED');
        }
        s.storage = storageSchema(m.storage);
        if (s.storage.dataVersion && !unsignedStatefulAllowed(policy, 'allowStatefulUpgrade')) {
          fail('UNSIGNED_STATEFUL_NOT_APPROVED');
        }
        if (policy?.allowAdminUnsignedStorageDirectory === true) {
          s.storageMode = 'directory';
        }
      } else {
        if (
          policy.keys?.filter((k) => k.id === info.keyId).length !== 1 ||
          !policy.keys?.some((k) => k.id === info.keyId && k.allowStorage === true)
        ) {
          fail('APP_STORAGE_PUBLISHER_NOT_APPROVED');
        }
        s.storage = storageSchema(m.storage);
        if (
          s.storage.dataVersion &&
          !policy.keys?.some((k) => k.id === info.keyId && k.allowStatefulUpgrade === true)
        ) {
          fail('APP_STATEFUL_UPGRADE_PUBLISHER_NOT_APPROVED');
        }
      }
    }

    if (m.entrypoint !== undefined) {
      s.entrypoint = nativeLayout(m.entrypoint).entrypoint;
    }

    if (m.database === 'postgresql') {
      if (info.unsigned) {
        if (!unsignedStatefulAllowed(policy, 'allowDatabase')) {
          fail('UNSIGNED_STATEFUL_NOT_APPROVED');
        }
        s.database = 'postgresql';
        s.readyPath = m.basePath + '/api/ready';
        if (m.dbSchema !== undefined) {
          if (info.index.format !== 3 || !unsignedStatefulAllowed(policy, 'allowDbSchema')) {
            fail('UNSIGNED_STATEFUL_NOT_APPROVED');
          }
          s.dbSchema = databaseSchema(m.dbSchema);
          if (s.dbSchema.dataVersion && !unsignedStatefulAllowed(policy, 'allowStatefulUpgrade')) {
            fail('UNSIGNED_STATEFUL_NOT_APPROVED');
          }
        } else if (m.dbDataVersion !== undefined) {
          if (!unsignedStatefulAllowed(policy, 'allowStatefulUpgrade')) {
            fail('UNSIGNED_STATEFUL_NOT_APPROVED');
          }
          s.dbDataVersion = m.dbDataVersion;
        }
      } else {
        if (
          policy.keys?.filter((k) => k.id === info.keyId).length !== 1 ||
          !policy.keys?.some((k) => k.id === info.keyId && k.allowDatabase === true)
        ) {
          fail('DATABASE_PUBLISHER_NOT_APPROVED');
        }
        s.database = 'postgresql';
        s.readyPath = m.basePath + '/api/ready';
        if (m.dbSchema !== undefined) {
          if (
            info.index.format !== 3 ||
            !policy.keys?.some((k) => k.id === info.keyId && k.allowDbSchema === true)
          ) {
            fail('APP_DB_SCHEMA_PUBLISHER_NOT_APPROVED');
          }
          s.dbSchema = databaseSchema(m.dbSchema);
          if (
            s.dbSchema.dataVersion &&
            !policy.keys?.some((k) => k.id === info.keyId && k.allowStatefulUpgrade === true)
          ) {
            fail('APP_STATEFUL_UPGRADE_PUBLISHER_NOT_APPROVED');
          }
        }
      }
    }
  }

  return s;
}

// Load the credential only inside Node; Docker inspect never contains the URL value.
export function databaseBootstrap(s) {
  const { database, role } = databaseIdentity(s.appId);
  const pattern = '^postgresql://' + role + ':[a-f0-9]{64}@db:5432/' + database + '$';
  const code =
    "import {readFileSync} from 'node:fs';" +
    "const url=readFileSync('/run/ailab-db-url','utf8').trim();" +
    'if(!new RegExp(' +
    JSON.stringify(pattern) +
    ").test(url))throw Error('AILAB_DATABASE_URL_INVALID');" +
    'process.env.DATABASE_URL=url;';
  return 'data:text/javascript;base64,' + Buffer.from(code).toString('base64');
}

export function nativeCommand(s) {
  return [
    ...(s.packageFormat === 3 && s.database === 'postgresql' ? ['--import', databaseBootstrap(s)] : []),
    ...(s.configuration ? ['--import', configBootstrap(s.configuration)] : []),
    '/app/' + nativeLayout(s.entrypoint).entrypoint,
  ];
}

export function nativeArgs(s, instance, hostRoot, opts = {}) {
  validateHostRoot(hostRoot);
  const source = join(hostRoot, 'releases', s.slug, s.version, 'payload');
  const layout = nativeLayout(s.entrypoint);
  const workdir = layout.root ? '/app/' + layout.root : '/app';
  const createOnly = opts.createOnly === true || s.database === 'postgresql';
  const swapMiB = Number.isInteger(opts.swapMiB) && opts.swapMiB > 0 ? opts.swapMiB : 0;
  const heapMiB = Math.max(96, Math.floor((Number(s.memory) || 256) * 0.68));
  const args = [
    ...(createOnly ? ['create'] : ['run', '--detach']),
    '--name',
    containerName(s),
    '--network',
    'next-platform-ingress',
    '--user',
    '1000:1000',
    '--init',
    '--read-only',
    '--tmpfs',
    '/tmp:rw,nosuid,noexec,size=32m',
    ...(s.storage?.cache ? [] : ['--tmpfs', `/app/${layout.cache}:rw,nosuid,noexec,size=32m,uid=1000,gid=1000`]),
    '--cap-drop',
    'ALL',
    '--security-opt',
    'no-new-privileges=true',
    '--pids-limit',
    '96',
    '--oom-score-adj',
    '300',
    '--memory',
    `${s.memory}m`,
    '--memory-swap',
    `${s.memory + swapMiB}m`,
    '--cpus',
    String(s.cpu),
    '--restart',
    'unless-stopped',
    '--log-driver',
    'json-file',
    '--log-opt',
    'max-size=5m',
    '--log-opt',
    'max-file=2',
    '--pull',
    'never',
    '--mount',
    `type=bind,src=${source},dst=/app,readonly`,
    '--workdir',
    workdir,
    '--env',
    'PORT=3000',
    '--env',
    'HOSTNAME=0.0.0.0',
    '--env',
    'NODE_ENV=production',
    '--env',
    `NODE_OPTIONS=--max-old-space-size=${heapMiB}`,
    '--entrypoint',
    'node',
  ];

  if (s.database === 'postgresql') {
    args.push(
      '--mount',
      `type=bind,src=${secretPath(s, hostRoot)},dst=/run/ailab-db-url,readonly`,
      '--env',
      'DATABASE_URL_FILE=/run/ailab-db-url',
      '--env',
      'APP_DATABASE_MODE=postgres'
    );
  }

  if (s.storage) {
    const p = storagePaths(s, hostRoot);
    args.push('--mount', `type=bind,src=${p.data},dst=/data,bind-recursive=disabled`, '--env', 'APP_DATA_DIR=/data');
    if (s.storage.cache) {
      args.push('--mount', `type=bind,src=${p.cache},dst=/app/${layout.cache},bind-recursive=disabled`);
    }
  }

  if (s.packageFormat === 3 || s.entrypoint !== undefined || s.configuration || s.storage) {
    args.push(
      '--env',
      'AILAB_APP_ID=' + s.appId,
      '--env',
      'AILAB_APP_VERSION=' + s.version,
      '--env',
      'AILAB_BASE_PATH=' + s.basePath,
      '--env',
      'AILAB_CACHE_NAMESPACE=' + s.manifestDigest
    );
    if (s.storage?.cache) {
      args.push('--env', 'AILAB_INCREMENTAL_CACHE_DIR=/app/' + layout.cache + '/incremental');
    }
  }

  if (s.configuration) {
    args.push('--mount', `type=bind,src=${configPath(s, hostRoot)},dst=${CONFIG_TARGET},readonly`);
  }

  if (s.auth === true) {
    args.push(
      '--mount',
      `type=bind,src=${identityPath(s, hostRoot)},dst=${IDENTITY_TARGET},readonly`,
      '--env',
      `AILAB_AUTH_FILE=${IDENTITY_TARGET}`
    );
  }

  if (s.ai === true) {
    args.push(
      '--mount',
      `type=bind,src=${aiCredentialPath(s, hostRoot)},dst=${AI_TARGET},readonly`,
      '--env',
      `AILAB_AI_FILE=${AI_TARGET}`
    );
  }

  for (const [k, v] of Object.entries(ownerLabels(s, instance))) {
    args.push('--label', `${k}=${v}`);
  }

  return [...args, s.image, ...nativeCommand(s)];
}

export function assertNative(c, s, instance, hostRoot) {
  const h = c?.HostConfig;
  const source = join(hostRoot, 'releases', s.slug, s.version, 'payload');
  const mounts = (c?.Mounts ?? []).filter((m) => m.Type === 'bind' || m.Type === 'volume');
  const expectedMountCount =
    (s.database === 'postgresql' ? 2 : 1) +
    (s.configuration ? 1 : 0) +
    (s.auth === true ? 1 : 0) +
    (s.ai === true ? 1 : 0) +
    (s.storage ? (s.storage.cache ? 2 : 1) : 0);

  if (
    !c ||
    c.Config?.Image !== s.image ||
    Object.entries(ownerLabels(s, instance)).some(([k, v]) => c.Config?.Labels?.[k] !== v) ||
    !h ||
    h.Privileged ||
    h.NetworkMode !== 'next-platform-ingress' ||
    Object.keys(h.PortBindings ?? {}).length ||
    h.Memory !== s.memory * 1048576 ||
    h.NanoCpus !== Math.round(s.cpu * 1e9) ||
    !h.ReadonlyRootfs ||
    c.Config.User !== '1000:1000' ||
    mounts.length !== expectedMountCount ||
    !mounts.some((m) => m.Type === 'bind' && m.Source === source && m.Destination === '/app' && m.RW === false) ||
    (s.database === 'postgresql' &&
      (!mounts.some(
        (m) =>
          m.Type === 'bind' &&
          m.Source === secretPath(s, hostRoot) &&
          m.Destination === '/run/ailab-db-url' &&
          m.RW === false
      ) ||
        Object.keys(c.NetworkSettings?.Networks ?? {})
          .sort()
          .join(',') !== [DB_NETWORK, 'next-platform-ingress'].sort().join(',')))
  ) {
    fail('CONTAINER_OWNERSHIP_MISMATCH');
  }

  if (
    s.configuration &&
    !mounts.some(
      (m) =>
        m.Type === 'bind' &&
        m.Source === configPath(s, hostRoot) &&
        m.Destination === CONFIG_TARGET &&
        m.RW === false
    )
  ) {
    fail('APP_CONFIG_MOUNT_MISMATCH');
  }

  if (
    s.auth === true &&
    !mounts.some(
      (m) =>
        m.Type === 'bind' &&
        m.Source === identityPath(s, hostRoot) &&
        m.Destination === IDENTITY_TARGET &&
        m.RW === false
    )
  ) {
    fail('APP_IDENTITY_MOUNT_MISMATCH');
  }

  if (
    s.ai === true &&
    !mounts.some(
      (m) =>
        m.Type === 'bind' &&
        m.Source === aiCredentialPath(s, hostRoot) &&
        m.Destination === AI_TARGET &&
        m.RW === false
    )
  ) {
    fail('APP_AI_MOUNT_MISMATCH');
  }

  if (s.storage) {
    const p = storagePaths(s, hostRoot);
    const l = nativeLayout(s.entrypoint);
    if (
      !mounts.some((m) => m.Type === 'bind' && m.Source === p.data && m.Destination === '/data' && m.RW === true) ||
      (s.storage.cache &&
        !mounts.some(
          (m) => m.Type === 'bind' && m.Source === p.cache && m.Destination === '/app/' + l.cache && m.RW === true
        ))
    ) {
      fail('APP_STORAGE_MOUNT_MISMATCH');
    }
  }

  if (s.packageFormat === 3 || s.entrypoint !== undefined || s.configuration || s.storage) {
    const l = nativeLayout(s.entrypoint);
    const dir = l.root ? '/app/' + l.root : '/app';
    if (
      c.Config.WorkingDir !== dir ||
      JSON.stringify(c.Config.Entrypoint) !== JSON.stringify(['node']) ||
      JSON.stringify(c.Config.Cmd) !== JSON.stringify(nativeCommand(s)) ||
      (!s.storage?.cache && !Object.keys(h.Tmpfs ?? {}).includes('/app/' + l.cache))
    ) {
      fail('NATIVE_LAYOUT_MISMATCH');
    }
  }

  return c;
}

function buildInstallerRoute(s, origin, { withCompress = true, accessMode = 'public' } = {}) {
  const c = routeConfig(s, origin);
  const name = containerName(s);
  if (s.kind === 'static') {
    c.http.services[name].loadBalancer.servers = [{ url: 'http://installer-static:8080' }];
  }
  const middlewares = {};
  const names = [];
  if (accessMode && accessMode !== 'public') {
    const authName = name + '-auth';
    middlewares[authName] = {
      forwardAuth: {
        address: 'http://core:3000/api/identity/forward-auth',
        trustForwardHeader: true,
        authResponseHeaders: ['X-AILAB-User-Id', 'X-AILAB-User-Name', 'X-AILAB-User-Role', 'X-AILAB-Access-Mode'],
      },
    };
    names.push(authName);
  }
  if (withCompress) {
    const compName = name + '-compress';
    middlewares[compName] = { compress: {} };
    names.push(compName);
  }
  if (s.pwa) {
    const pwaName = name + '-pwa';
    middlewares[pwaName] = { headers: { customResponseHeaders: { 'Service-Worker-Allowed': s.basePath + '/' } } };
    names.push(pwaName);
  }

  // Zero-config SPA fallback for static apps declaring `spa: true`:
  // - Exact root, `/ailab-health.json`, and any file with an extension hit static Nginx directly (priority 105).
  // - Extensionless client-side routes under `/apps/<slug>/...` rewrite to `/apps/<slug>/index.html` with HTTP 200 (priority 100).
  if (s.kind === 'static' && s.spa === true) {
    const host = new URL(origin).hostname;
    const escapedBase = s.basePath.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const spaMwName = name + '-spa-rewrite';
    middlewares[spaMwName] = { replacePath: { path: `${s.basePath}/index.html` } };
    c.http.routers[name].rule =
      `Host(\`${host}\`) && (Path(\`${s.basePath}\`) || Path(\`${s.basePath}/\`) || Path(\`${s.basePath}/ailab-health.json\`) || PathRegexp(\`^${escapedBase}/.*\\.[A-Za-z0-9]{1,8}$\`) || Path(\`${s.basePath}/sw.js\`) || Path(\`${s.basePath}/manifest.webmanifest\`))`;
    c.http.routers[name].priority = 105;
    c.http.routers[`${name}-spa`] = {
      rule: `Host(\`${host}\`) && PathPrefix(\`${s.basePath}/\`)`,
      entryPoints: ['websecure'],
      priority: 100,
      service: name,
      tls: { certResolver: 'le' },
      middlewares: [...names, spaMwName],
    };
  }

  if (Object.keys(middlewares).length) {
    c.http.middlewares = middlewares;
  }
  if (names.length) {
    c.http.routers[name].middlewares = names;
  }
  return c;
}

export function installerRoute(s, origin, opts = {}) {
  return buildInstallerRoute(s, origin, { withCompress: true, ...opts });
}

export function legacyInstallerRoute(s, origin) {
  return buildInstallerRoute(s, origin, { withCompress: false });
}

export function installerRoutes(origin, dir = '/routes') {
  const path = (s) => join(dir, `${containerName(s)}.yml`);
  const body = (s, opts = {}) => JSON.stringify(installerRoute(s, origin, opts), null, 2) + '\n';
  const legacyBody = (s) => JSON.stringify(legacyInstallerRoute(s, origin), null, 2) + '\n';
  const ownedBodies = (s) => [
    body(s),
    legacyBody(s),
    body(s, { accessMode: 'authenticated' }),
    body(s, { accessMode: 'granted' }),
    body(s, { accessMode: 'admin' }),
  ];
  const matchesOwned = (raw, s) => raw !== null && ownedBodies(s).includes(raw);
  const read = async (s) => {
    try {
      return await readFile(path(s), 'utf8');
    } catch (e) {
      if (e.code === 'ENOENT') return null;
      throw e;
    }
  };
  return {
    exists: async (s) => (await read(s)) !== null,
    owned: async (s) => matchesOwned(await read(s), s),
    publish: async (s, opts = {}) => {
      if ((await read(s)) !== null) fail('ROUTE_CONFLICT');
      const tmp = path(s) + '.installer-tmp';
      await writeFile(tmp, body(s, opts), { flag: 'wx', mode: 0o644 });
      await rename(tmp, path(s));
    },
    sync: async (s, opts = {}) => {
      const prior = await read(s);
      if (prior !== null && !matchesOwned(prior, s)) fail('ROUTE_OWNERSHIP_MISMATCH');
      const next = body(s, opts);
      if (prior === next) return false;
      const tmp = path(s) + '.installer-sync-' + Date.now();
      await writeFile(tmp, next, { mode: 0o644 });
      await rename(tmp, path(s));
      return true;
    },
    remove: async (s, { force = false } = {}) => {
      const v = await read(s);
      if (v === null) return;
      if (!matchesOwned(v, s)) {
        if (!force || (!v.includes(containerName(s)) && !v.includes(s.basePath))) {
          fail('ROUTE_OWNERSHIP_MISMATCH');
        }
      }
      await unlink(path(s));
    },
  };
}

export async function inspectAppPackage(path, policy) {
  const f = await open(path, 'r');
  let zip = false;
  try {
    const b = Buffer.alloc(4);
    const r = await f.read(b, 0, 4, 0);
    zip = r.bytesRead === 4 && b.equals(Buffer.from([0x50, 0x4b, 0x03, 0x04]));
  } finally {
    await f.close();
  }
  return zip ? inspectAppZip(path) : inspectPackage(path, policy);
}

export async function inspectAndExtract(path, policy, jobId, options = {}) {
  const info = await inspectAppPackage(path, policy);
  requireNativeV5Policy(info, policy);
  if (!info.unsigned && info.index.format === 3 && info.index.manifest.platform !== '0.5.x') {
    fail('NPKG3_PLATFORM_REQUIRED');
  }
  const s = specFrom(info, policy, options);
  if (s.kind === 'static' && (await stat(path)).size > 50 * 1024 ** 2) {
    fail('STATIC_PACKAGE_LIMIT');
  }
  const raw = info.rawBytes ?? info.index.files.reduce((n, file) => n + (file.size ?? 0), 0);
  const fs = await statfs(ROOT);
  if (fs.bavail * fs.bsize < raw + 5 * 1024 ** 3) fail('HOST_DISK_LOW');
  const temp = join(ROOT, 'staging', jobId);
  if (info.unsigned) await extractAppZip(path, info, temp);
  else await extractPackage(path, info, temp);
  return { info, s, temp };
}

export async function writeInstallerSpec(s, root = ROOT) {
  const path = releasePath(s, root);
  if (!(await exists(path))) return false;
  const target = join(path, 'installer-spec.json');
  const tmp = target + '.tmp-' + Date.now();
  await writeFile(tmp, JSON.stringify(s), { mode: 0o644 });
  await rename(tmp, target);
  return true;
}

function specMatchesSaved(saved, s) {
  if (canonicalEqual(saved, s)) return true;
  if (s.kind === 'native' && saved?.kind === 'native') {
    return canonicalEqual({ ...saved, memory: s.memory, cpu: s.cpu }, s);
  }
  return false;
}

export async function activate(
  s,
  operation,
  {
    instance,
    origin,
    hostRoot,
    root = ROOT,
    prepared,
    progress = async () => {},
    call = command,
    probe = health,
    capacityCheck = checkCapacity,
    provision = async () => fail('DB_PROVISIONING_DISABLED'),
    migrate = async () => fail('APP_DB_SCHEMA_DISABLED'),
    preserveDatabase = false,
    allowColdStandby = false,
    startMode = 'auto',
    swapMiB = 0,
    accessMode = 'public',
    pwaProbe = verifyPwa,
    routes = installerRoutes(origin),
  }
) {
  if (
    !/^[a-z][a-z0-9-]{1,39}$/.test(s.slug) ||
    !/^\d+\.\d+\.\d+$/.test(s.version) ||
    s.basePath !== `/apps/${s.slug}` ||
    !['static', 'native'].includes(s.kind) ||
    s.healthPath !== s.basePath + (s.kind === 'static' ? '/ailab-health.json' : '/api/health')
  ) {
    fail('INSTALLER_SPEC_INVALID');
  }

  const staticRoot = join(root, 'static', 'apps');
  const path = releasePath(s, root);
  const staticPath = join(staticRoot, s.slug);

  const inspect = async () => {
    const v = await call(['inspect', '--type', 'container', containerName(s)]);
    return v ? JSON.parse(v)[0] : null;
  };
  const owned = (c) => assertNative(c, s, instance, hostRoot);
  let c = null;

  const checkNative = async () => {
    const img = JSON.parse(await call(['image', 'inspect', s.image]))[0];
    if (img?.Architecture !== 'amd64' || img.Os !== 'linux' || !img.RepoDigests?.includes(s.image)) {
      fail('RUNTIME_IMAGE_MISMATCH');
    }
  };

  const capacity = async (exclude) => {
    const ids = (
      await call(['ps', '-aq', '--filter', 'label=np.managed=1', '--filter', `label=np.instance=${instance}`])
    )
      .split(/\s+/)
      .filter(Boolean)
      .filter((x) => !exclude?.startsWith(x));
    const items = ids.length ? JSON.parse(await call(['inspect', '--type', 'container', ...ids])) : [];
    await capacityCheck(s, items, '/routes');
  };

  const internal = s.kind === 'static' ? 'http://installer-static:8080' : `http://${containerName(s)}:3000`;

  if (operation !== 'install' && operation !== 'force-uninstall') {
    const saved = JSON.parse(await readFile(join(path, 'installer-spec.json'), 'utf8'));
    if (!specMatchesSaved(saved, s)) {
      fail('INSTALLER_SPEC_MISMATCH');
    }
    if (s.kind === 'static') {
      const h = JSON.parse(await readFile(join(staticPath, 'ailab-health.json'), 'utf8'));
      if (h.appId !== s.appId || h.version !== s.version || h.basePath !== s.basePath) {
        fail('STATIC_OWNERSHIP_MISMATCH');
      }
    }
  }

  if (
    s.database === 'postgresql' &&
    operation !== 'force-uninstall' &&
    (!s.readyPath || s.readyPath !== s.basePath + '/api/ready' || (operation === 'uninstall' && !preserveDatabase))
  ) {
    fail('DATABASE_OPERATION_UNSUPPORTED');
  }

  let installColdStandby = false;
  if (operation === 'install') {
    await progress('PREFLIGHT');
    if ((await exists(path)) || (await exists(staticPath)) || (await routes.exists(s)) || (await inspect())) {
      fail('RESOURCE_ALREADY_EXISTS');
    }
    if (s.kind === 'native') {
      await prepareNativeCache(join(prepared, 'payload'), s.entrypoint);
      if (s.configuration) await loadConfiguration(s, root);
      if (s.storage) {
        if (s.storageMode === 'directory') await ensureDirectoryStorage(s, root);
        await checkStorage(s, root);
      }
      await checkNative();
      if (startMode === 'stopped') {
        installColdStandby = true;
        const diskInfo = await statfs('/routes').catch(() => null);
        if (diskInfo && diskInfo.bavail * diskInfo.bsize < 2 * 1024 ** 3) fail('HOST_DISK_LOW');
      } else {
        try {
          await capacity();
        } catch (capErr) {
          if (
            allowColdStandby &&
            ['LITE_CAPACITY_EXCEEDED', 'HOST_MEMORY_LOW'].includes(capErr?.message)
          ) {
            installColdStandby = true;
            const diskInfo = await statfs('/routes').catch(() => null);
            if (diskInfo && diskInfo.bavail * diskInfo.bsize < 2 * 1024 ** 3) fail('HOST_DISK_LOW');
          } else {
            throw capErr;
          }
        }
      }
      if (s.database === 'postgresql') {
        if (!preserveDatabase) await provision(s, { progress, root });
        else if (!s.dbSchema?.dataVersion && !s.dbDataVersion) fail('DATABASE_REPLACEMENT_UNSUPPORTED');
        if (s.dbSchema) {
          await progress('MIGRATE_DATABASE');
          await migrate(s, { root });
        }
      }
    }
    await mkdir(join(root, 'releases', s.slug), { recursive: true, mode: 0o755 });
    await progress('PUBLISH_ARTIFACT');
    await writeFile(join(prepared, 'installer-spec.json'), JSON.stringify(s), { flag: 'wx', mode: 0o644 });
    await rename(prepared, path);

    if (s.kind === 'static') {
      await mkdir(staticRoot, { recursive: true, mode: 0o755 });
      await writeFile(
        join(path, 'payload', 'ailab-health.json'),
        JSON.stringify({ status: 'ok', appId: s.appId, version: s.version, basePath: s.basePath }),
        { flag: 'wx', mode: 0o644 }
      );
      await rename(join(path, 'payload'), staticPath);
    } else {
      await prepareNativeCache(join(path, 'payload'), s.entrypoint);
      await progress(installColdStandby ? 'CREATE_STANDBY_CONTAINER' : 'START_CONTAINER');
      await call(nativeArgs(s, instance, hostRoot, { createOnly: installColdStandby, swapMiB }), 60000);
      if (s.database === 'postgresql') {
        await call(['network', 'connect', DB_NETWORK, containerName(s)]);
      }
      if (installColdStandby) {
        owned(await inspect());
        return 'STOPPED';
      }
      if (s.database === 'postgresql') {
        await call(['start', containerName(s)], 60000);
      }
      c = owned(await inspect());
      if (!c.State.Running) fail('CONTAINER_NOT_RUNNING');
    }
  } else if (operation === 'start') {
    if ((await routes.exists(s)) || !(await exists(path))) fail('START_STATE_CONFLICT');
    if (s.kind === 'native') {
      if (s.configuration) await loadConfiguration(s, root);
      if (s.storage) await checkStorage(s, root);
      await checkNative();
      c = owned(await inspect());
      if (c.State.Running) fail('START_STATE_CONFLICT');
      await capacity(c.Id);
      await call(['start', containerName(s)], 60000);
      if (!owned(await inspect()).State.Running) fail('CONTAINER_NOT_RUNNING');
    } else if (!(await exists(staticPath))) {
      fail('STATIC_PAYLOAD_MISSING');
    }
  } else if (['stop', 'uninstall', 'force-uninstall'].includes(operation)) {
    const isForce = operation === 'force-uninstall';
    const isUninstall = operation === 'uninstall' || isForce;
    if (s.kind === 'native') {
      const inspected = await inspect();
      if (inspected) {
        if (isForce) {
          const labels = inspected.Config?.Labels ?? {};
          if (labels['np.managed'] === '1' && labels['np.instance'] === instance && labels['np.app'] === s.appId) {
            c = inspected;
          }
        } else {
          c = owned(inspected);
        }
      } else if (operation === 'stop') {
        fail('CONTAINER_OWNERSHIP_MISMATCH');
      }
    }
    await progress('REMOVE_ROUTE');
    if (isForce) {
      await routes.remove(s, { force: true }).catch(() => {});
    } else {
      await routes.remove(s);
    }
    if (c?.State?.Running) {
      await call(['stop', '--time', '10', containerName(s)], 30000).catch((e) => {
        if (!isForce) throw e;
      });
    }
    if (c && !isForce && owned(await inspect()).State.Running) fail('STOP_NOT_VERIFIED');
    if (isForce) {
      await probe(s, origin, { closed: true }).catch(() => {});
    } else {
      await probe(s, origin, { closed: true });
    }
    if (isUninstall) {
      if (c) {
        await call(isForce ? ['rm', '-f', containerName(s)] : ['rm', containerName(s)], 30000);
        if (await inspect()) fail('REMOVE_NOT_VERIFIED');
      }
      if (s.kind === 'static') await rm(staticPath, { recursive: true, force: true });
      await rm(path, { recursive: true, force: true });
      return 'REMOVED';
    }
    return 'STOPPED';
  } else {
    fail('UNSUPPORTED_OPERATION');
  }

  await progress('HEALTH_CHECK');
  await probe(s, internal);
  if (s.database === 'postgresql') await probe({ ...s, healthPath: s.readyPath }, internal);
  if (s.pwa) await pwaProbe(s, internal);

  await progress('PUBLISH_ROUTE');
  await routes.publish(s, { accessMode });
  try {
    await probe(s, origin);
    if (s.pwa) await pwaProbe(s, origin);
    if (s.database === 'postgresql') await probe({ ...s, healthPath: s.readyPath }, origin);
  } catch (e) {
    await routes.remove(s);
    throw e;
  }
  return 'RUNNING';
}

export function checkDeployTokenEscalation(existingSpec, nextSpec) {
  if (!existingSpec || !nextSpec) return;
  const escalated = [];
  if (nextSpec.database && !existingSpec.database) escalated.push('database');
  if (nextSpec.storage && !existingSpec.storage) escalated.push('storage');
  if (nextSpec.auth === true && existingSpec.auth !== true) escalated.push('auth');
  if (nextSpec.ai === true && existingSpec.ai !== true) escalated.push('ai');
  if (nextSpec.appData === true && existingSpec.appData !== true) escalated.push('appData');
  if (nextSpec.appFiles === true && existingSpec.appFiles !== true) escalated.push('appFiles');
  if (escalated.length) {
    fail('DEPLOY_TOKEN_CAPABILITY_ESCALATION_BLOCKED');
  }
}

// Cleanup only resources whose ownership and creation are established by the current attempt.
// Any ambiguous side effect is deliberately left for operator reconciliation rather than deleted blindly.
export async function cleanupInstall(
  s,
  { instance, origin, hostRoot, root = ROOT, call = command, probe = health, routes = installerRoutes(origin) }
) {
  const path = releasePath(s, root);
  const staticPath = join(root, 'static', 'apps', s.slug);
  if (!(await exists(path))) fail('RELEASE_NOT_OWNED');

  const saved = JSON.parse(await readFile(join(path, 'installer-spec.json'), 'utf8'));
  if (!canonicalEqual(saved, s)) {
    fail('INSTALLER_SPEC_MISMATCH');
  }

  const inspect = async () => {
    const v = await call(['inspect', '--type', 'container', containerName(s)]);
    return v ? JSON.parse(v)[0] : null;
  };

  const c = await inspect();
  if (c) {
    if (s.kind !== 'native') fail('CONTAINER_OWNERSHIP_MISMATCH');
    assertNative(c, s, instance, hostRoot);
  }

  if (s.kind === 'static' && (await exists(staticPath))) {
    const h = JSON.parse(await readFile(join(staticPath, 'ailab-health.json'), 'utf8'));
    if (h.appId !== s.appId || h.version !== s.version || h.basePath !== s.basePath) {
      fail('STATIC_OWNERSHIP_MISMATCH');
    }
  }

  await routes.remove(s);
  if (c) {
    if (c.State.Running) await call(['stop', '--time', '10', containerName(s)], 30000);
    const stopped = assertNative(await inspect(), s, instance, hostRoot);
    if (stopped.State.Running) fail('STOP_NOT_VERIFIED');
    await call(['rm', containerName(s)], 30000);
    if (await inspect()) fail('REMOVE_NOT_VERIFIED');
  }
  await probe(s, origin, { closed: true });
  if (s.kind === 'static') await rm(staticPath, { recursive: true, force: true });
  await rm(path, { recursive: true, force: true });
  return true;
}
