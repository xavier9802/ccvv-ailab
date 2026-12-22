// AILAB App ZIP 1.0 (legacy V0.7.x) & Plugin ZIP 2.0 (V0.8.x ailab.json).
// Unsigned, administrator-admitted Next.js standalone application packages.
// ZIP is an interchange format, not a publisher signature: the installer always
// enforces strict archive bounds, safe extraction, container isolation, host-pinned
// runtimes, and explicit administrator capability consent.

import { open, mkdir, rm, lstat, realpath, stat, readFile, readdir, writeFile } from 'node:fs/promises';
import { createReadStream, createWriteStream } from 'node:fs';
import { join, dirname, resolve, sep } from 'node:path';
import { createHash } from 'node:crypto';
import { deflateRawSync, inflateRawSync, createInflateRaw } from 'node:zlib';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { nativeLayout } from './native-layout.mjs';
import { pwaProfile, validateWebManifest } from './app-pwa.mjs';
import { configurationSchema } from './app-config.mjs';
import { storageSchema } from './app-storage.mjs';
import { databaseSchema } from './app-db-schema.mjs';

export const APP_ZIP_MAX_PACKAGE = 200 * 1024 ** 2;
export const APP_ZIP_MAX_STATIC_PACKAGE = 50 * 1024 ** 2;
export const APP_ZIP_MAX_RAW = 384 * 1024 ** 2;
export const APP_ZIP_MAX_STATIC_RAW = 128 * 1024 ** 2;
export const APP_ZIP_MAX_FILES = 12000;
export const APP_ZIP_MAX_FILE = 96 * 1024 ** 2;

const fail = (code) => {
  throw Error(code);
};

const HEX = /^[a-f0-9]{64}$/;
const ID = /^[a-z][a-z0-9-]*(\.[a-z][a-z0-9-]*){2,}$/;
const SLUG = /^[a-z][a-z0-9-]{1,39}$/;
const VERSION = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

const hash = (buf) => createHash('sha256').update(buf).digest('hex');

const crcTable = Uint32Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) {
    c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  return c >>> 0;
});

function crcUpdate(c, buf) {
  for (const v of buf) {
    c = crcTable[(c ^ v) & 255] ^ (c >>> 8);
  }
  return c >>> 0;
}

function crc32(buf) {
  return (crcUpdate(0xffffffff, buf) ^ 0xffffffff) >>> 0;
}

async function readAt(file, length, position) {
  const buf = Buffer.alloc(length);
  let offset = 0;
  while (offset < length) {
    const r = await file.read(buf, offset, length - offset, position + offset);
    if (!r.bytesRead) fail('APP_ZIP_TRUNCATED');
    offset += r.bytesRead;
  }
  return buf;
}

function safeName(name, dir = false) {
  if (
    typeof name !== 'string' ||
    !name ||
    name.length > 512 ||
    name.includes('\\') ||
    name.startsWith('/') ||
    name.includes('\0') ||
    /^[A-Za-z]:/.test(name) ||
    /[\x00-\x1f\x7f]/.test(name)
  ) {
    fail('APP_ZIP_PATH_INVALID');
  }
  const raw = dir ? name.slice(0, -1) : name;
  if (
    !raw ||
    raw
      .split('/')
      .some(
        (seg) =>
          !seg ||
          seg === '.' ||
          seg === '..' ||
          seg.length > 255 ||
          /^\.env(?:\.|$)/i.test(seg) ||
          seg.toLowerCase() === '.git'
      )
  ) {
    fail('APP_ZIP_PATH_INVALID');
  }
  const allowedRootFiles = ['ailab.json', 'manifest.json', 'sbom.spdx.json', 'README.md'];
  if (
    !allowedRootFiles.includes(raw) &&
    !(dir && ['payload', 'licenses'].includes(raw)) &&
    !raw.startsWith('payload/') &&
    !raw.startsWith('licenses/')
  ) {
    fail('APP_ZIP_ROOT_INVALID');
  }
  return raw;
}

function normalizeConfigField(rawConfig) {
  if (!Array.isArray(rawConfig) || rawConfig.length === 0 || rawConfig.length > 32) {
    fail('APP_ZIP_CONFIGURATION_EMPTY');
  }
  const declarations = [];
  const meta = {};
  for (const item of rawConfig) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      fail('APP_CONFIG_SCHEMA_INVALID');
    }
    const allowedKeys = ['name', 'required', 'secret', 'label', 'description'];
    if (Object.keys(item).some((k) => !allowedKeys.includes(k))) {
      fail('APP_CONFIG_SCHEMA_INVALID');
    }
    const required = item.required === undefined ? false : item.required;
    const secret = item.secret === undefined ? false : item.secret;
    declarations.push({ name: item.name, required, secret });
    if (item.label !== undefined) {
      if (typeof item.label !== 'string' || !item.label.trim() || item.label.length > 80) {
        fail('APP_CONFIG_SCHEMA_INVALID');
      }
      meta[item.name] = { ...(meta[item.name] ?? {}), label: item.label.trim() };
    }
    if (item.description !== undefined) {
      if (typeof item.description !== 'string' || item.description.length > 200) {
        fail('APP_CONFIG_SCHEMA_INVALID');
      }
      meta[item.name] = { ...(meta[item.name] ?? {}), description: item.description.trim() };
    }
  }
  return {
    configuration: configurationSchema(declarations),
    configMeta: Object.keys(meta).length ? meta : undefined,
  };
}

function normalizeStorageInput(raw) {
  if (raw === undefined || raw === false) return undefined;
  if (raw === true) {
    return storageSchema({ quotaMiB: 256, cache: true, dataVersion: '1' });
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    fail('APP_STORAGE_SCHEMA_INVALID');
  }
  return storageSchema({
    quotaMiB: raw.quotaMiB ?? 256,
    cache: raw.cache ?? true,
    dataVersion: raw.dataVersion ?? '1',
  });
}

