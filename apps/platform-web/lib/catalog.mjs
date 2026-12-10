import { localConflict, localInstallerBlocked, fleetPathReserved } from '../../../packages/contracts/fleet-dispatch.mjs';
import { clearAppIdentity, clearUserIdentity } from '../../../packages/contracts/identity-lifecycle.mjs';
import { createHash, randomUUID, scryptSync, timingSafeEqual, createHmac } from 'node:crypto';
import { inflateRawSync, crc32 } from 'node:zlib';
import { manifest } from '../../../packages/contracts/validate.mjs';
import { changeRoute, publicEntry } from '../../../packages/contracts/routing.mjs';
import { normalizePluginIcon } from '../../../packages/contracts/app-zip.mjs';
import { queueManaged, ACTIVE } from '../../../packages/contracts/selfhost.mjs';
import { PLATFORM_VERSION } from '../../../packages/contracts/version.mjs';

export const VERSION = PLATFORM_VERSION;

export const CORE = new Set([
  'np_jobs',
  'np_instances',
  'np_locks',
  'np_audit_logs',
  'np_apps',
  'np_releases',
  'np_configs',
  'np_grants',
  'np_users',
  'np_roles',
  'np_migrations',
  'np_catalog_v1',
  'np_catalog_audit_v1',
  'np_routes',
]);

const own = (o, k) => Object.hasOwn(o, k);
const hash = (v) => createHash('sha256').update(v).digest('hex');
const now = () => new Date().toISOString();

export function fail(code, status = 400) {
  throw Object.assign(new Error(code), { status });
}

export function initial() {
  return { schemaVersion: 1, apps: [], users: [], attempts: {}, createdAt: now() };
}

export function text(v, max = 200) {
  if (typeof v !== 'string' || !v.trim() || v.length > max) fail('INVALID_TEXT');
  return v.trim();
}

const types = {
  object: (v) => v !== null && typeof v === 'object' && !Array.isArray(v),
  array: Array.isArray,
  string: (v) => typeof v === 'string',
  number: (v) => typeof v === 'number' && Number.isFinite(v),
  integer: Number.isInteger,
  boolean: (v) => typeof v === 'boolean',
};

export { manifest, validateNode } from '../../../packages/contracts/validate.mjs';

// ZIP reader: bounded central directory and a single manifest entry; no extraction, no execution.
export function unpack(buf) {
  if (!Buffer.isBuffer(buf) || buf.length > 2 * 1024 * 1024 || buf.length < 22) {
    fail('PACKAGE_SIZE');
  }
  let e = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50 && i + 22 + buf.readUInt16LE(i + 20) === buf.length) {
      e = i;
      break;
    }
  }
  if (e < 0 || buf.readUInt16LE(e + 4) || buf.readUInt16LE(e + 6)) fail('PACKAGE_ZIP');

  const count = buf.readUInt16LE(e + 10);
  const start = buf.readUInt32LE(e + 16);
  const size = buf.readUInt32LE(e + 12);
  if (count > 100 || count !== buf.readUInt16LE(e + 8) || start + size !== e) {
    fail('PACKAGE_DIRECTORY');
  }

  let p = start;
  let found = null;
  const names = new Set();

  for (let i = 0; i < count; i++) {
    if (p + 46 > e || buf.readUInt32LE(p) !== 0x02014b50) fail('PACKAGE_DIRECTORY');
    const flags = buf.readUInt16LE(p + 8);
    const method = buf.readUInt16LE(p + 10);
    const crc = buf.readUInt32LE(p + 16);
    const compressed = buf.readUInt32LE(p + 20);
    const raw = buf.readUInt32LE(p + 24);
    const nl = buf.readUInt16LE(p + 28);
    const extra = buf.readUInt16LE(p + 30);
    const comment = buf.readUInt16LE(p + 32);
    const off = buf.readUInt32LE(p + 42);
    if (p + 46 + nl + extra + comment > e) fail('PACKAGE_DIRECTORY');

    const name = buf.subarray(p + 46, p + 46 + nl).toString('utf8');
    p += 46 + nl + extra + comment;

    if (
      name.startsWith('/') ||
      name.includes('\\') ||
      name.includes(':') ||
      name.split('/').includes('..') ||
      names.has(name) ||
      flags & 1
    ) {
      fail('PACKAGE_ENTRY');
    }
    names.add(name);
    if (name !== 'manifest.json') continue;

    if (raw > 48000 || off + 30 > start || buf.readUInt32LE(off) !== 0x04034b50) {
      fail('PACKAGE_MANIFEST');
    }
    const localNL = buf.readUInt16LE(off + 26);
    const begin = off + 30 + localNL + buf.readUInt16LE(off + 28);
    if (
      begin + compressed > start ||
      buf.subarray(off + 30, off + 30 + localNL).toString() !== name ||
      buf.readUInt16LE(off + 8) !== method
    ) {
      fail('PACKAGE_MANIFEST');
    }
    const data = buf.subarray(begin, begin + compressed);
    try {
      found = method === 0 ? data : method === 8 ? inflateRawSync(data, { maxOutputLength: 48000 }) : null;
    } catch {
      fail('PACKAGE_DEFLATE');
    }
    if (!found || found.length !== raw || crc32(found) !== crc) fail('PACKAGE_MANIFEST');
  }

  if (p !== e || !found) fail('PACKAGE_MANIFEST_MISSING');
  try {
    return manifest(JSON.parse(found.toString('utf8')));
  } catch (err) {
    if (err.status) throw err;
    fail('MANIFEST_JSON');
  }
}

