// OpenInfinite V1.2.1 — Built-in Remote Streamable HTTP MCP (`/api/mcp`)
// & Scoped Platform Agent Key Management (`/api/mcp/keys`).
//
// Security invariants (defense-in-depth):
// 1. Strict separation from Admin Console: `oi_mcp_*` keys are ONLY accepted by `/api/mcp`
//    (and optionally `/api/installer` upgrade/probe/logs ONLY when `scopes.nativeUpgrade` is explicitly granted).
//    They can NEVER access `/api/platform`, `/api/ai/admin`, `/api/identity`, `/api/updates`, `/api/mcp/keys`,
//    or uninstall/delete/stop operations.
// 2. Anti-CSRF & anti-same-origin-plugin hijack:
//    - `/api/mcp` strictly rejects ANY request carrying a `Cookie` header (`403 MCP_NO_COOKIE`).
//    - `/api/mcp/keys` requires admin `np_session` + `X-OpenInfinite-Admin: 1` + exact `Origin` +
//      `Referer` starting with `${NP_PUBLIC_ORIGIN}/admin`, preventing malicious static plugins on `/apps/*`
//      from ever creating or revoking MCP keys.
// 3. Least privilege & host safety:
//    - Every key is SHA-256 hashed at rest, compared via `timingSafeEqual`, time-bounded (`1..365` days),
//      instantly revocable, and governed by a global kill-switch (`mcpDisabled`).
//    - `openinfinite_deploy_static` enforces rate limits, file/byte/app count bounds, disk reserve checks,
//      refuses to overwrite existing `native` containers, forbids silent capability escalation beyond scopes,
//      builds a genuine validated Plugin ZIP 2.0 via `buildAppZip`, and queues through the standard Worker.
//    - Every mutating MCP call is recorded in `np_catalog_audit` with `actor: "mcp:<keyName>"`.

import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { mkdtemp, mkdir, writeFile, rm, statfs, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { actor, fail } from './catalog.mjs';
import {
  incoming,
  pending,
  expireStaleJob,
  rememberJob,
  publicInstallerJob,
  resourceSummary,
} from './installer.mjs';
import { buildAppZip } from '../../../packages/contracts/app-zip.mjs';
import { localConflict, localInstallerBlocked, fleetPathReserved } from '../../../packages/contracts/fleet-dispatch.mjs';
import { PLATFORM_VERSION } from '../../../packages/contracts/version.mjs';

export const MCP_KEY_PREFIX = 'oi_mcp_';
export const MCP_MAX_KEYS = 20;
export const MCP_MAX_BODY_BYTES = 8 * 1024 * 1024; // 8 MiB JSON-RPC payload cap
export const MCP_MAX_STATIC_FILES = 200;
export const MCP_MAX_STATIC_FILE_BYTES = 2 * 1024 * 1024; // 2 MiB per file
export const MCP_MAX_STATIC_TOTAL_BYTES = 16 * 1024 * 1024; // 16 MiB total decoded files
export const MCP_RATE_LIMIT_RPC_PER_MIN = 60;
export const MCP_RATE_LIMIT_DEPLOYS_PER_10MIN = 10;

const SLUG_RE = /^[a-z][a-z0-9-]{1,39}$/;
const SEMVER_RE = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const APP_ID_RE = /^[a-z][a-z0-9-]*(\.[a-z][a-z0-9-]*){2,}$/;

const sha256 = (v) => createHash('sha256').update(String(v)).digest('hex');
const json = (v, status = 200, extraHeaders = {}) =>
  Response.json(v, { status, headers: { 'Cache-Control': 'no-store', ...extraHeaders } });

const sessionCookie = (req) =>
  req.headers
    .get('cookie')
    ?.split(';')
    .map((x) => x.trim())
    .find((x) => x.startsWith('np_session='))
    ?.slice(11);

const audit = (actorName, action, target) => ({
  id: randomUUID(),
  actor: actorName,
  action,
  target,
  createdAt: new Date().toISOString(),
});

export function redactSecrets(text, extraToken = '') {
  let s = String(text || '');
  if (extraToken && extraToken.length >= 8) {
    s = s.split(extraToken).join('[REDACTED_TOKEN]');
  }
  s = s.replace(/oi_mcp_[A-Za-z0-9_-]{8,}/g, '[REDACTED_MCP_KEY]');
  s = s.replace(/ailab_dep_[A-Za-z0-9_-]{8,}/g, '[REDACTED_DEPLOY_TOKEN]');
  return s;
}

export function createRateLimiter() {
  const rpcWindows = new Map();
  const deployWindows = new Map();

  function hit(map, key, limit, windowMs, now = Date.now()) {
    const cutoff = now - windowMs;
    const prev = (map.get(key) || []).filter((ts) => ts > cutoff);
    if (prev.length >= limit) {
      map.set(key, prev);
      return false;
    }
    prev.push(now);
    map.set(key, prev);
    // Bound map cardinality
    if (map.size > 500) {
      for (const [k, list] of map.entries()) {
        if (!list.length || list[list.length - 1] <= cutoff) map.delete(k);
      }
    }
    return true;
  }

  return {
    checkRpc(keyId, now = Date.now()) {
      return hit(rpcWindows, keyId, MCP_RATE_LIMIT_RPC_PER_MIN, 60_000, now);
    },
    checkDeploy(keyId, now = Date.now()) {
      return hit(deployWindows, keyId, MCP_RATE_LIMIT_DEPLOYS_PER_10MIN, 600_000, now);
    },
  };
}

const defaultRateLimiter = createRateLimiter();

async function readBoundedBody(req, limit) {
  let n = 0;
  const chunks = [];
  for await (const c of req.body ?? []) {
    n += c.length;
    if (n > limit) fail('BODY_TOO_LARGE', 413);
    chunks.push(c);
  }
  return Buffer.concat(chunks);
}

function assertAdminConsoleRequest(req, env, { requireOrigin = false } = {}) {
  const auth = req.headers.get('authorization') || '';
  if (auth.startsWith(`Bearer ${MCP_KEY_PREFIX}`) || auth.startsWith('Bearer ailab_dep_')) {
    fail('MCP_TOKEN_FORBIDDEN_ON_ADMIN', 403);
  }
  if (!env.NP_SESSION_SECRET || !env.NP_ADMIN_PASSWORD_HASH) {
    fail('AUTH_NOT_CONFIGURED', 503);
  }
  if (req.headers.get('x-openinfinite-admin') !== '1') {
    fail('ADMIN_HEADER_REQUIRED', 403);
  }
  const publicOrigin = String(env.NP_PUBLIC_ORIGIN || '').replace(/\/+$/, '');
  if (!publicOrigin) fail('ORIGIN_NOT_CONFIGURED', 503);
  if (requireOrigin && req.headers.get('origin') !== publicOrigin) {
    fail('ORIGIN_REJECTED', 403);
  }
  const referer = req.headers.get('referer') || '';
  const validAdminReferer =
    referer === `${publicOrigin}/admin` ||
    referer.startsWith(`${publicOrigin}/admin/`) ||
    referer.startsWith(`${publicOrigin}/admin?`) ||
    referer.startsWith(`${publicOrigin}/admin#`);
  if (!validAdminReferer) {
    fail('ADMIN_REFERER_REQUIRED', 403);
  }
}

function normalizeScopes(raw) {
  const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const staticDeploy = src.staticDeploy !== false;
  return {
    staticDeploy,
    staticAi: staticDeploy && src.staticAi !== false,
    staticBaas: staticDeploy && src.staticBaas !== false,
    logs: src.logs !== false,
    nativeUpgrade: src.nativeUpgrade === true,
  };
}

function normalizeAllowedApps(raw) {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw) || raw.length > 50) fail('MCP_ALLOWED_APPS_INVALID', 400);
  const out = [];
  for (const item of raw) {
    if (typeof item !== 'string') fail('MCP_ALLOWED_APPS_INVALID', 400);
    const v = item.trim();
    if (!v) continue;
    if (APP_ID_RE.test(v)) {
      out.push(v);
    } else if (SLUG_RE.test(v)) {
      out.push(`app.ailab.${v}`);
    } else {
      fail('MCP_ALLOWED_APPS_INVALID', 400);
    }
  }
  return Array.from(new Set(out));
}

