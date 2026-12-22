import { localConflict, localInstallerBlocked } from '../../../packages/contracts/fleet-dispatch.mjs';
import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { open, stat, unlink, statfs } from 'node:fs/promises';
import { join } from 'node:path';
import { actor, fail } from './catalog.mjs';
import { MAX_PACKAGE } from '../../../packages/contracts/npkg2.mjs';
import { validateConfigEnvelope } from '../../../packages/contracts/config-envelope.mjs';
import { hostCapacityLimits, readHostMemInfo } from '../../../packages/contracts/host-capacity.mjs';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export const incoming = (id, root = '/installer-incoming') => {
  if (!uuid.test(id)) fail('UPLOAD_ID');
  return join(root, id + '.npkg');
};

const json = (v, status = 200) => Response.json(v, { status, headers: { 'Cache-Control': 'no-store' } });

const token = (req) =>
  req.headers
    .get('cookie')
    ?.split(';')
    .map((x) => x.trim())
    .find((x) => x.startsWith('np_session='))
    ?.slice(11);

const audit = (user, action, target) => ({
  id: randomUUID(),
  actor: user.name,
  action,
  target,
  createdAt: new Date().toISOString(),
});

export function resourceSummary(s, fs, env = process.env, memInfo = null) {
  const native = s.apps.filter((a) => a.installer?.kind === 'native');
  const activeNative = native.filter((a) => a.managed?.status === 'RUNNING');
  const lim = hostCapacityLimits(env);
  const memOf = (a) => a.resourceOverride?.memory ?? a.installer.memory ?? 0;
  const cpuOf = (a) => a.resourceOverride?.cpu ?? a.installer.cpu ?? 0;
  const limit = {
    containers: lim.maxApps,
    memoryMiB: lim.maxMemoryMiB,
    cpu: lim.maxCpu,
    maxAppMemoryMiB: lim.maxAppMemoryMiB,
    maxAppCpu: lim.maxAppCpu,
    maxInstalled: lim.maxInstalled,
    minFreeMiB: lim.minFreeMiB,
    profile: lim.profile,
    profileLabel: lim.label,
  };
  const diskTotalBytes =
    typeof fs?.blocks === 'number' && typeof fs?.bsize === 'number' ? fs.blocks * fs.bsize : null;
  return {
    limit,
    reserved: {
      containers: native.length,
      memoryMiB: native.reduce((n, a) => n + memOf(a), 0),
      cpu: Math.round(native.reduce((n, a) => n + cpuOf(a), 0) * 100) / 100,
    },
    active: {
      containers: activeNative.length,
      memoryMiB: activeNative.reduce((n, a) => n + memOf(a), 0),
      cpu: Math.round(activeNative.reduce((n, a) => n + cpuOf(a), 0) * 100) / 100,
    },
    running: activeNative.length,
    static: s.apps.filter((a) => a.installer?.kind === 'static').length,
    diskFreeBytes: fs.bavail * fs.bsize,
    diskTotalBytes,
    diskReserveBytes: 5 * 1024 ** 3,
    hostMemory: memInfo,
  };
}

export function publicInstallerJob(j) {
  if (!j) return null;
  const { configEnvelope, ...safe } = j;
  return safe;
}

export function rememberJob(s) {
  if (s.installerJob) {
    s.installerHistory = [
      publicInstallerJob(s.installerJob),
      ...(s.installerHistory ?? []).map(publicInstallerJob),
    ].slice(0, 50);
  }
}

const STALE_UPLOAD_MS = 30 * 60 * 1000;
const STALE_RUNNING_RESET_MS = 10 * 60 * 1000;

export function isJobExpired(j, now = Date.now()) {
  if (!j || typeof j !== 'object') return false;
  if (j.status === 'AWAITING_CONFIG' && j.expiresAt) {
    const exp = Date.parse(j.expiresAt);
    if (Number.isFinite(exp) && exp <= now) return true;
  }
  if (j.status === 'UPLOADING' && j.createdAt) {
    const created = Date.parse(j.createdAt);
    if (Number.isFinite(created) && now - created > STALE_UPLOAD_MS) return true;
  }
  return false;
}

export function expireStaleJob(s, now = Date.now()) {
  if (!isJobExpired(s?.installerJob, now)) return false;
  s.installerJob.status = 'CANCELLED';
  s.installerJob.error = 'JOB_EXPIRED';
  s.installerJob.finishedAt = new Date(now).toISOString();
  rememberJob(s);
  s.installerJob = null;
  return true;
}

export const pending = (j, now = Date.now()) =>
  !isJobExpired(j, now) && ['UPLOADING', 'AWAITING_CONFIG', 'QUEUED', 'RUNNING', 'NEEDS_ATTENTION'].includes(j?.status);