export function httpsUrl(v, local = false) {
  let u;
  try {
    u = new URL(v);
  } catch {
    fail('INVALID_URL');
  }
  if (
    u.username ||
    u.password ||
    u.hash ||
    (u.protocol !== 'https:' && !(local && u.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(u.hostname)))
  ) {
    fail('HTTPS_REQUIRED');
  }
  return u.href;
}

export function passwordHash(p) {
  if (typeof p !== 'string' || p.length < 12 || p.length > 128) fail('PASSWORD_LENGTH_12_128');
  const salt = randomUUID();
  return salt + ':' + scryptSync(p, salt, 64).toString('hex');
}

export function passwordOK(p, h) {
  if (typeof p !== 'string' || p.length > 128 || typeof h !== 'string') return false;
  const [salt, key] = h.split(':');
  if (!salt || !/^[0-9a-f]{128}$/.test(key ?? '')) return false;
  return timingSafeEqual(scryptSync(p, salt, 64), Buffer.from(key, 'hex'));
}

export function signSession(user, secret) {
  const payload = Buffer.from(
    JSON.stringify({ id: user.id, rev: user.rev, sid: randomUUID(), exp: Date.now() + 8 * 3600000 })
  ).toString('base64url');
  return payload + '.' + createHmac('sha256', secret).update(payload).digest('base64url');
}

export function parseSession(token, secret) {
  try {
    const [p, s, ...rest] = token.split('.');
    if (
      rest.length ||
      !p ||
      !s ||
      token.length > 2048 ||
      !/^[A-Za-z0-9_-]+$/.test(p) ||
      !/^[A-Za-z0-9_-]{43}$/.test(s) ||
      Buffer.from(p, 'base64url').toString('base64url') !== p ||
      Buffer.from(s, 'base64url').toString('base64url') !== s
    ) {
      return null;
    }
    const a = Buffer.from(s, 'base64url');
    const b = createHmac('sha256', secret).update(p).digest();
    if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
    const u = JSON.parse(Buffer.from(p, 'base64url').toString());
    return Number.isSafeInteger(u.exp) && u.exp > Date.now() ? u : null;
  } catch {
    return null;
  }
}

export function bootstrap(env) {
  return {
    id: 'root',
    name: env.NP_ADMIN_NAME || 'admin',
    role: 'admin',
    rev: hash(env.NP_ADMIN_PASSWORD_HASH || ''),
    password: env.NP_ADMIN_PASSWORD_HASH,
  };
}

export function actor(state, token, env) {
  const session = parseSession(token || '', env.NP_SESSION_SECRET);
  if (!session || (state.revokedSessions ?? []).some((x) => x.exp > Date.now() && x.hash === hash(token))) {
    return null;
  }
  const user = session.id === 'root' ? bootstrap(env) : state.users.find((x) => x.id === session.id);
  return user && user.rev === session.rev ? { id: user.id, name: user.name, role: user.role } : null;
}

const VALID_VISIBILITY = new Set(['public', 'authenticated', 'managers']);

export function normalizeVisibility(value) {
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || !VALID_VISIBILITY.has(value)) fail('APP_VISIBILITY_INVALID');
  return value;
}

export function publicApps(state, user = null) {
  return state.apps
    .filter((a) => {
      if (!a.visible || a.archived || (a.managed && a.managed.status !== 'RUNNING')) return false;
      const vis = a.visibility || 'public';
      if (vis === 'authenticated' && !user) return false;
      if (vis === 'managers' && user?.role !== 'admin') return false;
      return true;
    })
    .map((a) => {
      const icon = a.icon || a.installer?.icon;
      const vis = a.visibility || 'public';
      return {
        id: a.id,
        name: a.name,
        description: a.description,
        category: a.category,
        url: publicEntry(a),
        version: a.version,
        ...(vis !== 'public' ? { visibility: vis } : {}),
        ...(typeof icon === 'string' && icon ? { icon } : {}),
      };
    });
}