function publicKeyView(k) {
  return {
    id: k.id,
    name: k.name,
    prefix: k.prefix || `${MCP_KEY_PREFIX}...`,
    scopes: k.scopes,
    defaultAccessMode: k.defaultAccessMode || 'authenticated',
    allowedApps: k.allowedApps ?? [],
    createdAt: k.createdAt,
    expiresAt: k.expiresAt,
    createdBy: k.createdBy,
    lastUsedAt: k.lastUsedAt ?? null,
  };
}

/**
 * Admin-only management API for platform Agent/MCP keys (`/api/mcp/keys`).
 */
export async function mcpKeysHandler(req, store, env = process.env) {
  try {
    assertAdminConsoleRequest(req, env, { requireOrigin: req.method !== 'GET' });
    const publicOrigin = String(env.NP_PUBLIC_ORIGIN || '').replace(/\/+$/, '');

    if (req.method === 'GET') {
      const s = await store.read();
      const u = actor(s, sessionCookie(req), env);
      if (u?.role !== 'admin') fail('FORBIDDEN', 403);
      return json({
        enabled: s.mcpDisabled !== true,
        mcpEndpoint: `${publicOrigin}/api/mcp`,
        keys: (s.mcpKeys ?? []).map(publicKeyView),
        apps: (s.apps ?? [])
          .filter((a) => a.installer)
          .map((a) => ({
            id: a.id,
            slug: a.installer.slug,
            name: a.name,
            kind: a.installer.kind,
            status: a.managed?.status || 'UNKNOWN',
          })),
      });
    }

    if (req.method !== 'POST') fail('METHOD_NOT_ALLOWED', 405);

    const rawBody = await readBoundedBody(req, 16 * 1024);
    let input;
    try {
      input = rawBody.length ? JSON.parse(rawBody.toString('utf8')) : {};
    } catch {
      fail('INVALID_JSON', 400);
    }

    const op = String(input.action || '');
    return json(
      await store.transact((s) => {
        const u = actor(s, sessionCookie(req), env);
        if (u?.role !== 'admin') fail('FORBIDDEN', 403);

        if (op === 'create') {
          const name = typeof input.name === 'string' ? input.name.trim() : '';
          if (!name || name.length > 60 || /[\x00-\x1f\x7f]/.test(name)) {
            fail('MCP_KEY_NAME_INVALID', 400);
          }
          const ttlDays = Math.min(Math.max(Number.parseInt(String(input.ttlDays ?? 30), 10) || 30, 1), 365);
          const scopes = normalizeScopes(input.scopes);
          const defaultAccessMode = input.defaultAccessMode === 'public' ? 'public' : 'authenticated';
          const allowedApps = normalizeAllowedApps(input.allowedApps);

          const existing = (s.mcpKeys ?? []).filter((k) => Date.parse(k.expiresAt) > Date.now());
          if (existing.length >= MCP_MAX_KEYS) fail('MCP_KEY_LIMIT', 409);

          const rawToken = MCP_KEY_PREFIX + randomBytes(32).toString('base64url');
          const id = randomUUID();
          const nowIso = new Date().toISOString();
          const expiresAt = new Date(Date.now() + ttlDays * 86400_000).toISOString();
          const entry = {
            id,
            name,
            prefix: rawToken.slice(0, 14) + '…',
            tokenHash: sha256(rawToken),
            scopes,
            defaultAccessMode,
            allowedApps,
            createdAt: nowIso,
            expiresAt,
            createdBy: u.name,
            lastUsedAt: null,
          };
          s.mcpKeys = [...existing, entry];
          return {
            value: {
              key: publicKeyView(entry),
              token: rawToken,
              mcpEndpoint: `${publicOrigin}/api/mcp`,
            },
            audit: audit(u.name, 'mcp-key-create', `${name} (${id.slice(0, 8)})`),
          };
        }

        if (op === 'revoke') {
          const id = String(input.id || '');
          const list = s.mcpKeys ?? [];
          const found = list.find((k) => k.id === id);
          if (!found) fail('MCP_KEY_NOT_FOUND', 404);
          s.mcpKeys = list.filter((k) => k.id !== id);
          return {
            value: { ok: true, id },
            audit: audit(u.name, 'mcp-key-revoke', `${found.name} (${id.slice(0, 8)})`),
          };
        }

        if (op === 'toggle-global') {
          const disabled = input.disabled === true;
          s.mcpDisabled = disabled;
          return {
            value: { ok: true, enabled: !disabled },
            audit: audit(u.name, disabled ? 'mcp-global-disable' : 'mcp-global-enable', 'remote-mcp'),
          };
        }

        fail('MCP_KEY_ACTION_UNSUPPORTED', 400);
      })
    );
  } catch (e) {
    return json({ error: e.status ? e.message : 'INTERNAL_ERROR' }, e.status || 500);
  }
}