const admin = (s, req, env) => {
  const u = actor(s, token(req), env);
  if (u?.role !== 'admin') fail('FORBIDDEN', 403);
  return u;
};

const sha256 = (v) => createHash('sha256').update(String(v)).digest('hex');

function deployTokenAllowsApp(dt, appId) {
  if (!dt || !appId) return false;
  if (dt.isMcpKey) {
    return !dt.allowedApps.length || dt.allowedApps.includes(appId);
  }
  return dt.appId === appId;
}

function deployTokenAuth(s, req) {
  const auth = req.headers.get('authorization') || '';
  const isLegacyDeploy = auth.startsWith('Bearer ailab_dep_');
  const isMcpKey = auth.startsWith('Bearer oi_mcp_');
  if (!isLegacyDeploy && !isMcpKey) return null;
  if (req.headers.has('cookie')) fail('DEPLOY_TOKEN_NO_COOKIE', 403);
  const raw = auth.slice(7).trim();
  if (raw.length < 24 || raw.length > 160) fail('DEPLOY_TOKEN_INVALID', 401);
  const h = sha256(raw);
  if (isMcpKey) {
    if (s.mcpDisabled === true) fail('MCP_GLOBALLY_DISABLED', 503);
    const entry = (s.mcpKeys ?? []).find((k) => {
      if (typeof k.tokenHash !== 'string' || k.tokenHash.length !== h.length) return false;
      return timingSafeEqual(Buffer.from(k.tokenHash), Buffer.from(h));
    });
    if (!entry) fail('DEPLOY_TOKEN_INVALID', 401);
    if (Date.parse(entry.expiresAt) <= Date.now()) fail('DEPLOY_TOKEN_EXPIRED', 401);
    if (entry.scopes?.nativeUpgrade !== true) fail('MCP_NATIVE_UPGRADE_DISABLED', 403);
    return {
      id: entry.id,
      appId: null,
      isMcpKey: true,
      allowedApps: Array.isArray(entry.allowedApps) ? entry.allowedApps : [],
      scopes: entry.scopes ?? {},
      name: `mcp:${entry.name}`,
    };
  }
  const entry = (s.deployTokens ?? []).find((t) => {
    if (typeof t.tokenHash !== 'string' || t.tokenHash.length !== h.length) return false;
    return timingSafeEqual(Buffer.from(t.tokenHash), Buffer.from(h));
  });
  if (!entry) fail('DEPLOY_TOKEN_INVALID', 401);
  if (Date.parse(entry.expiresAt) <= Date.now()) fail('DEPLOY_TOKEN_EXPIRED', 401);
  return { id: entry.id, appId: entry.appId, isMcpKey: false, allowedApps: [entry.appId], scopes: { logs: true }, name: `deploy-token:${entry.appId}` };
}

async function smallBody(req, limit) {
  let n = 0;
  const chunks = [];
  for await (const c of req.body ?? []) {
    n += c.length;
    if (n > limit) fail('BODY_TOO_LARGE', 413);
    chunks.push(c);
  }
  return Buffer.concat(chunks);
}

function parseApprovedCapabilities(raw) {
  if (raw === undefined) return undefined;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) fail('CAPABILITIES_INVALID');
  const allowed = ['database', 'storage'];
  if (Object.keys(raw).some((k) => !allowed.includes(k))) fail('CAPABILITIES_INVALID');
  const out = {};
  if (raw.database !== undefined) {
    if (typeof raw.database !== 'boolean') fail('CAPABILITIES_INVALID');
    out.database = raw.database;
  }
  if (raw.storage !== undefined) {
    if (typeof raw.storage !== 'boolean') fail('CAPABILITIES_INVALID');
    out.storage = raw.storage;
  }
  return out;
}