export function view(state) {
  return {
    apps: state.apps,
    jobs: state.jobs ?? [],
    users: state.users.map(({ password, rev, ...u }) => u),
  };
}

const INSTALLER_ACTIVE = new Set(['UPLOADING', 'AWAITING_CONFIG', 'QUEUED', 'RUNNING', 'NEEDS_ATTENTION']);

export function hardDeletePlan(state, id) {
  const a = state.apps.find((x) => x.id === id);
  if (!a) fail('APP_NOT_FOUND', 404);
  const jobs = (state.jobs ?? []).filter((j) => j.appId === id);
  const activeJobs = jobs.filter((j) => ACTIVE.has(j.status));
  const history = (state.installerHistory ?? []).filter((j) => j.appId === id);
  const activeInstaller = state.installerJob?.appId === id && INSTALLER_ACTIVE.has(state.installerJob.status);
  const blockers = [];

  if (a.installer) {
    blockers.push({
      code: 'APP_INSTALLER_RESOURCE_REMAINS',
      message: '请先在应用安装中心完成卸载，确认安装资源已清理。',
    });
  }
  if (a.managed) {
    blockers.push({
      code: 'APP_MANAGED_RESOURCE_REMAINS',
      message: '请先在部署任务中完成卸载，确认受管运行资源已移除。',
    });
  }
  if (a.route) {
    blockers.push({
      code: 'APP_ROUTE_NOT_RELEASED',
      message: '请先撤销分发、移除 Traefik 路由，并在应用分发中确认释放路径。',
    });
  }
  if (activeJobs.length) {
    blockers.push({ code: 'APP_JOBS_ACTIVE', message: '该应用仍有未完成或待人工对账的部署任务。' });
  }
  if (activeInstaller) {
    blockers.push({ code: 'APP_INSTALLER_JOB_ACTIVE', message: '该应用仍有未完成或待人工对账的安装任务。' });
  }

  const ownImages = new Set(
    [...(a.releases ?? []).map((r) => r.manifest?.artifact?.image), a.installer?.image, a.managed?.image].filter(Boolean)
  );
  const sharedImageReferences = [...ownImages].filter((image) =>
    state.apps.some(
      (other) =>
        other.id !== id &&
        ((other.releases ?? []).some((r) => r.manifest?.artifact?.image === image) ||
          other.installer?.image === image ||
          other.managed?.image === image)
    )
  ).length;

  return {
    appId: a.id,
    name: a.name,
    willUnpublish: a.visible === true,
    blockers,
    cleanup: {
      releaseVersions: (a.releases ?? []).length,
      configEntries: Object.keys(a.config ?? {}).length,
      deploymentJobs: jobs.length,
      installerHistoryEntries: history.length,
    },
    sharedImageReferences,
  };
}

export function login(state, input, env) {
  const name = typeof input.name === 'string' ? input.name.slice(0, 80) : '';
  const key = hash(name.toLowerCase());
  const t = Date.now();
  if (state.revokedSessions) {
    state.revokedSessions = state.revokedSessions.filter((x) => x.exp > t);
  }
  for (const k of Object.keys(state.attempts)) {
    if (state.attempts[k].until < t) delete state.attempts[k];
  }
  const a = state.attempts[key] || { count: 0, until: t + 15 * 60000 };
  if (a.count >= 8) return null;
  if (Object.keys(state.attempts).length >= 1000 && !own(state.attempts, key)) return null;

  const root = bootstrap(env);
  const user = root.name === name ? root : state.users.find((u) => u.name === name);
  if (!passwordOK(input.password, user?.password ?? root.password) || !user) {
    state.attempts[key] = { ...a, count: a.count + 1 };
    return null;
  }
  delete state.attempts[key];
  return user;
}

const categories = ['办公效率', '知识管理', '内容运营', '开发工具', '其他'];