export function authenticateMcpBearer(s, req) {
  if (req.headers.has('cookie')) fail('MCP_NO_COOKIE', 403);
  const auth = req.headers.get('authorization') || '';
  if (!auth.startsWith('Bearer ')) fail('MCP_AUTH_REQUIRED', 401);
  const raw = auth.slice(7).trim();
  if (raw.length < 24 || raw.length > 160) fail('MCP_TOKEN_INVALID', 401);

  if (s.mcpDisabled === true) fail('MCP_GLOBALLY_DISABLED', 503);

  const h = sha256(raw);
  if (raw.startsWith(MCP_KEY_PREFIX)) {
    const entry = (s.mcpKeys ?? []).find((k) => {
      if (typeof k.tokenHash !== 'string' || k.tokenHash.length !== h.length) return false;
      return timingSafeEqual(Buffer.from(k.tokenHash), Buffer.from(h));
    });
    if (!entry) fail('MCP_TOKEN_INVALID', 401);
    if (Date.parse(entry.expiresAt) <= Date.now()) fail('MCP_TOKEN_EXPIRED', 401);
    return {
      kind: 'mcp-key',
      id: entry.id,
      name: entry.name,
      actorName: `mcp:${entry.name}`,
      rawToken: raw,
      scopes: normalizeScopes(entry.scopes),
      defaultAccessMode: entry.defaultAccessMode === 'public' ? 'public' : 'authenticated',
      allowedApps: Array.isArray(entry.allowedApps) ? entry.allowedApps : [],
      lastUsedAt: entry.lastUsedAt ?? null,
    };
  }

  if (raw.startsWith('ailab_dep_')) {
    const entry = (s.deployTokens ?? []).find((t) => {
      if (typeof t.tokenHash !== 'string' || t.tokenHash.length !== h.length) return false;
      return timingSafeEqual(Buffer.from(t.tokenHash), Buffer.from(h));
    });
    if (!entry) fail('DEPLOY_TOKEN_INVALID', 401);
    if (Date.parse(entry.expiresAt) <= Date.now()) fail('DEPLOY_TOKEN_EXPIRED', 401);
    return {
      kind: 'deploy-token',
      id: entry.id,
      name: entry.appId,
      actorName: `deploy-token:${entry.appId}`,
      rawToken: raw,
      scopes: {
        staticDeploy: false,
        staticAi: false,
        staticBaas: false,
        logs: true,
        nativeUpgrade: false,
      },
      defaultAccessMode: 'authenticated',
      allowedApps: [entry.appId],
      lastUsedAt: null,
    };
  }

  fail('MCP_TOKEN_INVALID', 401);
}

function appAllowed(authCtx, appId) {
  if (!authCtx.allowedApps.length) return true;
  return authCtx.allowedApps.includes(appId);
}

function resolveTargetAppId(authCtx, args) {
  const rawAppId = typeof args?.appId === 'string' ? args.appId.trim() : '';
  const rawSlug = typeof args?.slug === 'string' ? args.slug.trim() : '';
  let targetId = rawAppId || (rawSlug ? `app.ailab.${rawSlug}` : '');
  if (!targetId && authCtx.allowedApps.length === 1) {
    targetId = authCtx.allowedApps[0];
  }
  if (!targetId) fail('APP_IDENTIFIER_REQUIRED', 400);
  if (!appAllowed(authCtx, targetId)) fail('MCP_APP_NOT_ALLOWED', 403);
  return targetId;
}

export function compareSemver(a, b) {
  const pa = String(a).split('.').map(BigInt);
  const pb = String(b).split('.').map(BigInt);
  for (let i = 0; i < 3; i++) {
    if (pa[i] !== pb[i]) return pa[i] > pb[i] ? 1 : -1;
  }
  return 0;
}

export function nextPatchVersion(currentVersion) {
  if (!SEMVER_RE.test(String(currentVersion || ''))) return '1.0.1';
  const [maj, min, pat] = String(currentVersion).split('.').map((n) => Number.parseInt(n, 10));
  return `${maj}.${min}.${pat + 1}`;
}

function titleFromSlug(slug) {
  return slug
    .split('-')
    .map((p) => (p ? p[0].toUpperCase() + p.slice(1) : ''))
    .join(' ');
}