function normalizeDatabaseInput(rawDb, rawSchema, rawDbDataVersion) {
  let database;
  let dbDataVersion;
  if (rawDb === true || rawDb === 'postgresql') {
    database = 'postgresql';
  } else if (rawDb && typeof rawDb === 'object' && !Array.isArray(rawDb)) {
    const allowed = ['dataVersion'];
    if (Object.keys(rawDb).some((k) => !allowed.includes(k))) fail('APP_ZIP_MANIFEST_INVALID');
    database = 'postgresql';
    if (rawDb.dataVersion !== undefined) dbDataVersion = rawDb.dataVersion;
  } else if (rawDb !== undefined && rawDb !== false) {
    fail('APP_ZIP_MANIFEST_INVALID');
  }

  if (rawDbDataVersion !== undefined) {
    if (!database || dbDataVersion !== undefined) fail('APP_ZIP_MANIFEST_INVALID');
    dbDataVersion = rawDbDataVersion;
  }

  let dbSchema;
  if (rawSchema !== undefined) {
    if (!database) fail('APP_ZIP_MANIFEST_INVALID');
    if (!rawSchema || typeof rawSchema !== 'object' || Array.isArray(rawSchema)) {
      fail('APP_DB_SCHEMA_INVALID');
    }
    dbSchema = databaseSchema({
      dataVersion: rawSchema.dataVersion ?? dbDataVersion ?? '1',
      migrations: rawSchema.migrations,
    });
    dbDataVersion = undefined;
  } else if (database) {
    dbDataVersion = dbDataVersion ?? '1';
    if (typeof dbDataVersion !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,47}$/.test(dbDataVersion)) {
      fail('APP_DB_SCHEMA_INVALID');
    }
  }
  return { database, dbSchema, dbDataVersion };
}

function detectEntrypoint(payloadFileNames) {
  if (payloadFileNames.includes('payload/server.js')) {
    return 'server.js';
  }
  const candidates = payloadFileNames
    .filter((name) => name.startsWith('payload/') && name.endsWith('/server.js'))
    .map((name) => name.slice('payload/'.length))
    .filter((rel) => {
      const segs = rel.split('/');
      return segs.length <= 5 && !segs.includes('node_modules') && !segs.includes('.next');
    });
  if (candidates.length === 1) {
    return nativeLayout(candidates[0]).entrypoint;
  }
  fail('APP_ZIP_ENTRYPOINT_INVALID');
}

function validateLegacyV1Manifest(m) {
  const allowed = [
    'format',
    'id',
    'slug',
    'version',
    'name',
    'description',
    'kind',
    'basePath',
    'platform',
    'runtime',
    'runtimeDigest',
    'entrypoint',
    'arch',
    'memoryMiB',
    'cpu',
    'stateless',
    'pwa',
    'configuration',
  ];
  if (
    !m ||
    typeof m !== 'object' ||
    Array.isArray(m) ||
    Object.keys(m).some((k) => !allowed.includes(k)) ||
    m.format !== 1 ||
    !ID.test(m.id || '') ||
    m.id.length > 100 ||
    !SLUG.test(m.slug || '') ||
    !VERSION.test(m.version || '') ||
    m.version.length > 32 ||
    typeof m.name !== 'string' ||
    !m.name.trim() ||
    m.name.length > 80 ||
    typeof m.description !== 'string' ||
    m.description.length > 500 ||
    m.kind !== 'native' ||
    m.basePath !== '/apps/' + m.slug ||
    m.platform !== '0.7.x' ||
    m.runtime !== 'ailab-node22-v1' ||
    typeof m.runtimeDigest !== 'string' ||
    !HEX.test(m.runtimeDigest) ||
    /^0{64}$/.test(m.runtimeDigest) ||
    m.arch !== 'linux/amd64' ||
    m.stateless !== true ||
    !Number.isInteger(m.memoryMiB) ||
    m.memoryMiB < 128 ||
    m.memoryMiB > 320 ||
    typeof m.cpu !== 'number' ||
    !Number.isFinite(m.cpu) ||
    m.cpu < 0.1 ||
    m.cpu > 0.5
  ) {
    fail('APP_ZIP_MANIFEST_INVALID');
  }
  const entry = nativeLayout(m.entrypoint || 'server.js').entrypoint;
  if (entry !== m.entrypoint) fail('APP_ZIP_ENTRYPOINT_INVALID');
  pwaProfile(m.pwa, m.basePath);
  if (m.configuration !== undefined && !configurationSchema(m.configuration).length) {
    fail('APP_ZIP_CONFIGURATION_EMPTY');
  }
  return { manifest: m, formatVersion: 1, configMeta: undefined };
}