export function mutate(state, action, input, user, env = {}) {
  if (user?.role !== 'admin') fail('FORBIDDEN', 403);
  if (
    action === 'app-hard-delete' &&
    !state.apps.some((a) => a.id === input.id) &&
    typeof input.id === 'string' &&
    input.id.length > 0 &&
    input.confirmed === true &&
    input.confirmId === input.id
  ) {
    return null;
  }

  const get = () => {
    const a = state.apps.find((x) => x.id === input.id);
    if (!a) fail('APP_NOT_FOUND', 404);
    return a;
  };

  const data = () => ({
    name: text(input.name, 80),
    description: typeof input.description === 'string' ? input.description.slice(0, 500) : '',
    category: categories.includes(input.category) ? input.category : '其他',
    url: httpsUrl(input.url, env.NP_STORAGE === 'local'),
  });

  let target = '';
  if (
    state.apps.find((a) => a.id === input.id)?.installer &&
    !['visibility', 'edit', 'app-hard-delete'].includes(action)
  ) {
    fail('INSTALLER_OPERATION_REQUIRED', 409);
  }
  if (
    ['route-plan', 'route-confirm', 'route-unpublish', 'route-release', 'release', 'archive'].includes(action) &&
    state.apps.find((a) => a.id === input.id)?.managed
  ) {
    fail('MANAGED_OPERATION_REQUIRED', 409);
  }

  const parseAdminPath = (rawVal, isInstaller) => {
    if (rawVal === undefined || rawVal === null) return undefined;
    if (typeof rawVal !== 'string') fail('ADMIN_PATH_INVALID');
    const v = rawVal.trim();
    if (!v) return null;
    if (isInstaller) {
      if (v.length > 120 || !/^\/(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-]+$/.test(v)) fail('ADMIN_PATH_INVALID');
      return v;
    }
    if (v.startsWith('/')) {
      if (v.length > 120 || !/^\/(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-]+$/.test(v)) fail('ADMIN_PATH_INVALID');
      return v;
    }
    return httpsUrl(v, env.NP_STORAGE === 'local');
  };

  switch (action) {
    case 'register': {
      if (state.apps.length >= 100) fail('CATALOG_LIMIT');
      const m = input.manifest ? manifest(input.manifest) : null;
      const id = m?.id ?? `external.${randomUUID()}`;
      if (localConflict(state, id)) fail('FLEET_APP_CONFLICT', 409);
      if (state.apps.some((a) => a.id === id)) fail('APP_EXISTS', 409);
      const parsedAdminPath = parseAdminPath(input.adminPath, false);
      const parsedIcon = normalizePluginIcon(input.icon);
      state.apps.push({
        ...data(),
        id,
        managementMode: 'registered',
        visible: false,
        archived: false,
        version: m?.version ?? text(input.version || '1.0.0', 80),
        ...(parsedAdminPath ? { adminPath: parsedAdminPath } : {}),
        ...(parsedIcon ? { icon: parsedIcon } : {}),
        releases: m ? [{ version: m.version, manifest: m, createdAt: now() }] : [],
        config: {},
        createdAt: now(),
        updatedAt: now(),
      });
      target = id;
      break;
    }

    case 'managed-request': {
      const a = get();
      if (
        localInstallerBlocked(state) ||
        localConflict(state, a.id) ||
        fleetPathReserved(state, a.releases?.at(-1)?.manifest?.routing?.basePath)
      ) {
        fail('FLEET_INSTALLER_CONFLICT', 409);
      }
      queueManaged(state, a, input, user, env);
      target = a.id;
      break;
    }

    case 'route-plan':
    case 'route-confirm':
    case 'route-unpublish':
    case 'route-release': {
      const a = get();
      if (state.fleetGatewayOperation || fleetPathReserved(state, a.releases?.at(-1)?.manifest?.routing?.basePath)) {
        fail('FLEET_PATH_CONFLICT', 409);
      }
      changeRoute(state, a, action, input, env);
      target = a.id;
      break;
    }

    case 'edit': {
      const a = get();
      const parsedAdminPath = parseAdminPath(input.adminPath, Boolean(a.installer));
      const parsedIcon = normalizePluginIcon(input.icon);
      const parsedVisibility = normalizeVisibility(input.visibility);
      if (a.installer) {
        const nextName = text(input.name, 80);
        const nextDesc = typeof input.description === 'string' ? input.description.slice(0, 500) : '';
        const nextCat = categories.includes(input.category) ? input.category : '其他';
        Object.assign(a, { name: nextName, description: nextDesc, category: nextCat, updatedAt: now() });
        if (parsedAdminPath === null) delete a.adminPath;
        else if (parsedAdminPath !== undefined) a.adminPath = parsedAdminPath;
        if (parsedIcon === null) delete a.icon;
        else if (parsedIcon !== undefined) a.icon = parsedIcon;
        if (parsedVisibility !== undefined) a.visibility = parsedVisibility;
        target = a.id;
        break;
      }
      const next = data();
      if (a.url !== next.url) clearAppIdentity(state, a.id, { remove: true });
      Object.assign(a, next, { updatedAt: now() });
      if (parsedAdminPath === null) delete a.adminPath;
      else if (parsedAdminPath !== undefined) a.adminPath = parsedAdminPath;
      if (parsedIcon === null) delete a.icon;
      else if (parsedIcon !== undefined) a.icon = parsedIcon;
      if (parsedVisibility !== undefined) a.visibility = parsedVisibility;
      target = a.id;
      break;
    }

    case 'visibility': {
      const a = get();
      if (a.archived) fail('APP_ARCHIVED');
      const parsedVisibility = normalizeVisibility(input.visibility);
      if (input.visible !== undefined) a.visible = input.visible === true;
      if (parsedVisibility !== undefined) a.visibility = parsedVisibility;
      if (!a.visible) clearAppIdentity(state, a.id);
      target = a.id;
      break;
    }

    case 'app-hard-delete': {
      const a = get();
      if (input.confirmed !== true || input.confirmId !== a.id) fail('APP_DELETE_CONFIRMATION_REQUIRED');
      const plan = hardDeletePlan(state, a.id);
      if (plan.blockers.length) fail(plan.blockers[0].code, 409);
      const id = a.id;
      a.visible = false;
      a.archived = true;
      state.apps = state.apps.filter((x) => x.id !== id);
      clearAppIdentity(state, id, { remove: true });
      if (Array.isArray(state.jobs)) state.jobs = state.jobs.filter((j) => j.appId !== id);
      if (Array.isArray(state.installerHistory)) {
        state.installerHistory = state.installerHistory.filter((j) => j.appId !== id);
      }
      if (state.installerJob?.appId === id) delete state.installerJob;
      target = id;
      break;
    }

    case 'archive': {
      const a = get();
      a.archived = true;
      a.visible = false;
      clearAppIdentity(state, a.id);
      target = a.id;
      break;
    }

    case 'restore': {
      const a = get();
      a.archived = false;
      target = a.id;
      break;
    }

    case 'release': {
      const a = get();
      const m = manifest(input.manifest);
      if (m.id !== a.id || a.releases.some((r) => r.version === m.version) || a.releases.length >= 20) {
        fail('RELEASE_CONFLICT');
      }
      a.releases.push({ version: m.version, manifest: m, createdAt: now() });
      a.version = m.version;
      if (a.route) a.route.status = 'PENDING';
      a.config = Object.fromEntries(
        Object.entries(a.config).filter(
          ([k, v]) => own(m.configuration, k) && !m.configuration[k].secret && types[m.configuration[k].type](v)
        )
      );
      target = a.id;
      break;
    }

    case 'config': {
      const a = get();
      const m = a.releases.at(-1)?.manifest;
      if (!m) fail('NO_CONFIG_SCHEMA');
      const out = {};
      for (const [k, v] of Object.entries(input.values ?? {})) {
        if (!own(m.configuration, k)) fail('UNKNOWN_CONFIG');
        const f = m.configuration[k];
        if (f.secret) fail('SECRET_CONFIG_UNSUPPORTED');
        if (!types[f.type](v) || (typeof v === 'string' && v.length > 2000)) fail('CONFIG_TYPE');
        out[k] = v;
      }
      a.config = out;
      target = a.id;
      break;
    }

    case 'user-add': {
      const name = text(input.name, 60);
      if (
        !/^[a-zA-Z0-9_.-]{3,60}$/.test(name) ||
        name === bootstrap(env).name ||
        state.users.some((u) => u.name === name) ||
        state.users.length >= 50
      ) {
        fail('USER_CONFLICT');
      }
      const id = randomUUID();
      state.users.push({
        id,
        name,
        role: input.role === 'admin' ? 'admin' : 'viewer',
        password: passwordHash(input.password),
        rev: randomUUID(),
        createdAt: now(),
      });
      target = id;
      break;
    }

    case 'user-remove': {
      if (input.id === user.id) fail('CANNOT_REMOVE_SELF');
      const i = state.users.findIndex((u) => u.id === input.id);
      if (i < 0) fail('USER_NOT_FOUND');
      state.users.splice(i, 1);
      clearUserIdentity(state, input.id);
      target = input.id;
      break;
    }

    default:
      fail('OPERATION_UNSUPPORTED', 403);
  }

  if (Buffer.byteLength(JSON.stringify(state)) > 480000) fail('CATALOG_STORAGE_LIMIT');
  return { id: randomUUID(), action, actor: user.name, target, createdAt: now() };
}