export function validateStaticFiles(rawFiles) {
  if (!rawFiles || typeof rawFiles !== 'object' || Array.isArray(rawFiles)) {
    fail('MCP_STATIC_FILES_REQUIRED', 400);
  }
  const entries = Object.entries(rawFiles);
  if (entries.length === 0) fail('MCP_STATIC_FILES_REQUIRED', 400);
  if (entries.length > MCP_MAX_STATIC_FILES) fail('MCP_STATIC_FILE_COUNT_EXCEEDED', 400);

  const normalized = [];
  const seen = new Set();
  let totalBytes = 0;

  for (const [rawPath, spec] of entries) {
    if (
      typeof rawPath !== 'string' ||
      !rawPath ||
      rawPath.length > 256 ||
      rawPath.startsWith('/') ||
      rawPath.includes('\\') ||
      rawPath.includes('\0') ||
      /^[A-Za-z]:/.test(rawPath) ||
      /[\x00-\x1f\x7f]/.test(rawPath)
    ) {
      fail('MCP_STATIC_FILE_PATH_INVALID', 400);
    }
    const cleanPath = rawPath.replace(/^\.\//, '');
    const segments = cleanPath.split('/');
    if (
      !cleanPath ||
      segments.some(
        (seg) =>
          !seg ||
          seg === '.' ||
          seg === '..' ||
          seg.length > 128 ||
          /^\.env(?:\.|$)/i.test(seg) ||
          seg.toLowerCase() === '.git'
      )
    ) {
      fail('MCP_STATIC_FILE_PATH_INVALID', 400);
    }
    if (cleanPath.toLowerCase() === 'ailab-health.json') {
      fail('MCP_RESERVED_HEALTH_FILE', 400);
    }
    if (seen.has(cleanPath)) fail('MCP_DUPLICATE_FILE_PATH', 400);
    seen.add(cleanPath);

    let buf;
    if (typeof spec === 'string') {
      buf = Buffer.from(spec, 'utf8');
    } else if (spec && typeof spec === 'object' && typeof spec.content === 'string') {
      const enc = spec.encoding === 'base64' ? 'base64' : 'utf8';
      buf = Buffer.from(spec.content, enc);
    } else {
      fail('MCP_STATIC_FILE_CONTENT_INVALID', 400);
    }

    if (buf.length > MCP_MAX_STATIC_FILE_BYTES) fail('MCP_STATIC_FILE_TOO_LARGE', 413);
    totalBytes += buf.length;
    if (totalBytes > MCP_MAX_STATIC_TOTAL_BYTES) fail('MCP_STATIC_TOTAL_TOO_LARGE', 413);
    normalized.push({ path: cleanPath, buffer: buf });
  }

  if (!seen.has('index.html')) {
    fail('MCP_STATIC_INDEX_REQUIRED', 400);
  }
  return { files: normalized, totalBytes };
}

async function probeAppLive(app, env, reqUrl, fetchImpl) {
  const publicOrigin = (env.NP_PUBLIC_ORIGIN || new URL(reqUrl, 'http://localhost').origin).replace(/\/+$/, '');
  const validSlug = typeof app.installer.slug === 'string' && SLUG_RE.test(app.installer.slug);
  const internalOrigin =
    env.NP_PROBE_MODE === 'public' || !validSlug
      ? null
      : app.installer.kind === 'static'
        ? 'http://installer-static:8080'
        : `http://np-app-${app.installer.slug}:3000`;

  const probeOne = async (path, expectJson = false) => {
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
            body.appId === app.id &&
            body.version === app.version &&
            body.basePath === app.installer.basePath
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

  const healthPath =
    app.installer.healthPath ||
    `${app.installer.basePath}${app.installer.kind === 'static' ? '/ailab-health.json' : '/api/health'}`;
  const health = await probeOne(healthPath, true);
  const ready =
    app.installer.database === 'postgresql'
      ? await probeOne(app.installer.readyPath || `${app.installer.basePath}/api/ready`, true)
      : null;
  const rootRes = await probeOne(`${app.installer.basePath}/`, false);

  return {
    probedAt: new Date().toISOString(),
    ok: Boolean(health.ok && (!ready || ready.ok) && rootRes.ok),
    health,
    ready,
    root: rootRes,
  };
}

function buildRemoteToolList(authCtx) {
  const tools = [
    {
      name: 'openinfinite_list_apps',
      description:
        'List installed OpenInfinite applications visible to this Agent key, including runtime kind (static 0 MiB vs native container), live status, URL, version, capabilities, and host resource summary.',
      inputSchema: {
        type: 'object',
        additionalProperties: false,
        properties: {},
      },
    },
    {
      name: 'openinfinite_status',
      description:
        'Inspect runtime status, active/recent deployment jobs, and run live /api/health, /api/ready, and root HTTP probes for an application.',
      inputSchema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          slug: { type: 'string', description: 'Application slug (e.g. paper-cards)' },
          appId: { type: 'string', description: 'Full application ID (e.g. app.ailab.paper-cards)' },
          probe: { type: 'boolean', description: 'Run live HTTP health/ready/root probe (default: true)' },
        },
      },
    },
    {
      name: 'openinfinite_sdk_guide',
      description:
        'Get the exact OpenInfinite V1.2 zero-memory static AI plugin + Light BaaS SDK contract (/sdk/openinfinite.js, Browser AI Gateway, isolated Data CRUD & sandboxed File storage) before writing code.',
      inputSchema: {
        type: 'object',
        additionalProperties: false,
        properties: {},
      },
    },
  ];

  if (authCtx.scopes.logs) {
    tools.push({
      name: 'openinfinite_logs',
      description:
        'Request and retrieve read-only redacted container diagnostics, CPU/memory stats, and trailing log lines for an allowed application.',
      inputSchema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          slug: { type: 'string', description: 'Application slug (e.g. my-app)' },
          appId: { type: 'string', description: 'Full application ID (e.g. app.ailab.my-app)' },
          lines: { type: 'integer', description: 'Maximum trailing log lines to return (1..400, default: 120)' },
          waitMs: { type: 'integer', description: 'Max milliseconds to wait for worker log collection (default: 8000)' },
        },
      },
    });
  }

  if (authCtx.scopes.staticDeploy) {
    tools.push({
      name: 'openinfinite_deploy_static',
      description:
        'Create or upgrade a zero-memory static/SPA AI plugin (0 MiB RAM) directly on this OpenInfinite server from source files. Packages into Plugin ZIP 2.0 server-side, deploys via the Worker sandbox, auto-bumps patch version on upgrade, and returns the live URL.',
      inputSchema: {
        type: 'object',
        additionalProperties: false,
        required: ['slug', 'files'],
        properties: {
          slug: {
            type: 'string',
            description: '2-40 lowercase alphanumeric/hyphen identifier starting with a letter (e.g. paper-cards)',
          },
          name: { type: 'string', description: 'Human-readable application display name' },
          description: { type: 'string', description: 'Short application description' },
          version: {
            type: 'string',
            description: 'Optional SemVer (e.g. 1.0.0). On upgrade, patch version is auto-bumped if omitted or unchanged.',
          },
          spa: { type: 'boolean', description: 'Enable HTTP 200 SPA fallback routing (default: true)' },
          icon: { type: 'string', description: 'Optional icon path inside files (e.g. /icon.svg) or emoji' },
          accessMode: {
            type: 'string',
            enum: ['authenticated', 'public'],
            description: 'Initial access control for newly created apps (defaults to key policy, usually authenticated)',
          },
          capabilities: {
            type: 'object',
            additionalProperties: false,
            properties: {
              ai: { type: 'boolean', description: 'Enable Same-Origin Browser AI Gateway (/api/ai/browser/v1/*)' },
              appData: { type: 'boolean', description: 'Enable Light BaaS isolated per-user JSON store (/api/app-sdk/data)' },
              appFiles: { type: 'boolean', description: 'Enable Light BaaS sandboxed per-user file store (/api/app-sdk/files)' },
              auth: { type: 'boolean', description: 'Declare unified OpenInfinite identity usage' },
            },
          },
          files: {
            type: 'object',
            description:
              'Map of relative file paths (must include "index.html") to UTF-8 string contents or { content, encoding: "utf8" | "base64" }.',
          },
          wait: {
            type: 'boolean',
            description: 'Wait up to 20s for Worker activation and return live status/URL (default: true)',
          },
        },
      },
    });
  }

  return tools;
}