function mapInstallerApp(a) {
  return {
    id: a.id,
    name: a.name,
    description: a.description || '',
    category: a.category || '其他',
    visible: Boolean(a.visible),
    version: a.version,
    kind: a.installer.kind,
    status: a.managed.status,
    basePath: a.managed.basePath,
    adminPath: a.adminPath || a.installer.adminPath || null,
    icon: a.icon || a.installer.icon || null,
    auth: a.installer.auth === true,
    ai: a.installer.ai === true,
    appData: a.installer.appData === true,
    appFiles: a.installer.appFiles === true,
    spa: a.installer.spa === true,
    publicConfig: a.publicConfig ?? {},
    configuredKeys: a.configuredKeys ?? [],
    database: a.installer.database ?? null,
    dbDataVersion: a.installer.dbSchema?.dataVersion ?? a.installer.dbDataVersion ?? null,
    dbRevision: a.installer.dbSchema?.migrations?.length ?? null,
    previousDbRevision: a.previousRelease?.spec?.dbSchema?.migrations?.length ?? null,
    configuration: a.installer.configuration ?? null,
    manifestDigest: a.installer.manifestDigest,
    storage: a.installer.storage ?? null,
    storageSnapshot: a.storageSnapshot ?? null,
    databaseSnapshot: a.databaseSnapshot ?? null,
    stateSnapshot: a.stateSnapshot ?? null,
    canRestorePreviousState: !!(
      a.previousRelease &&
      (a.installer.database || a.installer.storage) &&
      (!a.installer.database || a.previousRelease.dbSnapshot) &&
      (!a.installer.storage || a.previousRelease.snapshot)
    ),
    archivedRelease: !!a.releaseArchive,
    previousVersion: a.previousRelease?.spec?.version ?? null,
    memory: a.resourceOverride?.memory ?? a.installer.memory,
    cpu: a.resourceOverride?.cpu ?? a.installer.cpu,
    declaredMemory: a.installer.memory,
    declaredCpu: a.installer.cpu,
    resourceOverride: a.resourceOverride ?? null,
    visibility: a.visibility || 'public',
  };
}

function validateLifecycleTransition(a, operation, input) {
  const validOps = [
    'start',
    'stop',
    'uninstall',
    'rollback',
    'rollback-data',
    'backup-data',
    'restore-data',
    'backup-db',
    'restore-db',
    'backup-state',
    'restore-state',
  ];
  if (!a || !validOps.includes(operation)) return false;

  if (a.installer.database) {
    if (operation === 'uninstall') return input?.confirmDatabaseRetain === true;
    const curVer = a.installer.dbSchema?.dataVersion ?? a.installer.dbDataVersion;
    const curRev = a.installer.dbSchema?.migrations?.length ?? null;
    const prevRev = a.previousRelease?.spec?.dbSchema?.migrations?.length ?? null;
    if (operation === 'rollback' && (!curVer || curRev !== prevRev)) {
      return false;
    }
  }

  if (a.installer.storage && !a.installer.storage.dataVersion && operation === 'rollback') {
    return false;
  }

  if (['backup-state', 'restore-state'].includes(operation)) {
    if (!a.installer.database || !a.installer.storage || a.managed.status !== 'STOPPED') return false;
    if (operation === 'restore-state' && (!a.stateSnapshot || input.confirmDataRestore !== true)) return false;
  }

  if (operation === 'rollback-data') {
    if (input.confirmDataRestore !== true) return false;
    if (!a.installer.database && !a.installer.storage) return false;
    if (a.installer.database && !a.previousRelease?.dbSnapshot) return false;
    if (a.installer.storage && !a.previousRelease?.snapshot) return false;
  }

  if (['backup-db', 'restore-db'].includes(operation)) {
    if (!a.installer.database || a.installer.storage || a.managed.status !== 'STOPPED') return false;
    if (operation === 'restore-db' && !a.databaseSnapshot) return false;
  }

  if (['backup-data', 'restore-data'].includes(operation)) {
    if (!a.installer.storage || a.installer.database || a.managed.status !== 'STOPPED') return false;
    if (operation === 'restore-data' && !a.storageSnapshot) return false;
  }

  if (operation === 'start' && a.managed.status !== 'STOPPED') return false;
  if (operation === 'stop' && a.managed.status !== 'RUNNING') return false;
  if (operation === 'uninstall' && !['RUNNING', 'STOPPED', 'NEEDS_ATTENTION', 'INSTALLING', 'FAILED'].includes(a.managed.status)) {
    return false;
  }
  if (['rollback', 'rollback-data'].includes(operation) && (!a.releaseArchive || !a.previousRelease || a.managed.status !== 'RUNNING')) {
    return false;
  }

  return true;
}