export function normalizePluginIcon(raw) {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw !== 'string') fail('APP_ICON_INVALID');
  const v = raw.trim();
  if (!v) return null;
  if (v.length > 64 || /[\x00-\x1f<>\"'`\\]/.test(v)) fail('APP_ICON_INVALID');
  // 1. Named icon key (e.g. compass, book, bot, rocket)
  if (/^[a-z][a-z0-9-]{1,23}$/.test(v)) return v;
  // 2. Relative icon asset path inside the app (e.g. /icon.svg, /assets/logo.png)
  if (/^\/(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-]+\.(?:svg|png|webp|jpg|jpeg|ico)$/.test(v)) return v;
  // 3. Short emoji / symbol badge (no whitespace or URI delimiters)
  const chars = [...v];
  if (chars.length >= 1 && chars.length <= 8 && !/[\s:/;?&#=]/.test(v)) return v;
  fail('APP_ICON_INVALID');
}

/**
 * Normalize and validate a Plugin ZIP 2.0 (`ailab.json`) manifest.
 * Only `slug`, `name`, and `version` are strictly required; everything else uses
 * safe platform conventions.
 */
export function normalizePluginManifest(m, { detectedEntrypoint } = {}) {
  const allowed = [
    'format',
    'id',
    'slug',
    'version',
    'name',
    'description',
    'kind',
    'basePath',
    'platform',
    'runtime',
    'runtimeDigest',
    'entrypoint',
    'arch',
    'memoryMiB',
    'cpu',
    'stateless',
    'pwa',
    'config',
    'configuration',
    'capabilities',
    'database',
    'databaseDataVersion',
    'dbSchema',
    'storage',
    'auth',
    'ai',
    'appData',
    'appFiles',
    'spa',
    'adminPath',
    'icon',
  ];
  if (!m || typeof m !== 'object' || Array.isArray(m)) {
    fail('APP_ZIP_MANIFEST_INVALID');
  }
  if (Object.keys(m).some((k) => !allowed.includes(k))) {
    fail('APP_ZIP_MANIFEST_INVALID');
  }
  if (m.format !== undefined && m.format !== 2) {
    fail('APP_ZIP_MANIFEST_INVALID');
  }
  if (!SLUG.test(m.slug || '')) fail('APP_ZIP_MANIFEST_INVALID');
  if (!VERSION.test(m.version || '') || m.version.length > 32) fail('APP_ZIP_MANIFEST_INVALID');
  if (typeof m.name !== 'string' || !m.name.trim() || m.name.length > 80) {
    fail('APP_ZIP_MANIFEST_INVALID');
  }

  const description = m.description === undefined ? '' : m.description;
  if (typeof description !== 'string' || description.length > 500) {
    fail('APP_ZIP_MANIFEST_INVALID');
  }

  const id = m.id === undefined ? `app.ailab.${m.slug}` : m.id;
  if (typeof id !== 'string' || !ID.test(id) || id.length > 100) {
    fail('APP_ZIP_MANIFEST_INVALID');
  }

  const basePath = `/apps/${m.slug}`;
  if (m.basePath !== undefined && m.basePath !== basePath) {
    fail('APP_ZIP_MANIFEST_INVALID');
  }
  if (m.kind !== undefined && !['native', 'static'].includes(m.kind)) {
    fail('APP_ZIP_MANIFEST_INVALID');
  }
  if (m.platform !== undefined && !['0.8.x', '0.9.x', '1.0.x', '1.1.x', '1.2.x'].includes(m.platform)) {
    fail('APP_ZIP_MANIFEST_INVALID');
  }
  if (m.runtime !== undefined && !['node22', 'ailab-node22-v1', 'static'].includes(m.runtime)) {
    fail('APP_ZIP_MANIFEST_INVALID');
  }
  if (
    (m.kind === 'static' && m.runtime !== undefined && m.runtime !== 'static') ||
    (m.kind === 'native' && m.runtime === 'static')
  ) {
    fail('APP_ZIP_MANIFEST_INVALID');
  }
  const isStatic = m.kind === 'static' || m.runtime === 'static';
  if (m.spa !== undefined && typeof m.spa !== 'boolean') {
    fail('APP_ZIP_MANIFEST_INVALID');
  }
  if (m.spa === true && !isStatic) {
    fail('APP_ZIP_MANIFEST_INVALID');
  }
  const spa = isStatic && m.spa === true;

  if (m.runtimeDigest !== undefined) {
    if (
      isStatic ||
      typeof m.runtimeDigest !== 'string' ||
      !HEX.test(m.runtimeDigest) ||
      /^0{64}$/.test(m.runtimeDigest)
    ) {
      fail('APP_ZIP_MANIFEST_INVALID');
    }
  }
  if (m.arch !== undefined && (isStatic || m.arch !== 'linux/amd64')) {
    fail('APP_ZIP_MANIFEST_INVALID');
  }

  let memoryMiB = 0;
  let cpu = 0;
  let entry;
  if (isStatic) {
    if (m.memoryMiB !== undefined && m.memoryMiB !== 0) fail('APP_ZIP_MANIFEST_INVALID');
    if (m.cpu !== undefined && m.cpu !== 0) fail('APP_ZIP_MANIFEST_INVALID');
    if (m.entrypoint !== undefined) fail('APP_ZIP_MANIFEST_INVALID');
  } else {
    memoryMiB = m.memoryMiB === undefined ? 256 : m.memoryMiB;
    if (!Number.isInteger(memoryMiB) || memoryMiB < 128 || memoryMiB > 2048) {
      fail('APP_ZIP_MANIFEST_INVALID');
    }
    cpu = m.cpu === undefined ? 0.25 : m.cpu;
    if (typeof cpu !== 'number' || !Number.isFinite(cpu) || cpu < 0.1 || cpu > 4.0) {
      fail('APP_ZIP_MANIFEST_INVALID');
    }
    const rawEntry = m.entrypoint ?? detectedEntrypoint ?? 'server.js';
    entry = nativeLayout(rawEntry).entrypoint;
    if (m.entrypoint !== undefined && entry !== m.entrypoint) {
      fail('APP_ZIP_ENTRYPOINT_INVALID');
    }
  }

  let adminPath;
  if (m.adminPath !== undefined) {
    if (
      typeof m.adminPath !== 'string' ||
      m.adminPath.length > 120 ||
      !/^\/(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-]+$/.test(m.adminPath)
    ) {
      fail('APP_ZIP_MANIFEST_INVALID');
    }
    adminPath = m.adminPath;
  }

  let icon;
  if (m.icon !== undefined) {
    try {
      const normalizedIcon = normalizePluginIcon(m.icon);
      if (typeof normalizedIcon === 'string') icon = normalizedIcon;
    } catch {
      fail('APP_ZIP_MANIFEST_INVALID');
    }
  }

  // Configuration: accept either `config` or `configuration`, not both (native only)
  if (m.config !== undefined && m.configuration !== undefined) {
    fail('APP_ZIP_MANIFEST_INVALID');
  }
  const rawConfig = m.config ?? m.configuration;
  if (isStatic && rawConfig !== undefined) {
    fail('APP_ZIP_MANIFEST_INVALID');
  }
  let configuration;
  let configMeta;
  if (rawConfig !== undefined) {
    const parsedConfig = normalizeConfigField(rawConfig);
    configuration = parsedConfig.configuration;
    configMeta = parsedConfig.configMeta;
  }

  // Capabilities: allow nested `capabilities` or top-level flags
  const caps = m.capabilities ?? {};
  if (caps !== undefined && (typeof caps !== 'object' || Array.isArray(caps) || caps === null)) {
    fail('APP_ZIP_MANIFEST_INVALID');
  }
  const allowedCapKeys = ['database', 'databaseDataVersion', 'storage', 'dbSchema', 'auth', 'ai', 'appData', 'appFiles'];
  if (Object.keys(caps).some((k) => !allowedCapKeys.includes(k))) {
    fail('APP_ZIP_MANIFEST_INVALID');
  }
  if (
    (caps.database !== undefined && m.database !== undefined) ||
    (caps.databaseDataVersion !== undefined && m.databaseDataVersion !== undefined) ||
    (caps.storage !== undefined && m.storage !== undefined) ||
    (caps.dbSchema !== undefined && m.dbSchema !== undefined) ||
    (caps.auth !== undefined && m.auth !== undefined) ||
    (caps.ai !== undefined && m.ai !== undefined) ||
    (caps.appData !== undefined && m.appData !== undefined) ||
    (caps.appFiles !== undefined && m.appFiles !== undefined)
  ) {
    fail('APP_ZIP_MANIFEST_INVALID');
  }

  const rawAuth = caps.auth ?? m.auth;
  if (rawAuth !== undefined && typeof rawAuth !== 'boolean') {
    fail('APP_ZIP_MANIFEST_INVALID');
  }
  const auth = rawAuth === true;

  const rawAi = caps.ai ?? m.ai;
  if (rawAi !== undefined && typeof rawAi !== 'boolean') {
    fail('APP_ZIP_MANIFEST_INVALID');
  }
  const ai = rawAi === true;

  const rawAppData = caps.appData ?? m.appData;
  if (rawAppData !== undefined && typeof rawAppData !== 'boolean') {
    fail('APP_ZIP_MANIFEST_INVALID');
  }
  const appData = rawAppData === true;

  const rawAppFiles = caps.appFiles ?? m.appFiles;
  if (rawAppFiles !== undefined && typeof rawAppFiles !== 'boolean') {
    fail('APP_ZIP_MANIFEST_INVALID');
  }
  const appFiles = rawAppFiles === true;

  const storage = normalizeStorageInput(caps.storage ?? m.storage);
  const { database, dbSchema, dbDataVersion } = normalizeDatabaseInput(
    caps.database ?? m.database,
    caps.dbSchema ?? m.dbSchema,
    caps.databaseDataVersion ?? m.databaseDataVersion
  );
  if (isStatic && (database || storage)) {
    fail('APP_ZIP_MANIFEST_INVALID');
  }

  const isStateless = !database && !storage;
  if (m.stateless !== undefined && m.stateless !== isStateless) {
    fail('APP_ZIP_MANIFEST_INVALID');
  }

  // PWA mode: 'auto' (default), 'required', 'disabled'
  let pwaMode = 'auto';
  let pwa;
  if (m.pwa === false) {
    pwaMode = 'disabled';
  } else if (m.pwa === true) {
    pwaMode = 'required';
    pwa = pwaProfile(
      { manifest: `${basePath}/manifest.webmanifest`, serviceWorker: `${basePath}/sw.js` },
      basePath
    );
  } else if (m.pwa !== undefined) {
    pwaMode = 'required';
    pwa = pwaProfile(m.pwa, basePath);
  }

  const normalized = isStatic
    ? {
        format: 2,
        id,
        slug: m.slug,
        version: m.version,
        name: m.name.trim(),
        description,
        kind: 'static',
        basePath,
        platform: '1.2.x',
        runtime: 'static',
        memoryMiB: 0,
        cpu: 0,
        stateless: true,
        ...(spa ? { spa: true } : {}),
        ...(pwa ? { pwa } : {}),
        ...(auth ? { auth: true } : {}),
        ...(ai ? { ai: true } : {}),
        ...(appData ? { appData: true } : {}),
        ...(appFiles ? { appFiles: true } : {}),
        ...(adminPath ? { adminPath } : {}),
        ...(icon ? { icon } : {}),
      }
    : {
        format: 2,
        id,
        slug: m.slug,
        version: m.version,
        name: m.name.trim(),
        description,
        kind: 'native',
        basePath,
        platform: '0.8.x',
        runtime: 'ailab-node22-v1',
        ...(m.runtimeDigest ? { runtimeDigest: m.runtimeDigest } : {}),
        entrypoint: entry,
        arch: 'linux/amd64',
        memoryMiB,
        cpu,
        stateless: isStateless,
        ...(pwa ? { pwa } : {}),
        ...(configuration ? { configuration } : {}),
        ...(storage ? { storage } : {}),
        ...(database ? { database } : {}),
        ...(dbDataVersion ? { dbDataVersion } : {}),
        ...(dbSchema ? { dbSchema } : {}),
        ...(auth ? { auth: true } : {}),
        ...(ai ? { ai: true } : {}),
        ...(appData ? { appData: true } : {}),
        ...(appFiles ? { appFiles: true } : {}),
        ...(adminPath ? { adminPath } : {}),
        ...(icon ? { icon } : {}),
      };

  return { manifest: normalized, formatVersion: 2, configMeta, pwaMode };
}

function parseExtra(buf, start, length) {
  let pos = start;
  const end = start + length;
  while (pos < end) {
    if (pos + 4 > end) fail('APP_ZIP_EXTRA_INVALID');
    const id = buf.readUInt16LE(pos);
    const size = buf.readUInt16LE(pos + 2);
    pos += 4;
    if (pos + size > end || id === 1) fail('APP_ZIP_EXTRA_INVALID');
    pos += size;
  }
}

function decodeName(buf, utf8) {
  if (!utf8 && buf.some((x) => x > 127)) fail('APP_ZIP_ENCODING_INVALID');
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buf);
  } catch {
    fail('APP_ZIP_ENCODING_INVALID');
  }
}

async function hashFile(path) {
  const h = createHash('sha256');
  for await (const chunk of createReadStream(path)) {
    h.update(chunk);
  }
  return h.digest('hex');
}

async function readEntryBuffer(path, entry, max) {
  if (entry.usize > max || entry.csize > APP_ZIP_MAX_PACKAGE) {
    fail('APP_ZIP_ENTRY_LIMIT');
  }
  const f = await open(path, 'r');
  try {
    const raw = await readAt(f, entry.csize, entry.dataOffset);
    const out = entry.method === 0 ? raw : inflateRawSync(raw, { maxOutputLength: max });
    if (out.length !== entry.usize || crc32(out) !== entry.crc) {
      fail('APP_ZIP_CRC_MISMATCH');
    }
    return out;
  } finally {
    await f.close();
  }
}

function validateSpdxDocument(sbom) {
  if (!/^SPDX-2\.[23]$/.test(sbom?.spdxVersion || '') || !Array.isArray(sbom.packages) || !sbom.packages.length) {
    fail('APP_ZIP_SPDX_INVALID');
  }
}

export async function inspectAppZip(path) {
  const f = await open(path, 'r');
  try {
    const st = await f.stat();
    if (!st.isFile() || st.size < 64 || st.size > APP_ZIP_MAX_PACKAGE) {
      fail('APP_ZIP_SIZE');
    }

    const tailSize = Math.min(st.size, 65557);
    const tail = await readAt(f, tailSize, st.size - tailSize);
    let eocdPos = -1;
    for (let i = tail.length - 22; i >= 0; i--) {
      if (tail.readUInt32LE(i) === 0x06054b50 && i + 22 + tail.readUInt16LE(i + 20) === tail.length) {
        eocdPos = i;
        break;
      }
    }
    if (eocdPos < 0) fail('APP_ZIP_EOCD_INVALID');

    const disk = tail.readUInt16LE(eocdPos + 4);
    const cdDisk = tail.readUInt16LE(eocdPos + 6);
    const diskCount = tail.readUInt16LE(eocdPos + 8);
    const count = tail.readUInt16LE(eocdPos + 10);
    const cdSize = tail.readUInt32LE(eocdPos + 12);
    const cdOffset = tail.readUInt32LE(eocdPos + 16);
    const comment = tail.readUInt16LE(eocdPos + 20);
    const eocd = st.size - tailSize + eocdPos;

    if (
      disk ||
      cdDisk ||
      diskCount !== count ||
      !count ||
      count > APP_ZIP_MAX_FILES ||
      comment ||
      cdSize > 16 * 1024 ** 2 ||
      cdOffset + cdSize !== eocd ||
      count === 0xffff ||
      cdOffset === 0xffffffff ||
      cdSize === 0xffffffff
    ) {
      fail('APP_ZIP_DIRECTORY_INVALID');
    }

    let pos = cdOffset;
    const entries = [];
    const names = new Set();
    const ranges = [];

    for (let i = 0; i < count; i++) {
      const h = await readAt(f, 46, pos);
      if (h.readUInt32LE(0) !== 0x02014b50) fail('APP_ZIP_DIRECTORY_INVALID');
      const made = h.readUInt16LE(4);
      const flags = h.readUInt16LE(8);
      const method = h.readUInt16LE(10);
      const crc = h.readUInt32LE(16);
      const csize = h.readUInt32LE(20);
      const usize = h.readUInt32LE(24);
      const nl = h.readUInt16LE(28);
      const el = h.readUInt16LE(30);
      const cl = h.readUInt16LE(32);
      const diskStart = h.readUInt16LE(34);
      const attrs = h.readUInt32LE(38);
      const local = h.readUInt32LE(42);

      if (
        !nl ||
        cl ||
        diskStart ||
        flags & ~0x080e ||
        flags & 1 ||
        ![0, 8].includes(method) ||
        (method === 0 && flags & 6) ||
        csize === 0xffffffff ||
        usize === 0xffffffff ||
        local === 0xffffffff ||
        usize > APP_ZIP_MAX_FILE ||
        csize > APP_ZIP_MAX_PACKAGE
      ) {
        fail('APP_ZIP_ENTRY_INVALID');
      }

      const meta = await readAt(f, nl + el, pos + 46);
      const name = decodeName(meta.subarray(0, nl), !!(flags & 0x800));
      const dir = name.endsWith('/');
      const clean = safeName(name, dir);
      parseExtra(meta, nl, el);
      if (names.has(name)) fail('APP_ZIP_DUPLICATE_PATH');
      names.add(name);

      const os = made >>> 8;
      const mode = attrs >>> 16;
      const type = mode & 0o170000;
      if (os === 3 && type && type !== (dir ? 0o040000 : 0o100000)) {
        fail('APP_ZIP_SPECIAL_FILE');
      }
      if ((dir && (usize || csize)) || (!dir && usize > APP_ZIP_MAX_FILE) || (method === 0 && csize !== usize)) {
        fail('APP_ZIP_ENTRY_SIZE');
      }

      const lh = await readAt(f, 30, local);
      if (lh.readUInt32LE(0) !== 0x04034b50 || lh.readUInt16LE(6) !== flags || lh.readUInt16LE(8) !== method) {
        fail('APP_ZIP_LOCAL_HEADER_INVALID');
      }
      const lnl = lh.readUInt16LE(26);
      const lel = lh.readUInt16LE(28);
      const localMeta = await readAt(f, lnl + lel, local + 30);
      if (decodeName(localMeta.subarray(0, lnl), !!(flags & 0x800)) !== name) {
        fail('APP_ZIP_LOCAL_NAME_MISMATCH');
      }
      parseExtra(localMeta, lnl, lel);

      const lc = lh.readUInt32LE(14);
      const lcs = lh.readUInt32LE(18);
      const lus = lh.readUInt32LE(22);
      const descriptor = !!(flags & 8);
      if (
        (!descriptor && (lc !== crc || lcs !== csize || lus !== usize)) ||
        (descriptor && [lc, lcs, lus].some((x) => x !== 0) && !(lc === crc && lcs === csize && lus === usize))
      ) {
        fail('APP_ZIP_LOCAL_SIZE_MISMATCH');
      }

      const dataOffset = local + 30 + lnl + lel;
      const dataEnd = dataOffset + csize;
      if (dataOffset < 0 || dataEnd > cdOffset) fail('APP_ZIP_DATA_RANGE');

      let end = dataEnd;
      if (descriptor) {
        const desc = await readAt(f, 16, dataEnd);
        const off = desc.readUInt32LE(0) === 0x08074b50 ? 4 : 0;
        if (
          desc.readUInt32LE(off) !== crc ||
          desc.readUInt32LE(off + 4) !== csize ||
          desc.readUInt32LE(off + 8) !== usize
        ) {
          fail('APP_ZIP_DESCRIPTOR_INVALID');
        }
        end = dataEnd + off + 12;
        if (end > cdOffset) fail('APP_ZIP_DESCRIPTOR_INVALID');
      }

      ranges.push({ start: local, end });
      entries.push({ name: clean, dir, method, flags, crc, csize, usize, dataOffset, local, end });
      pos += 46 + nl + el + cl;
    }

    if (pos !== cdOffset + cdSize) fail('APP_ZIP_DIRECTORY_SIZE');

    ranges.sort((a, b) => a.start - b.start);
    for (let i = 1; i < ranges.length; i++) {
      if (ranges[i].start < ranges[i - 1].end) fail('APP_ZIP_ENTRY_OVERLAP');
    }

    const lowerNames = new Set();
    for (const n of names) {
      const lower = n.toLowerCase();
      if (lowerNames.has(lower)) fail('APP_ZIP_CASE_COLLISION');
      lowerNames.add(lower);
      let parent = n.endsWith('/') ? n.slice(0, -1) : n;
      while (parent.includes('/')) {
        parent = parent.slice(0, parent.lastIndexOf('/'));
        if (names.has(parent)) fail('APP_ZIP_PATH_COLLISION');
      }
    }

    const files = entries.filter((x) => !x.dir);
    if (!files.length) fail('APP_ZIP_MANIFEST_MISSING');
    const byName = new Map(files.map((x) => [x.name, x]));

    const hasAilabJson = byName.has('ailab.json');
    const hasManifestJson = byName.has('manifest.json');
    if (hasAilabJson && hasManifestJson) {
      fail('APP_ZIP_MANIFEST_AMBIGUOUS');
    }

    const manifestEntry = byName.get('ailab.json') ?? byName.get('manifest.json');
    if (!manifestEntry) fail('APP_ZIP_MANIFEST_MISSING');
    if (manifestEntry.usize > 65536) fail('APP_ZIP_ENTRY_LIMIT');

    const rawManifest = await readEntryBuffer(path, manifestEntry, 65536);
    let parsedRaw;
    try {
      parsedRaw = JSON.parse(rawManifest.toString('utf8'));
    } catch {
      fail('APP_ZIP_MANIFEST_INVALID');
    }

    const isV2 = hasAilabJson || parsedRaw?.format === 2;
    let manifest;
    let formatVersion;
    let configMeta;
    let pwaMode = 'required';

    if (!isV2) {
      // Legacy App ZIP 1.0 strictly requires manifest.json as the first stored UTF-8 entry
      if (
        files[0].name !== 'manifest.json' ||
        files[0].local !== 0 ||
        files[0].method !== 0 ||
        files[0].flags !== 0x800
      ) {
        fail('APP_ZIP_MANIFEST_FIRST_REQUIRED');
      }
      ({ manifest, formatVersion, configMeta } = validateLegacyV1Manifest(parsedRaw));
    } else {
      const isStaticRaw = parsedRaw?.kind === 'static' || parsedRaw?.runtime === 'static';
      const detectedEntrypoint =
        !isStaticRaw && parsedRaw.entrypoint === undefined ? detectEntrypoint([...byName.keys()]) : undefined;
      ({ manifest, formatVersion, configMeta, pwaMode } = normalizePluginManifest(parsedRaw, {
        detectedEntrypoint,
      }));
    }

    // Compliance files: mandatory in v1, optional (but validated if present) in v2
    const sbomEntry = byName.get('sbom.spdx.json');
    const hasLicenses = [...byName.keys()].some((n) => n.startsWith('licenses/'));
    if (formatVersion === 1 && (!sbomEntry || !hasLicenses)) {
      fail('APP_ZIP_COMPLIANCE_FILES_REQUIRED');
    }
    if (sbomEntry) {
      let sbom;
      try {
        sbom = JSON.parse((await readEntryBuffer(path, sbomEntry, 32 * 1024 ** 2)).toString('utf8'));
      } catch {
        fail('APP_ZIP_SPDX_INVALID');
      }
      validateSpdxDocument(sbom);
    }

    let webManifestPath;
    let swPath;
    let iconRoot;

    if (manifest.kind === 'static') {
      if (st.size > APP_ZIP_MAX_STATIC_PACKAGE) fail('APP_ZIP_SIZE');
      if (!byName.has('payload/index.html')) fail('APP_ZIP_STATIC_INDEX_MISSING');
      if (byName.has('payload/ailab-health.json')) fail('APP_ZIP_RESERVED_HEALTH_FILE');
      webManifestPath = 'payload/manifest.webmanifest';
      swPath = 'payload/sw.js';
      iconRoot = 'payload/';
    } else {
      // Next.js standalone verification
      const layout = nativeLayout(manifest.entrypoint);
      const rootPrefix = layout.root ? layout.root + '/' : '';
      const requiredCore = [
        'payload/' + manifest.entrypoint,
        'payload/' + rootPrefix + '.next/BUILD_ID',
        'payload/' + rootPrefix + 'node_modules/next/package.json',
      ];
      for (const reqFile of requiredCore) {
        if (!byName.has(reqFile)) fail('APP_ZIP_NEXT_STANDALONE_INCOMPLETE');
      }
      if (![...byName.keys()].some((n) => n.startsWith('payload/' + rootPrefix + '.next/static/'))) {
        fail('APP_ZIP_NEXT_STATIC_MISSING');
      }
      webManifestPath = 'payload/' + rootPrefix + 'public/manifest.webmanifest';
      swPath = 'payload/' + rootPrefix + 'public/sw.js';
      iconRoot = 'payload/' + rootPrefix + 'public/';
    }

    // PWA verification: mandatory in v1, optional / auto-detected in v2
    const hasPwaFiles = byName.has(webManifestPath) && byName.has(swPath);
    const shouldValidatePwa =
      formatVersion === 1 || pwaMode === 'required' || (pwaMode === 'auto' && hasPwaFiles);

    if (shouldValidatePwa) {
      if (!byName.has(webManifestPath) || !byName.has(swPath)) {
        fail(manifest.kind === 'static' ? 'APP_ZIP_STATIC_PWA_INCOMPLETE' : 'APP_ZIP_NEXT_STANDALONE_INCOMPLETE');
      }
      const web = JSON.parse((await readEntryBuffer(path, byName.get(webManifestPath), 65536)).toString('utf8'));
      validateWebManifest(web, manifest.basePath, 'https://ailab.invalid');
      for (const icon of web.icons) {
        const u = new URL(icon.src, 'https://ailab.invalid' + manifest.basePath + '/manifest.webmanifest');
        const iconEntry = iconRoot + decodeURIComponent(u.pathname.slice((manifest.basePath + '/').length));
        if (!byName.has(iconEntry)) fail('APP_ZIP_PWA_ICON_MISSING');
      }
      if (!manifest.pwa) {
        manifest = {
          ...manifest,
          pwa: pwaProfile(
            {
              manifest: `${manifest.basePath}/manifest.webmanifest`,
              serviceWorker: `${manifest.basePath}/sw.js`,
            },
            manifest.basePath
          ),
        };
      }
    }

    const total = files.reduce((sum, x) => sum + x.usize, 0);
    if (total > (manifest.kind === 'static' ? APP_ZIP_MAX_STATIC_RAW : APP_ZIP_MAX_RAW)) {
      fail('APP_ZIP_RAW_LIMIT');
    }

    const manifestDigest = hash(rawManifest);
    const packageDigest = await hashFile(path);
    const index = {
      format: 3,
      manifest,
      files: files
        .filter((x) => !['ailab.json', 'manifest.json', 'README.md'].includes(x.name))
        .map((x) => ({ path: x.name, size: x.usize, sha256: '0'.repeat(64) })),
    };

    return {
      index,
      formatVersion,
      packageDigest,
      manifestDigest,
      configMeta,
      keyId: 'admin-upload',
      unsigned: true,
      entries,
      rawBytes: total,
    };
  } finally {
    await f.close();
  }
}

export async function extractAppZip(path, info, dest) {
  await mkdir(dest, { mode: 0o755 });
  try {
    for (const e of info.entries) {
      if (e.dir || e.name === 'README.md') continue;
      const target = join(dest, ...e.name.split('/'));
      await mkdir(dirname(target), { recursive: true, mode: 0o755 });

      let count = 0;
      let crc = 0xffffffff;
      const verify = new Transform({
        transform(chunk, _enc, cb) {
          count += chunk.length;
          if (count > e.usize) {
            cb(Error('APP_ZIP_SIZE_MISMATCH'));
            return;
          }
          crc = crcUpdate(crc, chunk);
          cb(null, chunk);
        },
      });

      if (e.csize === 0) {
        if (e.usize !== 0 || e.crc !== 0) fail('APP_ZIP_EMPTY_ENTRY_INVALID');
        await writeFile(target, Buffer.alloc(0), { flag: 'wx', mode: 0o644 });
        continue;
      }

      const source = createReadStream(path, {
        start: e.dataOffset,
        end: e.dataOffset + e.csize - 1,
        highWaterMark: 64 * 1024,
      });
      const stages =
        e.method === 8
          ? [source, createInflateRaw(), verify, createWriteStream(target, { flags: 'wx', mode: 0o644 })]
          : [source, verify, createWriteStream(target, { flags: 'wx', mode: 0o644 })];

      await pipeline(...stages);
      if (count !== e.usize || ((crc ^ 0xffffffff) >>> 0) !== e.crc) {
        fail('APP_ZIP_CRC_MISMATCH');
      }
    }
    return dest;
  } catch (e) {
    await rm(dest, { recursive: true, force: true });
    throw e;
  }
}

async function walk(root, relPath, files, seenDirs, stats, { ignoreJunk = false } = {}) {
  const absolute = join(root, ...relPath.split('/'));
  const st = await lstat(absolute);
  let real = absolute;
  if (st.isSymbolicLink()) {
    real = await realpath(absolute);
    if (real !== root && !real.startsWith(root + sep)) {
      fail('APP_ZIP_SYMLINK_ESCAPE');
    }
  }
  const target = await stat(real);
  if (target.isDirectory()) {
    if (seenDirs.has(real)) fail('APP_ZIP_SYMLINK_CYCLE');
    seenDirs.add(real);
    for (const child of (await readdir(real)).sort()) {
      if (ignoreJunk && (child === '.DS_Store' || child === 'Thumbs.db' || /^\.env(?:\.|$)/i.test(child) || child.toLowerCase() === '.git')) {
        continue;
      }
      await walk(root, relPath + '/' + child, files, seenDirs, stats, { ignoreJunk });
    }
    seenDirs.delete(real);
    return;
  }
  if (!target.isFile()) fail('APP_ZIP_SPECIAL_FILE');
  safeName(relPath);
  if (++stats.count > APP_ZIP_MAX_FILES) fail('APP_ZIP_FILE_COUNT');
  stats.raw += target.size;
  if (target.size > APP_ZIP_MAX_FILE || stats.raw > APP_ZIP_MAX_RAW) {
    fail('APP_ZIP_RAW_LIMIT');
  }
  files.push({ name: relPath, source: real, size: target.size });
}

function localHeader(name, method, crc, csize, usize) {
  const n = Buffer.from(name, 'utf8');
  const h = Buffer.alloc(30);
  h.writeUInt32LE(0x04034b50, 0);
  h.writeUInt16LE(20, 4);
  h.writeUInt16LE(0x800, 6);
  h.writeUInt16LE(method, 8);
  h.writeUInt16LE(0, 10);
  h.writeUInt16LE(0x21, 12);
  h.writeUInt32LE(crc, 14);
  h.writeUInt32LE(csize, 18);
  h.writeUInt32LE(usize, 22);
  h.writeUInt16LE(n.length, 26);
  h.writeUInt16LE(0, 28);
  return Buffer.concat([h, n]);
}

function centralHeader(name, method, crc, csize, usize, offset) {
  const n = Buffer.from(name, 'utf8');
  const h = Buffer.alloc(46);
  h.writeUInt32LE(0x02014b50, 0);
  h.writeUInt16LE(0x0314, 4);
  h.writeUInt16LE(20, 6);
  h.writeUInt16LE(0x800, 8);
  h.writeUInt16LE(method, 10);
  h.writeUInt16LE(0, 12);
  h.writeUInt16LE(0x21, 14);
  h.writeUInt32LE(crc, 16);
  h.writeUInt32LE(csize, 20);
  h.writeUInt32LE(usize, 24);
  h.writeUInt16LE(n.length, 28);
  h.writeUInt16LE(0, 30);
  h.writeUInt16LE(0, 32);
  h.writeUInt16LE(0, 34);
  h.writeUInt32LE((0o100644 << 16) >>> 0, 38);
  h.writeUInt32LE(offset, 42);
  return Buffer.concat([h, n]);
}

async function exists(p) {
  try {
    await lstat(p);
    return true;
  } catch (e) {
    if (e.code === 'ENOENT') return false;
    throw e;
  }
}

/**
 * Build either an App ZIP 1.0 (`manifest.json`, legacy V0.7.x) or
 * a Plugin ZIP 2.0 (`ailab.json`, V0.8.x Discuz!-style minimal plugin package).
 */
export async function buildAppZip({ stage, manifest, out, format, ignoreJunk = false }) {
  const isV1 = format === 1 || (format === undefined && manifest?.format === 1 && manifest?.platform === '0.7.x');
  const manifestFileName = isV1 ? 'manifest.json' : 'ailab.json';

  const root = await realpath(resolve(stage));
  const rootStat = await lstat(root);
  if (!rootStat.isDirectory() || rootStat.isSymbolicLink()) {
    fail('APP_ZIP_STAGE_INVALID');
  }
  const output = resolve(out);
  if (output === root || output.startsWith(root + sep)) {
    fail('APP_ZIP_OUTPUT_INVALID');
  }

  const files = [];
  const stats = { count: 0, raw: 0 };

  const payloadDir = join(root, 'payload');
  const payloadStat = await lstat(payloadDir).catch(() => null);
  if (!payloadStat || !payloadStat.isDirectory() || payloadStat.isSymbolicLink()) {
    fail('APP_ZIP_STAGE_INVALID');
  }
  for (const child of (await readdir(payloadDir)).sort()) {
    if (ignoreJunk && (child === '.DS_Store' || child === 'Thumbs.db' || /^\.env(?:\.|$)/i.test(child) || child.toLowerCase() === '.git')) {
      continue;
    }
    await walk(root, 'payload/' + child, files, new Set(), stats, { ignoreJunk });
  }

  const licensesDir = join(root, 'licenses');
  if (await exists(licensesDir)) {
    const licStat = await lstat(licensesDir);
    if (!licStat.isDirectory() || licStat.isSymbolicLink()) fail('APP_ZIP_STAGE_INVALID');
    for (const child of (await readdir(licensesDir)).sort()) {
      await walk(root, 'licenses/' + child, files, new Set(), stats, { ignoreJunk });
    }
  } else if (isV1) {
    fail('APP_ZIP_STAGE_INVALID');
  }

  let validatedManifest;
  if (isV1) {
    validatedManifest = validateLegacyV1Manifest(manifest).manifest;
  } else {
    const isStaticManifest = manifest?.kind === 'static' || manifest?.runtime === 'static';
    const detectedEntrypoint =
      !isStaticManifest && manifest?.entrypoint === undefined ? detectEntrypoint(files.map((x) => x.name)) : undefined;
    // Preserve raw user-friendly fields (e.g. config label/description) after validation
    normalizePluginManifest(manifest, { detectedEntrypoint });
    validatedManifest = manifest;
  }

  const sbomPath = join(root, 'sbom.spdx.json');
  let sbomStat = null;
  if (await exists(sbomPath)) {
    sbomStat = await lstat(sbomPath);
    if (!sbomStat.isFile() || sbomStat.isSymbolicLink() || (await realpath(sbomPath)) !== sbomPath || sbomStat.size > 32 * 1024 ** 2) {
      fail('APP_ZIP_SPDX_INVALID');
    }
    const sb = JSON.parse(await readFile(sbomPath, 'utf8'));
    validateSpdxDocument(sb);
  } else if (isV1) {
    fail('APP_ZIP_COMPLIANCE_FILES_REQUIRED');
  }

  if (isV1 && !files.some((x) => x.name.startsWith('licenses/'))) {
    fail('APP_ZIP_COMPLIANCE_FILES_REQUIRED');
  }

  const manifestBytes = Buffer.from(JSON.stringify(validatedManifest, null, 2) + '\n');
  if (stats.raw + (sbomStat?.size ?? 0) + manifestBytes.length > APP_ZIP_MAX_RAW) {
    fail('APP_ZIP_RAW_LIMIT');
  }

  const sources = [
    { name: manifestFileName, buffer: manifestBytes },
    ...files.map((x) => ({ name: x.name, source: x.source, size: x.size })),
    ...(sbomStat ? [{ name: 'sbom.spdx.json', source: sbomPath, size: sbomStat.size }] : []),
  ].sort((a, b) =>
    a.name === manifestFileName ? -1 : b.name === manifestFileName ? 1 : a.name.localeCompare(b.name)
  );

  if (sources.length > APP_ZIP_MAX_FILES) fail('APP_ZIP_FILE_COUNT');

  await mkdir(dirname(output), { recursive: true });
  const f = await open(output, 'wx', 0o600);
  let offset = 0;
  const central = [];

  try {
    for (const item of sources) {
      const data = item.buffer ?? (await readFile(item.source));
      if (data.length > APP_ZIP_MAX_FILE) fail('APP_ZIP_RAW_LIMIT');
      const method = item.name === manifestFileName ? 0 : 8;
      const compressed = method === 0 ? data : deflateRawSync(data, { level: 6 });
      const crc = crc32(data);
      const header = localHeader(item.name, method, crc, compressed.length, data.length);
      await f.writeFile(header);
      await f.writeFile(compressed);
      central.push(centralHeader(item.name, method, crc, compressed.length, data.length, offset));
      offset += header.length + compressed.length;
      if (offset > APP_ZIP_MAX_PACKAGE) fail('APP_ZIP_SIZE');
    }

    const cdOffset = offset;
    const cdSize = central.reduce((n, b) => n + b.length, 0);
    for (const h of central) {
      await f.writeFile(h);
      offset += h.length;
    }
    if (central.length > 0xffff || cdOffset > 0xffffffff || cdSize > 0xffffffff || offset + 22 > APP_ZIP_MAX_PACKAGE) {
      fail('APP_ZIP_ZIP64_REQUIRED');
    }

    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(0, 4);
    end.writeUInt16LE(0, 6);
    end.writeUInt16LE(central.length, 8);
    end.writeUInt16LE(central.length, 10);
    end.writeUInt32LE(cdSize, 12);
    end.writeUInt32LE(cdOffset, 16);
    end.writeUInt16LE(0, 20);
    await f.writeFile(end);
    await f.sync();
  } catch (e) {
    await rm(output, { force: true });
    throw e;
  } finally {
    await f.close();
  }

  const info = await inspectAppZip(output);
  return {
    appId: info.index.manifest.id,
    slug: info.index.manifest.slug,
    version: info.index.manifest.version,
    formatVersion: info.formatVersion,
    size: (await stat(output)).size,
    sha256: await hashFile(output),
    manifestDigest: info.manifestDigest,
    output,
  };
}