const REMOTE_MCP_INSTRUCTIONS = [
  'You are connected to an OpenInfinite self-hosted application platform via Remote Streamable HTTP MCP.',
  'Preferred workflow for lightweight AI tools/dashboards/apps: deploy zero-memory static/SPA AI plugins (0 MiB RAM) directly via `openinfinite_deploy_static`.',
  'CRITICAL rules for static plugins:',
  '1. Always use relative paths (`./app.js`, `./style.css`, `./icon.svg`) — apps are mounted at `/apps/<slug>/`.',
  '2. Load `<script src="/sdk/openinfinite.js"></script>` and call `const oi = window.OpenInfinite.createClient()` for same-origin user identity (`oi.auth.me()`), AI chat (`oi.ai.chat(...)` / `oi.ai.stream(...)`), isolated per-user JSON storage (`oi.db.collection(name).list/create/put/remove(...)`), and sandboxed file storage (`oi.files.upload/list/url/remove(...)`).',
  '3. Never hardcode LLM API keys in frontend code; declare `capabilities: { ai: true, appData: true, appFiles: true }` in `openinfinite_deploy_static`.',
  '4. Call `openinfinite_sdk_guide` if you need exact SDK method signatures and a starter template.',
].join('\n');

const SDK_GUIDE_TEXT = `# OpenInfinite Zero-Memory Static AI Plugin Guide (V1.2)

## 1. Zero-Memory Architecture (0 MiB incremental RAM)
- Mounted at \`/apps/<slug>/\` behind Traefik + shared static Nginx (supports HTTP 200 SPA fallback when \`spa: true\`).
- Always use relative paths (\`./style.css\`, \`./app.js\`) for local files, and root-absolute \`/sdk/openinfinite.js\` for the platform SDK.
- Never include \`ailab-health.json\` (platform generates it automatically).

## 2. Browser SDK (\`<script src="/sdk/openinfinite.js"></script>\`)
\`\`\`js
const oi = window.OpenInfinite.createClient();

// 1. Current signed-in user (same-origin cookie, zero OAuth boilerplate)
const { authenticated, user, loginUrl } = await oi.auth.me();
if (!authenticated) location.href = loginUrl;

// 2. Unified AI Gateway (requires capabilities.ai: true; keys stay strictly on server)
const reply = await oi.ai.chat({
  messages: [{ role: 'user', content: 'Summarize this note' }],
});
console.log(reply.choices[0].message.content);

// Streaming SSE chat:
await oi.ai.stream(
  { messages: [{ role: 'user', content: 'Stream a haiku' }] },
  (delta) => { outputEl.textContent += delta; }
);

// 3. Isolated per-user JSON document store (requires capabilities.appData: true)
const notes = oi.db.collection('notes');
await notes.put('note-1', { title: 'Hello', body: 'World' });
const { items } = await notes.list({ q: 'Hello', limit: 50 });
await notes.remove('note-1');

// 4. Sandboxed per-user file storage (requires capabilities.appFiles: true)
const uploaded = await oi.files.upload(fileInput.files[0]); // returns { id, name, size, contentType, url }
const { items: files } = await oi.files.list();
const downloadUrl = oi.files.url(uploaded.id);
await oi.files.remove(uploaded.id);
\`\`\`

## 3. Deploy directly with \`openinfinite_deploy_static\`
Pass \`slug\`, \`name\`, \`capabilities\`, and \`files: { "index.html": "...", "app.js": "..." }\`.
Upgrades automatically bump the patch version (\`1.0.0 -> 1.0.1\`) if \`version\` is omitted.
`;

function jsonRpcOk(id, result) {
  return { jsonrpc: '2.0', id, result };
}

function jsonRpcErr(id, code, message) {
  return { jsonrpc: '2.0', id: id ?? null, error: { code, message } };
}

