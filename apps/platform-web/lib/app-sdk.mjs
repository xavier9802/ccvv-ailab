// OpenInfinite Lightweight App SDK / BaaS (V1.2.0):
//   - GET  /api/app-sdk/me
//   - GET  /api/app-sdk/data
//   - GET/POST /api/app-sdk/data/:collection
//   - GET/PUT/DELETE /api/app-sdk/data/:collection/:docId
//   - GET/POST /api/app-sdk/files
//   - GET/DELETE /api/app-sdk/files/:fileId
//
// Security invariants:
//   1. Strict same-origin validation (Origin required on all mutations; cross-site blocked on reads).
//   2. Mandatory logged-in platform session (`np_session`) for all data/file endpoints.
//   3. Strict `(appId, userId)` partition isolation — no cross-app or cross-user access.
//   4. Explicit manifest capability gating (`capabilities.appData` / `capabilities.appFiles`).
//   5. Works identically on existing upgraded servers (uses Core's writable persistent mount
//      `/installer-incoming/.openinfinite-app-sdk` unless `NP_APP_SDK_DIR` is set) and local dev.

import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile, rename, unlink, readdir, stat } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { actor, fail } from './catalog.mjs';

const SLUG_RE = /^[a-z][a-z0-9-]{1,39}$/;
const APP_ID_RE = /^[a-z][a-z0-9-]*(\.[a-z][a-z0-9-]*){2,}$/;
const COLLECTION_RE = /^[a-z][a-z0-9_-]{0,39}$/;
const DOC_ID_RE = /^[a-zA-Z0-9_-]{1,64}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export const APP_DATA_MAX_COLLECTIONS = 32;
export const APP_DATA_MAX_DOCS_PER_COLLECTION = 500;
export const APP_DATA_MAX_DOC_BYTES = 32 * 1024;
export const APP_DATA_MAX_APP_BYTES = 5 * 1024 * 1024;

export const APP_FILES_MAX_COUNT = 200;
export const APP_FILES_DEFAULT_MAX_FILE_BYTES = 10 * 1024 * 1024;
export const APP_FILES_HARD_MAX_FILE_BYTES = 25 * 1024 * 1024;
export const APP_FILES_MAX_APP_BYTES = 50 * 1024 * 1024;

const SAFE_INLINE_MIMES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
  'application/pdf',
  'text/plain',
  'audio/mpeg',
  'audio/wav',
  'audio/webm',
  'audio/ogg',
]);

const VALID_ACCESS_MODES = new Set(['public', 'authenticated', 'granted', 'admin']);

const locks = new Map();

function withKeyLock(key, fn) {
  const prev = locks.get(key) ?? Promise.resolve();
  const next = prev.then(fn, fn);
  const cleanup = () => {
    if (locks.get(key) === next) locks.delete(key);
  };
  next.then(cleanup, cleanup);
  locks.set(key, next);
  return next;
}

const sha256 = (v) => createHash('sha256').update(String(v)).digest('hex');

const json = (v, status = 200) =>
  Response.json(v, {
    status,
    headers: {
      'Cache-Control': 'no-store',
      'Referrer-Policy': 'no-referrer',
      'X-Content-Type-Options': 'nosniff',
    },
  });

export function readSessionCookie(req) {
  return (
    req.headers
      .get('cookie')
      ?.split(';')
      .map((x) => x.trim())
      .find((x) => x.startsWith('np_session='))
      ?.slice(11) || ''
  );
}

export function expectedPublicOrigin(req, env = process.env) {
  return env.NP_PUBLIC_ORIGIN || new URL(req.url, 'http://localhost').origin;
}

export function assertSameOrigin(req, env = process.env, { requireOriginHeader = false } = {}) {
  const expected = expectedPublicOrigin(req, env);
  const origin = req.headers.get('origin');
  const fetchSite = (req.headers.get('sec-fetch-site') || '').toLowerCase();
  if (requireOriginHeader) {
    if (origin !== expected) fail('ORIGIN_REJECTED', 403);
  } else {
    if (origin && origin !== expected) fail('ORIGIN_REJECTED', 403);
    if (fetchSite === 'cross-site') fail('ORIGIN_REJECTED', 403);
  }
}