export async function installerHandler(req, store, env = process.env, { statfsImpl = statfs, fetchImpl = fetch } = {}) {
  try {
    const root = env.NP_INSTALLER_INCOMING || '/installer-incoming';
    const file = (id) => incoming(id, root);

    if (
      env.NP_INSTALLER_ENABLED !== 'true' ||
      env.NP_MANAGED_ENABLED === 'true' ||
      env.NP_STORAGE !== 'postgres' ||
      !env.NP_SESSION_SECRET ||
      !env.NP_ADMIN_PASSWORD_HASH
    ) {
      fail('INSTALLER_DISABLED', 503);
    }

    const initialRead = await store.read();
    const depToken = deployTokenAuth(initialRead, req);
    if (!depToken) admin(initialRead, req, env);

    if (req.method === 'GET') {
      const s = await store.read();
      if (depToken) {
        const dt = deployTokenAuth(s, req);
        const queryAppId = new URL(req.url, 'http://localhost').searchParams.get('appId') || '';
        const scopedAppId = dt.isMcpKey ? queryAppId || (dt.allowedApps.length === 1 ? dt.allowedApps[0] : '') : dt.appId;
        if (dt.isMcpKey && scopedAppId && !deployTokenAllowsApp(dt, scopedAppId)) {
          fail('DEPLOY_TOKEN_SCOPE_MISMATCH', 403);
        }
        const target = scopedAppId ? s.apps.find((a) => a.id === scopedAppId && a.installer) : null;
        const recentJobs = scopedAppId
          ? (s.installerHistory ?? [])
              .filter((h) => h?.appId === scopedAppId)
              .slice(0, 10)
              .map(publicInstallerJob)
          : [];
        const diag = scopedAppId && s.installerDiagnostics?.appId === scopedAppId ? s.installerDiagnostics : null;
        return json({
          appId: scopedAppId || null,
          job: scopedAppId && s.installerJob?.appId === scopedAppId ? publicInstallerJob(s.installerJob) : null,
          recentJobs,
          app: target ? mapInstallerApp(target) : null,
          diagnostics: diag,
          diagnosticPending: Boolean(scopedAppId && s.installerDiagnosticRequest?.appId === scopedAppId),
        });
      }
      admin(s, req, env);
      const [fs, memInfo] = await Promise.all([statfsImpl(root), readHostMemInfo()]);
      return json({
        job: isJobExpired(s.installerJob) ? null : publicInstallerJob(s.installerJob),
        history: (s.installerHistory ?? []).map(publicInstallerJob),
        configKey: s.installerConfigKey ?? null,
        resources: resourceSummary(s, fs, env, memInfo),
        apps: s.apps.filter((a) => a.installer).map(mapInstallerApp),
        retainedResources: s.retainedResources ?? [],
        deployTokens: (s.deployTokens ?? []).map(({ tokenHash, ...t }) => t),
        diagnostics: s.installerDiagnostics ?? null,
        diagnosticPending: Boolean(s.installerDiagnosticRequest),
      });
    }

    if (req.method !== 'POST' || (!depToken && req.headers.get('origin') !== env.NP_PUBLIC_ORIGIN)) {
      fail('ORIGIN_REJECTED', 403);
    }

    const op = req.headers.get('x-installer-action');
    if (depToken && !['begin', 'chunk', 'submit', 'cancel', 'diagnostics', 'probe'].includes(op)) {
      fail('FORBIDDEN', 403);
    }

    if (op === 'chunk') {
      const id = req.headers.get('x-upload-id');
      const offset = Number(req.headers.get('x-offset'));
      const data = await smallBody(req, 4 * 1024 ** 2);
      if (!Number.isSafeInteger(offset) || offset < 0 || !data.length) fail('CHUNK_INVALID');

      return json(
        await store.transact(async (s) => {
          const dt = deployTokenAuth(s, req);
          if (!dt) admin(s, req, env);
          const j = s.installerJob;
          if (
            j?.id !== id ||
            j.status !== 'UPLOADING' ||
            j.offset !== offset ||
            offset + data.length > j.size ||
            (dt && !deployTokenAllowsApp(dt, j.appId))
          ) {
            fail('UPLOAD_CONFLICT', 409);
          }
          const f = await open(file(id), 'r+');
          try {
            if ((await f.stat()).size !== offset) fail('UPLOAD_FILE_MISMATCH', 409);
            let n = 0;
            while (n < data.length) {
              n += (await f.write(data, n, data.length - n, offset + n)).bytesWritten;
            }
            await f.sync();
          } finally {
            await f.close();
          }
          j.offset += data.length;
          return { value: { offset: j.offset } };
        })
      );
    }

    const maxBody = ['submit', 'rotate-submit'].includes(op) ? 768 * 1024 : 4096;
    const rawBody = await smallBody(req, maxBody);
    const input = rawBody.length ? JSON.parse(rawBody.toString('utf8')) : {};

    if (op === 'probe') {
      const s = await store.read();
      const dt = deployTokenAuth(s, req);
      if (!dt) admin(s, req, env);
      const targetId = dt ? (dt.isMcpKey ? String(input.appId || '') : dt.appId) : String(input.appId || '');
      if (dt && !dt.isMcpKey && input.appId && input.appId !== dt.appId) {
        fail('DEPLOY_TOKEN_SCOPE_MISMATCH', 403);
      }
      if (dt && dt.isMcpKey && !deployTokenAllowsApp(dt, targetId)) {
        fail('DEPLOY_TOKEN_SCOPE_MISMATCH', 403);
      }
      const a = s.apps.find((x) => x.id === targetId && x.installer);
      if (!a) fail('APP_NOT_FOUND', 404);
      const publicOrigin = (env.NP_PUBLIC_ORIGIN || new URL(req.url, 'http://localhost').origin).replace(/\/+$/, '');
      const validSlug = typeof a.installer.slug === 'string' && /^[a-z][a-z0-9-]{1,39}$/.test(a.installer.slug);
      const internalOrigin =
        env.NP_PROBE_MODE === 'public' || !validSlug
          ? null
          : a.installer.kind === 'static'
            ? 'http://installer-static:8080'
            : `http://np-app-${a.installer.slug}:3000`;
      const probeEndpoint = async (path, expectJson = false) => {
        const publicUrl = `${publicOrigin}${path}`;
        const candidates = internalOrigin
          ? [
              { url: `${internalOrigin}${path}`, via: 'internal' },
              { url: publicUrl, via: 'public' },
            ]
          : [{ url: publicUrl, via: 'public' }];
        const started = Date.now();
        let lastErr = null;
        for (const c of candidates) {
          try {
            const res = await fetchImpl(c.url, {
              method: 'GET',
              redirect: 'manual',
              signal: AbortSignal.timeout(5000),
            });
            const latencyMs = Date.now() - started;
            let body = null;
            if (expectJson) {
              try {
                body = await res.json();
              } catch {
                body = null;
              }
            }
            const ok = expectJson
              ? res.status === 200 &&
                body?.status === 'ok' &&
                body.appId === a.id &&
                body.version === a.version &&
                body.basePath === a.installer.basePath
              : res.status >= 200 && res.status < 400;
            return { url: publicUrl, via: c.via, ok, status: res.status, latencyMs, ...(expectJson ? { body } : {}) };
          } catch (err) {
            lastErr = err;
          }
        }
        return {
          url: publicUrl,
          via: candidates[candidates.length - 1].via,
          ok: false,
          status: 0,
          latencyMs: Date.now() - started,
          error: lastErr?.message || 'PROBE_FAILED',
        };
      };

      const healthPath = a.installer.healthPath || `${a.installer.basePath}${a.installer.kind === 'static' ? '/ailab-health.json' : '/api/health'}`;
      const health = await probeEndpoint(healthPath, true);
      const ready =
        a.installer.database === 'postgresql'
          ? await probeEndpoint(a.installer.readyPath || `${a.installer.basePath}/api/ready`, true)
          : null;
      const rootRes = await probeEndpoint(`${a.installer.basePath}/`, false);
      return json({
        appId: a.id,
        slug: a.installer.slug,
        version: a.version,
        kind: a.installer.kind,
        status: a.managed?.status || 'UNKNOWN',
        basePath: a.installer.basePath,
        probedAt: new Date().toISOString(),
        ok: Boolean(health.ok && (!ready || ready.ok) && rootRes.ok),
        health,
        ready,
        root: rootRes,
      });
    }

    return json(
      await store.transact(async (s) => {
        const dt = deployTokenAuth(s, req);
        const u = dt ? { name: dt.name } : admin(s, req, env);
        if (op !== 'rotate-submit') {
          expireStaleJob(s);
        }
        const j = s.installerJob;

        if (op === 'deploy-token-create') {
          if (dt) fail('FORBIDDEN', 403);
          const a = s.apps.find((x) => x.id === input.appId && x.installer);
          if (!a) fail('APP_NOT_FOUND', 404);
          const ttlDays = Math.min(Math.max(Number.parseInt(String(input.ttlDays ?? 30), 10) || 30, 1), 365);
          const rawToken = 'ailab_dep_' + randomBytes(28).toString('base64url');
          const id = randomUUID();
          const nowIso = new Date().toISOString();
          const expiresAt = new Date(Date.now() + ttlDays * 86400000).toISOString();
          s.deployTokens = (s.deployTokens ?? []).filter((t) => t.appId !== a.id);
          if (s.deployTokens.length >= 30) fail('DEPLOY_TOKEN_LIMIT', 409);
          s.deployTokens.push({
            id,
            appId: a.id,
            tokenHash: sha256(rawToken),
            createdAt: nowIso,
            expiresAt,
            createdBy: u.name,
          });
          return {
            value: { id, appId: a.id, token: rawToken, expiresAt },
            audit: audit(u, 'installer-deploy-token-create', a.id),
          };
        }

        if (op === 'deploy-token-revoke') {
          if (dt) fail('FORBIDDEN', 403);
          const appId = String(input.appId || '');
          const before = (s.deployTokens ?? []).length;
          s.deployTokens = (s.deployTokens ?? []).filter((t) => t.appId !== appId);
          if (s.deployTokens.length === before) fail('DEPLOY_TOKEN_NOT_FOUND', 404);
          return { value: { ok: true }, audit: audit(u, 'installer-deploy-token-revoke', appId) };
        }

        if (
          ['begin', 'rotate-begin', 'lifecycle', 'update-resources'].includes(op) &&
          (localInstallerBlocked(s) || localConflict(s, input.appId ?? input.id))
        ) {
          fail('FLEET_INSTALLER_CONFLICT', 409);
        }

        if (op === 'rotate-begin') {
          if (pending(j)) fail('INSTALLER_BUSY', 409);
          const a = s.apps.find((x) => x.id === input.appId && x.installer?.configuration);
          if (!a || !a.releaseArchive || !s.installerConfigKey || !['RUNNING', 'STOPPED'].includes(a.managed.status)) {
            fail('APP_CONFIG_ROTATION_STATE_CONFLICT', 409);
          }
          rememberJob(s);
          s.installerJob = {
            id: randomUUID(),
            appId: a.id,
            operation: 'rotate-config',
            status: 'AWAITING_CONFIG',
            manifestDigest: a.installer.manifestDigest,
            createdAt: new Date().toISOString(),
            expiresAt: new Date(Date.now() + 600000).toISOString(),
          };
          return { value: publicInstallerJob(s.installerJob), audit: audit(u, 'installer-rotate-begin', a.id) };
        }

        if (['rotate-submit', 'rotate-cancel'].includes(op)) {
          if (j?.id !== input.id || j.operation !== 'rotate-config' || j.status !== 'AWAITING_CONFIG') {
            fail('APP_CONFIG_ROTATION_STATE_CONFLICT', 409);
          }
          if (op === 'rotate-cancel') {
            j.status = 'CANCELLED';
          } else {
            if (Date.parse(j.expiresAt) <= Date.now() || !s.installerConfigKey) {
              fail('APP_CONFIG_ROTATION_EXPIRED', 409);
            }
            try {
              validateConfigEnvelope(input.configEnvelope);
            } catch {
              fail('APP_CONFIG_ENVELOPE_INVALID');
            }
            if (
              input.configEnvelope.keyId !== s.installerConfigKey.id ||
              input.configEnvelope.digest !== j.manifestDigest
            ) {
              fail('APP_CONFIG_ENVELOPE_BINDING_MISMATCH', 409);
            }
            j.configEnvelope = input.configEnvelope;
            if (input.keepExistingSecrets === true) {
              j.keepExistingSecrets = true;
            }
            j.status = 'QUEUED';
          }
          return { value: publicInstallerJob(j), audit: audit(u, 'installer-' + op, j.appId) };
        }

        if (op === 'begin') {
          if (pending(j)) fail('INSTALLER_BUSY', 409);
          if (!Number.isSafeInteger(input.size) || input.size < 16 || input.size > MAX_PACKAGE) {
            fail('PACKAGE_SIZE', 413);
          }
          const operation = input.operation ?? 'install';
          if (!['install', 'upgrade', 'attach'].includes(operation)) fail('OPERATION_UNSUPPORTED');
          if (dt && (operation !== 'upgrade' || !deployTokenAllowsApp(dt, input.appId))) {
            fail('DEPLOY_TOKEN_SCOPE_MISMATCH', 403);
          }

          if (operation !== 'install') {
            const a = s.apps.find((x) => x.id === input.appId && x.installer);
            if (
              !a ||
              (a.installer.database && !(a.installer.dbSchema?.dataVersion || a.installer.dbDataVersion)) ||
              (operation === 'upgrade' && a.installer.storage && !a.installer.storage.dataVersion) ||
              a.managed.status !== 'RUNNING' ||
              (operation === 'upgrade' && !a.releaseArchive) ||
              (operation === 'attach' && a.releaseArchive)
            ) {
              fail('INSTALLER_STATE_CONFLICT', 409);
            }
          }

          const fs = await statfsImpl(root);
          if (fs.bavail * fs.bsize < input.size + 5 * 1024 ** 3) fail('HOST_DISK_LOW');
          const id = randomUUID();
          const f = await open(file(id), 'wx', 0o640);
          await f.close();
          rememberJob(s);
          s.installerJob = {
            id,
            status: 'UPLOADING',
            operation,
            ...(operation === 'install' ? {} : { appId: input.appId }),
            size: input.size,
            offset: 0,
            createdAt: new Date().toISOString(),
          };
          return { value: s.installerJob, audit: audit(u, 'installer-upload', id) };
        }

        if (op === 'submit' || op === 'cancel') {
          if (j?.id !== input.id || j.status !== 'UPLOADING' || (dt && !deployTokenAllowsApp(dt, j.appId))) fail('UPLOAD_CONFLICT', 409);
          if (op === 'submit') {
            if (j.offset !== j.size || (await stat(file(j.id))).size !== j.size || input.trusted !== true) {
              fail('UPLOAD_INCOMPLETE');
            }
            if (dt) {
              const target = s.apps.find((x) => x.id === j.appId && x.installer);
              if (!target) fail('APP_NOT_FOUND', 404);
              j.byDeployToken = true;
              if (dt.isMcpKey) j.byMcpKey = dt.id;
              // Scoped deploy token inherits ALREADY-approved stateful capabilities only; never escalates privileges.
              const inherited = {
                ...(target.installer.database ? { database: true } : {}),
                ...(target.installer.storage ? { storage: true } : {}),
              };
              if (Object.keys(inherited).length) j.approvedCapabilities = inherited;
            } else {
              const approvedCapabilities = parseApprovedCapabilities(input.approvedCapabilities);
              if (approvedCapabilities && Object.keys(approvedCapabilities).length) {
                j.approvedCapabilities = approvedCapabilities;
              }
            }
            if (input.reuseRetainedData === true) {
              j.reuseRetainedData = true;
            } else if (input.freshRetainedData === true) {
              j.freshRetainedData = true;
            }
            if (['auto', 'stopped', 'strict'].includes(input.startMode)) {
              j.startMode = input.startMode;
            }
            if (input.configEnvelope !== undefined) {
              if (j.operation === 'attach' || !s.installerConfigKey) {
                fail('APP_CONFIG_INGRESS_DISABLED', 409);
              }
              try {
                validateConfigEnvelope(input.configEnvelope);
              } catch {
                fail('APP_CONFIG_ENVELOPE_INVALID');
              }
              if (input.configEnvelope.keyId !== s.installerConfigKey.id) {
                fail('APP_CONFIG_KEY_CHANGED', 409);
              }
              j.configEnvelope = input.configEnvelope;
            }
            j.status = 'QUEUED';
          } else {
            await unlink(file(j.id)).catch((e) => {
              if (e.code !== 'ENOENT') throw e;
            });
            j.status = 'CANCELLED';
          }
          return { value: publicInstallerJob(j), audit: audit(u, 'installer-' + op, j.id) };
        }

        if (op === 'diagnostics') {
          if (dt && dt.isMcpKey && dt.scopes?.logs === false) {
            fail('FORBIDDEN', 403);
          }
          if (dt && !dt.isMcpKey && input.appId && input.appId !== dt.appId) {
            fail('DEPLOY_TOKEN_SCOPE_MISMATCH', 403);
          }
          const targetId = dt ? (dt.isMcpKey ? String(input.appId || '') : dt.appId) : String(input.appId || '');
          if (dt && dt.isMcpKey && !deployTokenAllowsApp(dt, targetId)) {
            fail('DEPLOY_TOKEN_SCOPE_MISMATCH', 403);
          }
          const a = s.apps.find((x) => x.id === targetId && x.installer);
          if (!a) fail('APP_NOT_FOUND', 404);
          if (
            dt &&
            s.installerDiagnosticRequest &&
            s.installerDiagnosticRequest.appId !== targetId &&
            Date.now() - Date.parse(s.installerDiagnosticRequest.requestedAt || '') < 30000
          ) {
            fail('DIAGNOSTICS_BUSY', 409);
          }
          const requestedAt = new Date().toISOString();
          s.installerDiagnosticRequest = {
            id: randomUUID(),
            appId: a.id,
            requestedAt,
          };
          return { value: { queued: true, appId: a.id, requestedAt }, audit: audit(u, 'installer-diagnostics', a.id) };
        }

        if (op === 'purge-retained') {
          if (pending(j)) fail('INSTALLER_BUSY', 409);
          const appId = input.appId;
          if (typeof appId !== 'string' || input.confirmAppId !== appId) {
            fail('PURGE_CONFIRMATION_REQUIRED', 409);
          }
          if (s.apps.some((x) => x.id === appId)) {
            fail('APP_STILL_INSTALLED', 409);
          }
          const entry = (s.retainedResources ?? []).find((x) => x.appId === appId);
          if (!entry) fail('RETAINED_RESOURCE_NOT_FOUND', 404);
          rememberJob(s);
          s.installerJob = {
            id: randomUUID(),
            appId,
            operation: 'purge-retained',
            status: 'QUEUED',
            createdAt: new Date().toISOString(),
          };
          return { value: s.installerJob, audit: audit(u, 'installer-purge-retained', appId) };
        }

        if (op === 'update-resources') {
          if (pending(j)) fail('INSTALLER_BUSY', 409);
          const a = s.apps.find((x) => x.id === input.id && x.installer?.kind === 'native');
          if (!a || !['RUNNING', 'STOPPED'].includes(a.managed?.status)) {
            fail('INSTALLER_STATE_CONFLICT', 409);
          }
          const lim = hostCapacityLimits(env);
          const memory = Number(input.memory);
          const cpu = Math.round(Number(input.cpu) * 100) / 100;
          if (
            !Number.isInteger(memory) ||
            memory < 128 ||
            memory > lim.maxAppMemoryMiB ||
            !Number.isFinite(cpu) ||
            cpu < 0.1 ||
            cpu > lim.maxAppCpu
          ) {
            fail('RESOURCE_LIMIT_INVALID', 400);
          }
          rememberJob(s);
          s.installerJob = {
            id: randomUUID(),
            appId: a.id,
            operation: 'update-resources',
            memory,
            cpu,
            status: 'QUEUED',
            createdAt: new Date().toISOString(),
          };
          return { value: s.installerJob, audit: audit(u, 'installer-update-resources', a.id) };
        }

        if (op === 'reset-job') {
          expireStaleJob(s);
          const cur = s.installerJob;
          if (!cur) return { value: { reset: false } };
          if (cur.status === 'RUNNING') {
            const started = Date.parse(cur.createdAt || '');
            if (!Number.isFinite(started) || Date.now() - started < STALE_RUNNING_RESET_MS) {
              fail('INSTALLER_JOB_ACTIVELY_RUNNING', 409);
            }
          }
          const removedId = cur.id;
          const wasUploading = cur.status === 'UPLOADING';
          const alreadyTerminal = ['FAILED', 'SUCCEEDED', 'CANCELLED'].includes(cur.status);
          if (!alreadyTerminal) {
            cur.status = 'CANCELLED';
            cur.error = 'OPERATOR_RESET';
            cur.finishedAt = new Date().toISOString();
          }
          rememberJob(s);
          s.installerJob = null;
          if (wasUploading) {
            await unlink(file(removedId)).catch(() => {});
          }
          return { value: { reset: true, id: removedId }, audit: audit(u, 'installer-reset-job', cur.appId || removedId) };
        }

        if (op === 'force-uninstall') {
          expireStaleJob(s);
          const a = s.apps.find((x) => x.id === input.id && x.installer);
          if (!a) fail('APP_NOT_FOUND', 404);
          const cur = s.installerJob;
          if (cur && ['QUEUED', 'RUNNING'].includes(cur.status) && cur.appId !== a.id) {
            fail('INSTALLER_BUSY', 409);
          }
          if (cur && ['NEEDS_ATTENTION', 'UPLOADING', 'AWAITING_CONFIG', 'QUEUED'].includes(cur.status)) {
            if (cur.status === 'UPLOADING') {
              await unlink(file(cur.id)).catch(() => {});
            }
            cur.status = 'CANCELLED';
            cur.error = 'SUPERSEDED_BY_FORCE_UNINSTALL';
            cur.finishedAt = new Date().toISOString();
            rememberJob(s);
            s.installerJob = null;
          } else if (cur?.status === 'RUNNING') {
            fail('INSTALLER_JOB_ACTIVELY_RUNNING', 409);
          }
          const purgeData = input.purgeData === true;
          rememberJob(s);
          s.installerJob = {
            id: randomUUID(),
            appId: a.id,
            operation: 'force-uninstall',
            purgeData,
            confirmDatabaseRetain: !purgeData,
            status: 'QUEUED',
            createdAt: new Date().toISOString(),
          };
          return { value: s.installerJob, audit: audit(u, 'installer-force-uninstall', a.id) };
        }

        if (op === 'lifecycle') {
          expireStaleJob(s);
          const curJob = s.installerJob;
          if (pending(curJob)) fail('INSTALLER_BUSY', 409);
          const a = s.apps.find((x) => x.id === input.id && x.installer);
          const operation = input.operation;
          if (
            ['restore-data', 'restore-db', 'restore-state', 'rollback-data'].includes(operation) &&
            input.confirmDataRestore !== true
          ) {
            fail('DATA_RESTORE_CONFIRMATION_REQUIRED', 409);
          }
          if (!validateLifecycleTransition(a, operation, input)) {
            fail('INSTALLER_STATE_CONFLICT', 409);
          }
          rememberJob(s);
          s.installerJob = {
            id: randomUUID(),
            appId: a.id,
            operation,
            ...(input.confirmDatabaseRetain === true ? { confirmDatabaseRetain: true } : {}),
            status: 'QUEUED',
            createdAt: new Date().toISOString(),
          };
          return { value: s.installerJob, audit: audit(u, 'installer-' + operation, a.id) };
        }

        fail('OPERATION_UNSUPPORTED');
      })
    );
  } catch (e) {
    return json({ error: e.status ? e.message : 'INSTALLER_REQUEST_FAILED' }, e.status || 500);
  }
}