async function handleSingleRpc(msg, ctx) {
  if (!msg || typeof msg !== 'object' || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') {
    return jsonRpcErr(msg?.id, -32600, 'Invalid JSON-RPC 2.0 request');
  }
  if (msg.id === undefined) {
    return null; // Notification -> 202 Accepted
  }

  const { authCtx, store, env, reqUrl, statfsImpl, fetchImpl, rateLimiter, pollIntervalMs } = ctx;

  if (msg.method === 'initialize') {
    const requested = typeof msg.params?.protocolVersion === 'string' ? msg.params.protocolVersion : '2025-03-26';
    const protocolVersion = ['2025-03-26', '2024-11-05'].includes(requested) ? requested : '2025-03-26';
    return jsonRpcOk(msg.id, {
      protocolVersion,
      capabilities: { tools: { listChanged: false } },
      serverInfo: { name: 'openinfinite-remote-mcp', version: PLATFORM_VERSION },
      instructions: REMOTE_MCP_INSTRUCTIONS,
    });
  }

  if (msg.method === 'ping') {
    return jsonRpcOk(msg.id, {});
  }

  if (msg.method === 'tools/list') {
    return jsonRpcOk(msg.id, { tools: buildRemoteToolList(authCtx) });
  }

  if (msg.method === 'tools/call') {
    const name = msg.params?.name;
    const args = msg.params?.arguments && typeof msg.params.arguments === 'object' ? msg.params.arguments : {};

    try {
      let data;

      if (name === 'openinfinite_sdk_guide') {
        return jsonRpcOk(msg.id, {
          content: [{ type: 'text', text: SDK_GUIDE_TEXT }],
        });
      }

      if (name === 'openinfinite_list_apps') {
        const s = await store.read();
        const incomingRoot = env.NP_INSTALLER_INCOMING || '/installer-incoming';
        const fsInfo = await statfsImpl(incomingRoot).catch(() => ({ bavail: 0, bsize: 4096 }));
        const apps = (s.apps ?? [])
          .filter((a) => a.installer && appAllowed(authCtx, a.id))
          .map((a) => ({
            id: a.id,
            slug: a.installer.slug,
            name: a.name,
            description: a.description || '',
            version: a.version,
            kind: a.installer.kind,
            status: a.managed?.status || 'UNKNOWN',
            url: a.url,
            basePath: a.installer.basePath,
            accessMode: a.accessMode || 'public',
            capabilities: {
              ai: a.installer.ai === true,
              appData: a.installer.appData === true,
              appFiles: a.installer.appFiles === true,
              auth: a.installer.auth === true,
              database: Boolean(a.installer.database),
              storage: Boolean(a.installer.storage),
            },
          }));
        const resSummary = resourceSummary(s, fsInfo, env, null);
        data = {
          ok: true,
          platformVersion: PLATFORM_VERSION,
          keyName: authCtx.name,
          scopes: authCtx.scopes,
          apps,
          summary: {
            totalApps: apps.length,
            staticApps: resSummary.static,
            runningNativeApps: resSummary.running,
          },
        };
      } else if (name === 'openinfinite_status') {
        const targetId = resolveTargetAppId(authCtx, args);
        const s = await store.read();
        const target = (s.apps ?? []).find((a) => a.id === targetId && a.installer);
        if (!target) fail('APP_NOT_FOUND', 404);
        const recentJobs = (s.installerHistory ?? [])
          .filter((h) => h?.appId === targetId)
          .slice(0, 10)
          .map(publicInstallerJob);
        const probe = args.probe === false ? null : await probeAppLive(target, env, reqUrl, fetchImpl);
        data = {
          ok: true,
          appId: target.id,
          slug: target.installer.slug,
          name: target.name,
          version: target.version,
          kind: target.installer.kind,
          status: target.managed?.status || 'UNKNOWN',
          url: target.url,
          basePath: target.installer.basePath,
          accessMode: target.accessMode || 'public',
          activeJob: s.installerJob?.appId === targetId ? publicInstallerJob(s.installerJob) : null,
          recentJobs,
          probe,
        };
      } else if (name === 'openinfinite_logs') {
        if (!authCtx.scopes.logs) fail('MCP_SCOPE_INSUFFICIENT', 403);
        const targetId = resolveTargetAppId(authCtx, args);
        const maxLines = Math.min(Math.max(Number.parseInt(String(args.lines ?? 120), 10) || 120, 1), 400);
        const waitMs = Math.min(Math.max(Number.parseInt(String(args.waitMs ?? 8000), 10) || 8000, 500), 15000);

        const reqResult = await store.transact((s) => {
          const a = (s.apps ?? []).find((x) => x.id === targetId && x.installer);
          if (!a) fail('APP_NOT_FOUND', 404);
          if (
            s.installerDiagnosticRequest &&
            s.installerDiagnosticRequest.appId !== targetId &&
            Date.now() - Date.parse(s.installerDiagnosticRequest.requestedAt || '') < 30_000
          ) {
            fail('DIAGNOSTICS_BUSY', 409);
          }
          const requestedAt = new Date().toISOString();
          s.installerDiagnosticRequest = {
            id: randomUUID(),
            appId: targetId,
            requestedAt,
          };
          return {
            value: { requestedAt },
            audit: audit(authCtx.actorName, 'mcp-diagnostics', targetId),
          };
        });

        const requestedAtMs = Date.parse(reqResult.requestedAt) || Date.now();
        const deadline = Date.now() + waitMs;
        let latest = null;
        while (Date.now() <= deadline) {
          const snap = await store.read();
          if (snap.installerDiagnostics?.appId === targetId) {
            latest = snap.installerDiagnostics;
            const collectedMs = Date.parse(latest.collectedAt || '') || 0;
            if (!snap.installerDiagnosticRequest && collectedMs >= requestedAtMs - 1000) break;
          }
          if (Date.now() + pollIntervalMs > deadline) break;
          await new Promise((r) => setTimeout(r, pollIntervalMs));
        }

        const rawLogs = typeof latest?.logs === 'string' ? latest.logs : '';
        data = {
          ok: Boolean(latest),
          appId: targetId,
          collectedAt: latest?.collectedAt ?? null,
          containerStatus: latest?.containerStatus ?? 'pending',
          restartCount: latest?.restartCount ?? 0,
          stats: latest?.stats ?? null,
          logs: rawLogs ? rawLogs.split('\n').slice(-maxLines).join('\n') : '',
          ...(latest ? {} : { note: 'DIAGNOSTICS_PENDING_WORKER_POLL' }),
        };
      } else if (name === 'openinfinite_deploy_static') {
        if (!authCtx.scopes.staticDeploy) fail('MCP_SCOPE_INSUFFICIENT', 403);
        if (!rateLimiter.checkDeploy(authCtx.id)) fail('MCP_DEPLOY_RATE_LIMITED', 429);

        const slug = typeof args.slug === 'string' ? args.slug.trim() : '';
        if (!SLUG_RE.test(slug)) fail('MCP_INVALID_SLUG', 400);
        const appId = `app.ailab.${slug}`;
        const basePath = `/apps/${slug}`;
        if (!appAllowed(authCtx, appId)) fail('MCP_APP_NOT_ALLOWED', 403);

        const caps = args.capabilities && typeof args.capabilities === 'object' && !Array.isArray(args.capabilities)
          ? args.capabilities
          : {};
        if (caps.database !== undefined || caps.storage !== undefined) {
          fail('MCP_STATIC_FORBIDS_STATEFUL', 400);
        }

        const { files } = validateStaticFiles(args.files);

        const preSnap = await store.read();
        const existingApp = (preSnap.apps ?? []).find((a) => a.id === appId);
        if (existingApp) {
          if (!existingApp.installer || existingApp.installer.kind !== 'static') {
            fail('MCP_CANNOT_OVERWRITE_NATIVE_APP', 403);
          }
          if (existingApp.managed?.status !== 'RUNNING' || !existingApp.releaseArchive) {
            fail('INSTALLER_STATE_CONFLICT', 409);
          }
        } else {
          const maxStatic = Math.max(1, Number.parseInt(String(env.NP_MAX_STATIC_APPS || '50'), 10) || 50);
          const staticCount = (preSnap.apps ?? []).filter((a) => a.installer?.kind === 'static').length;
          if (staticCount >= maxStatic) fail('MCP_STATIC_APP_LIMIT', 409);
        }

        const operation = existingApp ? 'upgrade' : 'install';
        const wantAi = caps.ai === true || (caps.ai === undefined && existingApp?.installer?.ai === true);
        const wantData = caps.appData === true || (caps.appData === undefined && existingApp?.installer?.appData === true);
        const wantFiles = caps.appFiles === true || (caps.appFiles === undefined && existingApp?.installer?.appFiles === true);
        const wantAuth = caps.auth === true || (caps.auth === undefined && existingApp?.installer?.auth === true);

        if (wantAi && !authCtx.scopes.staticAi && existingApp?.installer?.ai !== true) {
          fail('MCP_SCOPE_INSUFFICIENT', 403);
        }
        if (
          (wantData && !authCtx.scopes.staticBaas && existingApp?.installer?.appData !== true) ||
          (wantFiles && !authCtx.scopes.staticBaas && existingApp?.installer?.appFiles !== true)
        ) {
          fail('MCP_SCOPE_INSUFFICIENT', 403);
        }

        let version = typeof args.version === 'string' && args.version.trim() ? args.version.trim() : '';
        if (operation === 'install') {
          version = version || '1.0.0';
          if (!SEMVER_RE.test(version)) fail('MCP_INVALID_VERSION', 400);
        } else {
          if (!version || !SEMVER_RE.test(version) || compareSemver(version, existingApp.version) <= 0) {
            version = nextPatchVersion(existingApp.version);
          }
        }

        const displayName =
          (typeof args.name === 'string' && args.name.trim()) ||
          existingApp?.name ||
          titleFromSlug(slug);
        if (displayName.length > 80) fail('MCP_INVALID_APP_NAME', 400);
        const description =
          typeof args.description === 'string'
            ? args.description.trim().slice(0, 240)
            : existingApp?.description || `${displayName} — OpenInfinite 零内存 AI 插件`;

        const spa = args.spa !== undefined ? Boolean(args.spa) : existingApp ? existingApp.installer.spa === true : true;
        const rawIcon = typeof args.icon === 'string' && args.icon.trim() ? args.icon.trim() : existingApp?.installer?.icon;
        const icon =
          typeof rawIcon === 'string' && rawIcon.startsWith('./')
            ? `/${rawIcon.slice(2)}`
            : rawIcon;

        const manifest = {
          slug,
          name: displayName,
          version,
          description,
          runtime: 'static',
          spa,
          ...(icon ? { icon } : {}),
          ...(wantAi || wantData || wantFiles || wantAuth
            ? {
                capabilities: {
                  ...(wantAuth ? { auth: true } : {}),
                  ...(wantAi ? { ai: true } : {}),
                  ...(wantData ? { appData: true } : {}),
                  ...(wantFiles ? { appFiles: true } : {}),
                },
              }
            : {}),
        };

        const incomingRoot = env.NP_INSTALLER_INCOMING || '/installer-incoming';
        const fsInfo = await statfsImpl(incomingRoot);
        if (fsInfo.bavail * fsInfo.bsize < 5 * 1024 ** 3 + MCP_MAX_STATIC_TOTAL_BYTES) {
          fail('HOST_DISK_LOW', 400);
        }

        const jobId = randomUUID();
        const zipOut = incoming(jobId, incomingRoot);
        const stageDir = await mkdtemp(join(tmpdir(), 'oi-mcp-static-'));
        let packed;
        try {
          const payloadDir = join(stageDir, 'payload');
          await mkdir(payloadDir, { recursive: true });
          for (const f of files) {
            const dst = join(payloadDir, ...f.path.split('/'));
            await mkdir(dirname(dst), { recursive: true });
            await writeFile(dst, f.buffer);
          }
          packed = await buildAppZip({
            stage: stageDir,
            manifest,
            out: zipOut,
            format: 2,
            ignoreJunk: true,
          });
        } catch (err) {
          await unlink(zipOut).catch(() => {});
          throw err;
        } finally {
          await rm(stageDir, { recursive: true, force: true }).catch(() => {});
        }

        const initialAccessMode =
          args.accessMode === 'public' || args.accessMode === 'authenticated'
            ? args.accessMode
            : authCtx.defaultAccessMode;

        try {
          await store.transact((s) => {
            expireStaleJob(s);
            if (pending(s.installerJob)) fail('INSTALLER_BUSY', 409);
            if (
              localInstallerBlocked(s) ||
              localConflict(s, appId) ||
              (operation === 'install' && fleetPathReserved(s, basePath))
            ) {
              fail('FLEET_INSTALLER_CONFLICT', 409);
            }
            const cur = (s.apps ?? []).find((a) => a.id === appId);
            if (operation === 'install' && cur) fail('APP_OR_ROUTE_CONFLICT', 409);
            if (operation === 'upgrade') {
              if (!cur || cur.installer?.kind !== 'static' || cur.managed?.status !== 'RUNNING' || !cur.releaseArchive) {
                fail('INSTALLER_STATE_CONFLICT', 409);
              }
            }
            rememberJob(s);
            s.installerJob = {
              id: jobId,
              status: 'QUEUED',
              operation,
              appId,
              size: packed.size,
              offset: packed.size,
              byMcpKey: authCtx.id,
              ...(operation === 'install' ? { initialAccessMode } : {}),
              createdAt: new Date().toISOString(),
            };
            return {
              value: publicInstallerJob(s.installerJob),
              audit: audit(authCtx.actorName, 'mcp-deploy-static', `${appId}@${version} (${operation})`),
            };
          });
        } catch (err) {
          await unlink(zipOut).catch(() => {});
          throw err;
        }

        const shouldWait = args.wait !== false;
        const waitMs = shouldWait ? Math.min(Math.max(Number.parseInt(String(args.waitMs ?? 20000), 10) || 20000, 500), 25000) : 0;
        let finalJob = { id: jobId, status: 'QUEUED' };
        if (shouldWait) {
          const deadline = Date.now() + waitMs;
          while (Date.now() <= deadline) {
            const snap = await store.read();
            const cur =
              snap.installerJob?.id === jobId
                ? snap.installerJob
                : (snap.installerHistory ?? []).find((h) => h?.id === jobId);
            if (cur) {
              finalJob = cur;
              if (['SUCCEEDED', 'FAILED', 'CANCELLED', 'NEEDS_ATTENTION'].includes(cur.status)) break;
            }
            if (Date.now() + pollIntervalMs > deadline) break;
            await new Promise((r) => setTimeout(r, pollIntervalMs));
          }
        }

        const publicOrigin = (env.NP_PUBLIC_ORIGIN || new URL(reqUrl, 'http://localhost').origin).replace(/\/+$/, '');
        const failed = ['FAILED', 'CANCELLED', 'NEEDS_ATTENTION'].includes(finalJob.status);
        data = {
          ok: !failed,
          operation,
          appId,
          slug,
          name: displayName,
          version,
          runtime: 'static',
          memoryMiB: 0,
          accessMode: operation === 'install' ? initialAccessMode : existingApp?.accessMode || 'public',
          url: `${publicOrigin}${basePath}/`,
          jobId,
          status: finalJob.status,
          ...(finalJob.error ? { error: finalJob.error } : {}),
        };
      } else {
        return jsonRpcErr(msg.id, -32601, `Unknown tool: ${String(name)}`);
      }

      const text = redactSecrets(JSON.stringify(data, null, 2), authCtx.rawToken);
      const isError = data && typeof data === 'object' && data.ok === false;
      return jsonRpcOk(msg.id, {
        content: [{ type: 'text', text }],
        ...(isError ? { isError: true } : {}),
      });
    } catch (err) {
      const code = redactSecrets(err?.message || 'MCP_TOOL_FAILED', authCtx.rawToken);
      return jsonRpcOk(msg.id, {
        content: [{ type: 'text', text: JSON.stringify({ ok: false, error: code }, null, 2) }],
        isError: true,
      });
    }
  }

  return jsonRpcErr(msg.id, -32601, `Method not found: ${msg.method}`);
}