export function extractAppRef(req) {
  const headerRef = (req.headers.get('x-openinfinite-app') || req.headers.get('x-ailab-app') || '').trim();
  if (headerRef) return headerRef;
  try {
    const queryRef = (new URL(req.url, 'http://localhost').searchParams.get('app') || '').trim();
    if (queryRef) return queryRef;
  } catch {}
  return '';
}

export function findActivePluginApp(state, appRef) {
  if (typeof appRef !== 'string' || !appRef) return null;
  if (!SLUG_RE.test(appRef) && !APP_ID_RE.test(appRef)) return null;
  return (
    (state.apps ?? []).find(
      (a) =>
        !a.archived &&
        a.installer &&
        a.managed?.status === 'RUNNING' &&
        (a.id === appRef || a.installer.slug === appRef)
    ) || null
  );
}

export function userCanAccessApp(state, app, user) {
  if (!user || !app) return false;
  if (user.role === 'admin') return true;
  const mode = VALID_ACCESS_MODES.has(app.accessMode) ? app.accessMode : 'public';
  if (mode === 'admin') return false;
  if (mode === 'granted') {
    const d = state.identity ?? { clients: [], grants: [] };
    const client = (d.clients ?? []).find((c) => c.appId === app.id);
    const hasGrant =
      Boolean(client && (d.grants ?? []).some((g) => g.clientId === client.id && g.userId === user.id)) ||
      Boolean(state.wechatAuth?.autoGrantApps?.includes(app.id));
    return hasGrant;
  }
  return true;
}

export function resolveAppSdkRoot(env = process.env) {
  if (typeof env.NP_APP_SDK_DIR === 'string' && env.NP_APP_SDK_DIR.trim()) {
    return resolve(/* turbopackIgnore: true */ env.NP_APP_SDK_DIR.trim());
  }
  if (env.NP_STORAGE === 'postgres') {
    const incoming = env.NP_INSTALLER_INCOMING || '/installer-incoming';
    return join(incoming, '.openinfinite-app-sdk');
  }
  const localFile = resolve(/* turbopackIgnore: true */ env.NP_LOCAL_FILE || '.local-state/catalog.json');
  return join(dirname(localFile), 'app-sdk');
}

function maxFileBytes(env = process.env) {
  const raw = Number.parseInt(String(env.NP_APP_FILES_MAX_BYTES ?? ''), 10);
  if (Number.isFinite(raw) && raw >= 64 * 1024) {
    return Math.min(raw, APP_FILES_HARD_MAX_FILE_BYTES);
  }
  return APP_FILES_DEFAULT_MAX_FILE_BYTES;
}