/**
 * Built-in Remote Streamable HTTP MCP endpoint (`/api/mcp`).
 * Implements MCP Streamable HTTP (2025-03-26) + 2024-11-05 JSON-RPC compatibility.
 */
export async function remoteMcpHandler(
  req,
  store,
  env = process.env,
  { statfsImpl = statfs, fetchImpl = fetch, rateLimiter = defaultRateLimiter, pollIntervalMs = 400 } = {}
) {
  try {
    if (req.method === 'OPTIONS') {
      return new Response(null, {
        status: 204,
        headers: { Allow: 'POST, DELETE, OPTIONS', 'Cache-Control': 'no-store' },
      });
    }

    if (
      env.NP_INSTALLER_ENABLED !== 'true' ||
      env.NP_MANAGED_ENABLED === 'true' ||
      env.NP_STORAGE !== 'postgres' ||
      !env.NP_SESSION_SECRET ||
      !env.NP_ADMIN_PASSWORD_HASH
    ) {
      fail('INSTALLER_DISABLED', 503);
    }

    const snap = await store.read();
    const authCtx = authenticateMcpBearer(snap, req);

    if (req.method === 'GET') {
      return new Response(null, {
        status: 405,
        headers: { Allow: 'POST, DELETE, OPTIONS', 'Cache-Control': 'no-store' },
      });
    }

    if (req.method === 'DELETE') {
      return new Response(null, { status: 204, headers: { 'Cache-Control': 'no-store' } });
    }

    if (req.method !== 'POST') {
      fail('METHOD_NOT_ALLOWED', 405);
    }

    if (!rateLimiter.checkRpc(authCtx.id)) {
      fail('MCP_RATE_LIMITED', 429);
    }

    // Best-effort throttled lastUsedAt update (at most once per 60s per key)
    if (
      authCtx.kind === 'mcp-key' &&
      (!authCtx.lastUsedAt || Date.now() - Date.parse(authCtx.lastUsedAt) > 60_000)
    ) {
      await store
        .transact((s) => {
          const entry = (s.mcpKeys ?? []).find((k) => k.id === authCtx.id);
          if (entry) entry.lastUsedAt = new Date().toISOString();
          return { value: true };
        })
        .catch(() => {});
    }

    const rawBody = await readBoundedBody(req, MCP_MAX_BODY_BYTES);
    let payload;
    try {
      payload = JSON.parse(rawBody.toString('utf8'));
    } catch {
      return json(jsonRpcErr(null, -32700, 'Parse error'), 400);
    }

    const ctx = {
      authCtx,
      store,
      env,
      reqUrl: req.url,
      statfsImpl,
      fetchImpl,
      rateLimiter,
      pollIntervalMs,
    };

    if (Array.isArray(payload)) {
      if (payload.length === 0 || payload.length > 10) {
        return json(jsonRpcErr(null, -32600, 'Invalid batch size (1..10)'), 400);
      }
      const results = [];
      for (const item of payload) {
        const res = await handleSingleRpc(item, ctx);
        if (res !== null) results.push(res);
      }
      if (results.length === 0) {
        return new Response(null, { status: 202, headers: { 'Cache-Control': 'no-store' } });
      }
      return json(results, 200);
    }

    const single = await handleSingleRpc(payload, ctx);
    if (single === null) {
      return new Response(null, { status: 202, headers: { 'Cache-Control': 'no-store' } });
    }
    return json(single, 200);
  } catch (e) {
    const status = e.status || 500;
    const msg = redactSecrets(e.status ? e.message : 'INTERNAL_ERROR');
    return json({ error: msg }, status);
  }
}