function sanitizeFileName(raw) {
  const cleaned = String(raw || '')
    .replace(/[\x00-\x1f\x7f\\/:*?"<>|]/g, '_')
    .trim()
    .slice(0, 120);
  return cleaned && cleaned !== '.' && cleaned !== '..' ? cleaned : 'file.bin';
}

function sanitizeMimeType(raw) {
  const base = String(raw || '')
    .split(';')[0]
    .trim()
    .toLowerCase();
  if (/^[a-z0-9.+-]+\/[a-z0-9.+-]+$/.test(base) && base.length <= 100) {
    return base;
  }
  return 'application/octet-stream';
}

async function readJsonBody(req, limit = 64 * 1024) {
  const r = req.body?.getReader();
  if (!r) fail('BODY_REQUIRED');
  const chunks = [];
  let size = 0;
  while (true) {
    const { done, value } = await r.read();
    if (done) break;
    size += value.length;
    if (size > limit) {
      await r.cancel();
      fail('BODY_TOO_LARGE', 413);
    }
    chunks.push(value);
  }
  try {
    const v = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (!v || typeof v !== 'object' || Array.isArray(v)) fail('INVALID_JSON');
    return v;
  } catch {
    fail('INVALID_JSON');
  }
}

async function readBinaryBody(req, limit) {
  const r = req.body?.getReader();
  if (!r) fail('BODY_REQUIRED');
  const chunks = [];
  let size = 0;
  while (true) {
    const { done, value } = await r.read();
    if (done) break;
    size += value.length;
    if (size > limit) {
      await r.cancel();
      fail('APP_FILE_TOO_LARGE', 413);
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks);
}

async function writeJsonAtomic(filePath, value) {
  await mkdir(dirname(filePath), { recursive: true, mode: 0o700 });
  const tmp = `${filePath}.tmp-${randomUUID()}`;
  const raw = JSON.stringify(value);
  await writeFile(tmp, raw, { mode: 0o600 });
  await rename(tmp, filePath);
  return Buffer.byteLength(raw, 'utf8');
}

async function dirSizeBytes(dir) {
  let total = 0;
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch (e) {
    if (e.code === 'ENOENT') return 0;
    throw e;
  }
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      total += await dirSizeBytes(full);
    } else if (entry.isFile()) {
      const st = await stat(full).catch(() => null);
      if (st) total += st.size;
    }
  }
  return total;
}

async function readCollectionFile(filePath) {
  try {
    const parsed = JSON.parse(await readFile(filePath, 'utf8'));
    return Array.isArray(parsed?.items) ? parsed.items : [];
  } catch (e) {
    if (e.code === 'ENOENT') return [];
    throw e;
  }
}

async function readFilesIndex(indexPath) {
  try {
    const parsed = JSON.parse(await readFile(indexPath, 'utf8'));
    return Array.isArray(parsed?.files) ? parsed.files : [];
  } catch (e) {
    if (e.code === 'ENOENT') return [];
    throw e;
  }
}

function resolveUserAvatar(state, user) {
  if (!user || user.id === 'root') return null;
  const rec = (state.users ?? []).find((u) => u.id === user.id);
  return rec?.avatar || null;
}

export async function appSdkHandler(req, store, segments, env = process.env) {
  try {
    if (!env.NP_SESSION_SECRET || env.NP_SESSION_SECRET.length < 32 || !env.NP_ADMIN_PASSWORD_HASH) {
      fail('AUTH_NOT_CONFIGURED', 503);
    }

    const parts = Array.isArray(segments) ? segments : String(segments || '').split('/').filter(Boolean);
    const area = parts[0] || '';
    const isMutation = !['GET', 'HEAD'].includes(req.method);
    assertSameOrigin(req, env, { requireOriginHeader: isMutation });

    const state = await store.read();
    const appRef = extractAppRef(req);
    const app = findActivePluginApp(state, appRef);
    const user = actor(state, readSessionCookie(req), env);

    // 1. Identity endpoint: GET /api/app-sdk/me
    if (area === 'me' && parts.length === 1) {
      if (req.method !== 'GET') fail('METHOD', 405);
      if (!app) fail('APP_SDK_APP_NOT_FOUND', 404);
      const returnTo = `${app.installer.basePath}/`;
      const loginUrl = `/api/identity/login?${new URLSearchParams({ returnTo }).toString()}`;
      const appSummary = {
        id: app.id,
        slug: app.installer.slug,
        name: app.name,
        version: app.version,
        kind: app.installer.kind,
        basePath: app.installer.basePath,
        capabilities: {
          auth: app.installer.auth === true,
          ai: app.installer.ai === true,
          appData: app.installer.appData === true,
          appFiles: app.installer.appFiles === true,
          spa: app.installer.spa === true,
        },
      };
      if (!user) {
        return json({ authenticated: false, user: null, loginUrl, app: appSummary });
      }
      if (!userCanAccessApp(state, app, user)) {
        fail('APP_ACCESS_DENIED', 403);
      }
      const avatar = resolveUserAvatar(state, user);
      return json({
        authenticated: true,
        user: {
          id: user.id,
          name: user.name,
          role: user.role,
          ...(avatar ? { avatar } : {}),
        },
        loginUrl,
        app: appSummary,
      });
    }

    if (!app) fail('APP_SDK_APP_NOT_FOUND', 404);
    if (!user) fail('APP_SDK_LOGIN_REQUIRED', 401);
    if (!userCanAccessApp(state, app, user)) fail('APP_ACCESS_DENIED', 403);

    const sdkRoot = resolveAppSdkRoot(env);
    const appHash = sha256(app.id);
    const userHash = sha256(user.id);

    // 2. Light Document Store: /api/app-sdk/data[/:collection[/:docId]]
    if (area === 'data') {
      if (app.installer.appData !== true) fail('APP_DATA_NOT_ENABLED', 403);

      const appDataDir = join(sdkRoot, 'data', appHash);
      const userDataDir = join(appDataDir, userHash);

      if (parts.length === 1) {
        if (req.method !== 'GET') fail('METHOD', 405);
        let names = [];
        try {
          names = (await readdir(userDataDir))
            .filter((f) => f.endsWith('.json'))
            .map((f) => f.slice(0, -5))
            .filter((n) => COLLECTION_RE.test(n))
            .sort();
        } catch (e) {
          if (e.code !== 'ENOENT') throw e;
        }
        return json({ collections: names });
      }

      const collection = parts[1];
      if (!COLLECTION_RE.test(collection)) fail('APP_DATA_COLLECTION_INVALID', 400);
      const colPath = join(userDataDir, `${collection}.json`);
      const lockKey = `data:${appHash}:${userHash}:${collection}`;

      if (parts.length === 2) {
        if (req.method === 'GET') {
          const url = new URL(req.url, 'http://localhost');
          const limit = Math.min(Math.max(Number.parseInt(url.searchParams.get('limit') || '50', 10) || 50, 1), 200);
          const offset = Math.max(Number.parseInt(url.searchParams.get('offset') || '0', 10) || 0, 0);
          const order = url.searchParams.get('order') === 'asc' ? 'asc' : 'desc';
          const q = (url.searchParams.get('q') || '').trim().toLowerCase().slice(0, 120);

          let items = await readCollectionFile(colPath);
          if (q) {
            items = items.filter((doc) => {
              const hay = `${doc.id} ${JSON.stringify(doc.data)}`.toLowerCase();
              return hay.includes(q);
            });
          }
          items.sort((a, b) =>
            order === 'asc'
              ? String(a.updatedAt).localeCompare(String(b.updatedAt))
              : String(b.updatedAt).localeCompare(String(a.updatedAt))
          );
          return json({
            collection,
            items: items.slice(offset, offset + limit),
            total: items.length,
            limit,
            offset,
          });
        }

        if (req.method === 'POST') {
          const body = await readJsonBody(req, APP_DATA_MAX_DOC_BYTES + 4096);
          if (body.data === undefined) fail('APP_DATA_PAYLOAD_REQUIRED', 400);
          const docId = body.id !== undefined ? String(body.id) : randomUUID();
          if (!DOC_ID_RE.test(docId)) fail('APP_DATA_ID_INVALID', 400);
          const serializedData = JSON.stringify(body.data);
          if (serializedData === undefined || Buffer.byteLength(serializedData, 'utf8') > APP_DATA_MAX_DOC_BYTES) {
            fail('APP_DATA_DOC_TOO_LARGE', 413);
          }

          const created = await withKeyLock(lockKey, async () => {
            const existingCols = await readdir(userDataDir).catch((e) => (e.code === 'ENOENT' ? [] : Promise.reject(e)));
            const colFileName = `${collection}.json`;
            if (!existingCols.includes(colFileName) && existingCols.filter((x) => x.endsWith('.json')).length >= APP_DATA_MAX_COLLECTIONS) {
              fail('APP_DATA_COLLECTION_LIMIT', 409);
            }
            const items = await readCollectionFile(colPath);
            if (items.some((x) => x.id === docId)) fail('APP_DATA_CONFLICT', 409);
            if (items.length >= APP_DATA_MAX_DOCS_PER_COLLECTION) fail('APP_DATA_QUOTA_EXCEEDED', 413);
            const appBytes = await dirSizeBytes(appDataDir);
            if (appBytes + Buffer.byteLength(serializedData, 'utf8') > APP_DATA_MAX_APP_BYTES) {
              fail('APP_DATA_QUOTA_EXCEEDED', 413);
            }
            const now = new Date().toISOString();
            const doc = { id: docId, data: JSON.parse(serializedData), createdAt: now, updatedAt: now };
            items.push(doc);
            await writeJsonAtomic(colPath, { collection, items });
            return doc;
          });
          return json(created, 201);
        }

        fail('METHOD', 405);
      }

      if (parts.length === 3) {
        const docId = parts[2];
        if (!DOC_ID_RE.test(docId)) fail('APP_DATA_ID_INVALID', 400);

        if (req.method === 'GET') {
          const items = await readCollectionFile(colPath);
          const doc = items.find((x) => x.id === docId);
          if (!doc) fail('APP_DATA_NOT_FOUND', 404);
          return json(doc);
        }

        if (req.method === 'PUT') {
          const body = await readJsonBody(req, APP_DATA_MAX_DOC_BYTES + 4096);
          if (body.data === undefined) fail('APP_DATA_PAYLOAD_REQUIRED', 400);
          const serializedData = JSON.stringify(body.data);
          if (serializedData === undefined || Buffer.byteLength(serializedData, 'utf8') > APP_DATA_MAX_DOC_BYTES) {
            fail('APP_DATA_DOC_TOO_LARGE', 413);
          }

          const saved = await withKeyLock(lockKey, async () => {
            const existingCols = await readdir(userDataDir).catch((e) => (e.code === 'ENOENT' ? [] : Promise.reject(e)));
            const colFileName = `${collection}.json`;
            if (!existingCols.includes(colFileName) && existingCols.filter((x) => x.endsWith('.json')).length >= APP_DATA_MAX_COLLECTIONS) {
              fail('APP_DATA_COLLECTION_LIMIT', 409);
            }
            const items = await readCollectionFile(colPath);
            const idx = items.findIndex((x) => x.id === docId);
            if (idx < 0 && items.length >= APP_DATA_MAX_DOCS_PER_COLLECTION) {
              fail('APP_DATA_QUOTA_EXCEEDED', 413);
            }
            const prevBytes = idx >= 0 ? Buffer.byteLength(JSON.stringify(items[idx].data), 'utf8') : 0;
            const nextBytes = Buffer.byteLength(serializedData, 'utf8');
            const delta = Math.max(0, nextBytes - prevBytes);
            if (delta > 0) {
              const appBytes = await dirSizeBytes(appDataDir);
              if (appBytes + delta > APP_DATA_MAX_APP_BYTES) fail('APP_DATA_QUOTA_EXCEEDED', 413);
            }
            const now = new Date().toISOString();
            const doc = {
              id: docId,
              data: JSON.parse(serializedData),
              createdAt: idx >= 0 ? items[idx].createdAt : now,
              updatedAt: now,
            };
            if (idx >= 0) items[idx] = doc;
            else items.push(doc);
            await writeJsonAtomic(colPath, { collection, items });
            return doc;
          });
          return json(saved, 200);
        }

        if (req.method === 'DELETE') {
          await withKeyLock(lockKey, async () => {
            const items = await readCollectionFile(colPath);
            const next = items.filter((x) => x.id !== docId);
            if (next.length === items.length) fail('APP_DATA_NOT_FOUND', 404);
            await writeJsonAtomic(colPath, { collection, items: next });
          });
          return json({ ok: true, id: docId });
        }

        fail('METHOD', 405);
      }

      fail('NOT_FOUND', 404);
    }

    // 3. Light File Store: /api/app-sdk/files[/:fileId]
    if (area === 'files') {
      if (app.installer.appFiles !== true) fail('APP_FILES_NOT_ENABLED', 403);

      const appFilesDir = join(sdkRoot, 'files', appHash);
      const userFilesDir = join(appFilesDir, userHash);
      const indexPath = join(userFilesDir, 'index.json');
      const lockKey = `files:${appHash}:${userHash}`;
      const fileUrl = (id) => `/api/app-sdk/files/${id}?app=${encodeURIComponent(app.installer.slug)}`;

      if (parts.length === 1) {
        if (req.method === 'GET') {
          const files = await readFilesIndex(indexPath);
          const totalBytes = files.reduce((sum, f) => sum + (Number(f.size) || 0), 0);
          return json({
            files: files.map((f) => ({ ...f, url: fileUrl(f.id) })),
            totalBytes,
            quotaBytes: APP_FILES_MAX_APP_BYTES,
            maxFileBytes: maxFileBytes(env),
          });
        }

        if (req.method === 'POST') {
          const limitBytes = maxFileBytes(env);
          const ct = (req.headers.get('content-type') || '').toLowerCase();
          let fileName;
          let mimeType;
          let buffer;

          if (ct.startsWith('multipart/form-data')) {
            let form;
            try {
              form = await req.formData();
            } catch {
              fail('APP_FILE_UPLOAD_INVALID', 400);
            }
            const uploaded = form.get('file');
            if (!uploaded || typeof uploaded === 'string' || typeof uploaded.arrayBuffer !== 'function') {
              fail('APP_FILE_REQUIRED', 400);
            }
            if (uploaded.size > limitBytes) fail('APP_FILE_TOO_LARGE', 413);
            buffer = Buffer.from(await uploaded.arrayBuffer());
            if (buffer.length > limitBytes) fail('APP_FILE_TOO_LARGE', 413);
            const customName = form.get('name');
            fileName = sanitizeFileName(typeof customName === 'string' && customName.trim() ? customName : uploaded.name);
            mimeType = sanitizeMimeType(uploaded.type);
          } else {
            buffer = await readBinaryBody(req, limitBytes);
            let rawName = req.headers.get('x-file-name') || 'file.bin';
            try {
              rawName = decodeURIComponent(rawName);
            } catch {}
            fileName = sanitizeFileName(rawName);
            mimeType = sanitizeMimeType(req.headers.get('content-type'));
          }

          if (!buffer.length) fail('APP_FILE_EMPTY', 400);

          const meta = await withKeyLock(lockKey, async () => {
            const files = await readFilesIndex(indexPath);
            if (files.length >= APP_FILES_MAX_COUNT) fail('APP_FILES_QUOTA_EXCEEDED', 413);
            const appBytes = await dirSizeBytes(appFilesDir);
            if (appBytes + buffer.length > APP_FILES_MAX_APP_BYTES) {
              fail('APP_FILES_QUOTA_EXCEEDED', 413);
            }
            const id = randomUUID();
            const binPath = join(userFilesDir, `${id}.bin`);
            const tmpPath = `${binPath}.tmp-${randomUUID()}`;
            await mkdir(userFilesDir, { recursive: true, mode: 0o700 });
            await writeFile(tmpPath, buffer, { mode: 0o600 });
            await rename(tmpPath, binPath);
            const entry = {
              id,
              name: fileName,
              mimeType,
              size: buffer.length,
              sha256: sha256(buffer),
              createdAt: new Date().toISOString(),
            };
            files.unshift(entry);
            await writeJsonAtomic(indexPath, { files });
            return entry;
          });

          return json({ ...meta, url: fileUrl(meta.id) }, 201);
        }

        fail('METHOD', 405);
      }

      if (parts.length === 2) {
        const fileId = parts[1];
        if (!UUID_RE.test(fileId)) fail('APP_FILE_ID_INVALID', 400);

        if (req.method === 'GET') {
          const files = await readFilesIndex(indexPath);
          const entry = files.find((f) => f.id === fileId);
          if (!entry) fail('APP_FILE_NOT_FOUND', 404);
          let bytes;
          try {
            bytes = await readFile(join(userFilesDir, `${fileId}.bin`));
          } catch (e) {
            if (e.code === 'ENOENT') fail('APP_FILE_NOT_FOUND', 404);
            throw e;
          }
          const inline = SAFE_INLINE_MIMES.has(entry.mimeType);
          const disposition = `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(entry.name)}`;
          return new Response(bytes, {
            status: 200,
            headers: {
              'Content-Type': entry.mimeType,
              'Content-Length': String(bytes.length),
              'Content-Disposition': disposition,
              'Content-Security-Policy': 'sandbox',
              'X-Content-Type-Options': 'nosniff',
              'Cache-Control': 'private, no-store',
              'Referrer-Policy': 'no-referrer',
            },
          });
        }

        if (req.method === 'DELETE') {
          await withKeyLock(lockKey, async () => {
            const files = await readFilesIndex(indexPath);
            const next = files.filter((f) => f.id !== fileId);
            if (next.length === files.length) fail('APP_FILE_NOT_FOUND', 404);
            await unlink(join(userFilesDir, `${fileId}.bin`)).catch((e) => {
              if (e.code !== 'ENOENT') throw e;
            });
            await writeJsonAtomic(indexPath, { files: next });
          });
          return json({ ok: true, id: fileId });
        }

        fail('METHOD', 405);
      }

      fail('NOT_FOUND', 404);
    }

    return json({ error: 'NOT_FOUND' }, 404);
  } catch (e) {
    if (!e?.status) {
      console.error('[app-sdk]', Array.isArray(segments) ? segments.join('/') : String(segments || ''), e?.code || e?.name || 'Error');
    }
    return json({ error: e.status ? e.message : 'APP_SDK_ERROR' }, e.status || 503);
  }
}
