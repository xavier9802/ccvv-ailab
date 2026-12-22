import { configurationSchema } from '../../../packages/contracts/app-config.mjs';
import { configEnvelopeAAD, validateConfigEnvelope } from '../../../packages/contracts/config-envelope.mjs';

const bytes = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

const b64 = (b) => {
  let text = '';
  for (let i = 0; i < b.length; i += 8192) {
    text += String.fromCharCode(...b.subarray(i, i + 8192));
  }
  return btoa(text);
};

const hex = (b) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');

async function inflateRawBytes(data, maxLength = 65536) {
  if (typeof DecompressionStream !== 'undefined') {
    const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
    const reader = stream.getReader();
    const chunks = [];
    let total = 0;
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxLength) throw Error('ZIP Manifest 过大');
      chunks.push(value);
    }
    const out = new Uint8Array(total);
    let offset = 0;
    for (const c of chunks) {
      out.set(c, offset);
      offset += c.byteLength;
    }
    return out;
  }
  throw Error('当前浏览器不支持解压压缩 Manifest');
}

async function readZipEntryFromFile(file, targetNames) {
  const tailSize = Math.min(file.size, 65557);
  const tailBuf = new Uint8Array(await file.slice(file.size - tailSize, file.size).arrayBuffer());
  const tailView = new DataView(tailBuf.buffer, tailBuf.byteOffset, tailBuf.byteLength);

  let eocdPos = -1;
  for (let i = tailBuf.length - 22; i >= 0; i--) {
    if (tailView.getUint32(i, true) === 0x06054b50 && i + 22 + tailView.getUint16(i + 20, true) === tailBuf.length) {
      eocdPos = i;
      break;
    }
  }
  if (eocdPos < 0) throw Error('ZIP 目录结束标记无效');

  const count = tailView.getUint16(eocdPos + 10, true);
  const cdSize = tailView.getUint32(eocdPos + 12, true);
  const cdOffset = tailView.getUint32(eocdPos + 16, true);
  if (!count || count > 12000 || cdSize > 16 * 1024 ** 2 || cdOffset + cdSize > file.size) {
    throw Error('ZIP 中央目录无效');
  }

  const cdBuf = new Uint8Array(await file.slice(cdOffset, cdOffset + cdSize).arrayBuffer());
  const cdView = new DataView(cdBuf.buffer, cdBuf.byteOffset, cdBuf.byteLength);
  const decoder = new TextDecoder('utf-8', { fatal: true });

  let pos = 0;
  const found = new Map();
  let hasPwaManifest = false;
  let hasPwaSw = false;

  for (let i = 0; i < count; i++) {
    if (pos + 46 > cdBuf.length || cdView.getUint32(pos, true) !== 0x02014b50) {
      throw Error('ZIP 中央目录损坏');
    }
    const method = cdView.getUint16(pos + 10, true);
    const csize = cdView.getUint32(pos + 20, true);
    const usize = cdView.getUint32(pos + 24, true);
    const nl = cdView.getUint16(pos + 28, true);
    const el = cdView.getUint16(pos + 30, true);
    const cl = cdView.getUint16(pos + 32, true);
    const localOffset = cdView.getUint32(pos + 42, true);

    const name = decoder.decode(cdBuf.subarray(pos + 46, pos + 46 + nl));
    pos += 46 + nl + el + cl;

    if (name.endsWith('/public/manifest.webmanifest') || name === 'payload/manifest.webmanifest') hasPwaManifest = true;
    if (name.endsWith('/public/sw.js') || name === 'payload/sw.js') hasPwaSw = true;

    if (targetNames.includes(name)) {
      found.set(name, { name, method, csize, usize, localOffset });
    }
  }

  if (found.has('ailab.json') && found.has('manifest.json')) {
    throw Error('ZIP 同时包含 ailab.json 和 manifest.json');
  }

  const entry = found.get('ailab.json') ?? found.get('manifest.json');
  if (!entry) throw Error('ZIP 缺少 ailab.json 或 manifest.json');
  if (entry.usize > 65536 || (entry.method !== 0 && entry.method !== 8)) {
    throw Error('ZIP Manifest 大小或压缩方式无效');
  }

  const lhBuf = new Uint8Array(await file.slice(entry.localOffset, entry.localOffset + 30).arrayBuffer());
  const lhView = new DataView(lhBuf.buffer, lhBuf.byteOffset, lhBuf.byteLength);
  if (lhBuf.length < 30 || lhView.getUint32(0, true) !== 0x04034b50) {
    throw Error('ZIP 本地文件头无效');
  }
  const lnl = lhView.getUint16(26, true);
  const lel = lhView.getUint16(28, true);
  const dataStart = entry.localOffset + 30 + lnl + lel;
  if (dataStart + entry.csize > file.size) throw Error('ZIP Manifest 数据越界');

  const compressed = new Uint8Array(await file.slice(dataStart, dataStart + entry.csize).arrayBuffer());
  const raw = entry.method === 0 ? compressed : await inflateRawBytes(compressed, 65536);
  if (raw.byteLength !== entry.usize) throw Error('ZIP Manifest 长度不匹配');

  return { entryName: entry.name, raw, hasPwaFiles: hasPwaManifest && hasPwaSw };
}

function parsePreviewConfig(rawList) {
  if (rawList === undefined) return { declarations: [], configMeta: {} };
  if (!Array.isArray(rawList) || !rawList.length) throw Error('配置声明无效');
  const stripped = [];
  const configMeta = {};
  for (const item of rawList) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) throw Error('配置声明无效');
    stripped.push({
      name: item.name,
      required: item.required === undefined ? false : item.required,
      secret: item.secret === undefined ? false : item.secret,
    });
    if (typeof item.label === 'string' && item.label.trim()) {
      configMeta[item.name] = { ...(configMeta[item.name] ?? {}), label: item.label.trim() };
    }
    if (typeof item.description === 'string' && item.description.trim()) {
      configMeta[item.name] = { ...(configMeta[item.name] ?? {}), description: item.description.trim() };
    }
  }
  return { declarations: configurationSchema(stripped), configMeta };
}

/**
 * Inspect an uploaded `.zip` or `.npkg` in the browser to display friendly plugin info,
 * capability badges (database/storage/PWA), and configuration declarations before upload.
 */
export async function inspectUploadPreview(file, cryptoApi = globalThis.crypto) {
  const prefix = new Uint8Array(await file.slice(0, 30).arrayBuffer());
  if (prefix.length < 10) throw Error('安装包头无效');
  const view = new DataView(prefix.buffer, prefix.byteOffset, prefix.byteLength);

  if (view.getUint32(0, true) === 0x04034b50) {
    const { entryName, raw, hasPwaFiles } = await readZipEntryFromFile(file, ['ailab.json', 'manifest.json']);
    const manifest = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(raw));
    const isV2 = entryName === 'ailab.json' || manifest.format === 2;

    if (!isV2) {
      if (manifest.format !== 1 || manifest.platform !== '0.7.x' || manifest.kind !== 'native') {
        throw Error('ZIP 应用 Manifest 版本不支持');
      }
      const digest = hex(new Uint8Array(await cryptoApi.subtle.digest('SHA-256', raw)));
      const declarations = manifest.configuration ? configurationSchema(manifest.configuration) : [];
      return {
        format: 'app-zip-v1',
        unsigned: true,
        digest,
        declarations,
        configMeta: {},
        app: {
          id: manifest.id,
          slug: manifest.slug,
          name: manifest.name,
          version: manifest.version,
          description: manifest.description || '',
          basePath: manifest.basePath,
          memoryMiB: manifest.memoryMiB,
          cpu: manifest.cpu,
        },
        capabilities: {
          database: false,
          dbMigrations: 0,
          storage: null,
          pwa: true,
        },
      };
    }

    if (!manifest.slug || !manifest.name || !manifest.version) {
      throw Error('ailab.json 缺少必填字段（slug/name/version）');
    }
    const digest = hex(new Uint8Array(await cryptoApi.subtle.digest('SHA-256', raw)));
    const { declarations, configMeta } = parsePreviewConfig(manifest.config ?? manifest.configuration);
    const caps = manifest.capabilities ?? {};
    const rawDb = caps.database ?? manifest.database;
    const rawDbSchema = caps.dbSchema ?? manifest.dbSchema;
    const rawStorage = caps.storage ?? manifest.storage;
    const hasDatabase = rawDb === true || rawDb === 'postgresql';
    const storage =
      rawStorage === true
        ? { quotaMiB: 256, cache: true }
        : rawStorage && typeof rawStorage === 'object'
          ? { quotaMiB: rawStorage.quotaMiB ?? 256, cache: rawStorage.cache ?? true }
          : null;

    const isStatic = manifest.kind === 'static' || manifest.runtime === 'static';
    return {
      format: 'plugin-zip-v2',
      unsigned: true,
      digest,
      declarations,
      configMeta,
      app: {
        id: manifest.id ?? `app.ailab.${manifest.slug}`,
        slug: manifest.slug,
        name: manifest.name,
        version: manifest.version,
        description: manifest.description || '',
        kind: isStatic ? 'static' : 'native',
        basePath: manifest.basePath ?? `/apps/${manifest.slug}`,
        memoryMiB: isStatic ? 0 : (manifest.memoryMiB ?? 256),
        cpu: isStatic ? 0 : (manifest.cpu ?? 0.25),
      },
      capabilities: {
        database: isStatic ? false : hasDatabase,
        dbMigrations: isStatic ? 0 : (Array.isArray(rawDbSchema?.migrations) ? rawDbSchema.migrations.length : 0),
        storage: isStatic ? null : storage,
        auth: Boolean(caps.auth ?? manifest.auth),
        ai: Boolean(caps.ai ?? manifest.ai),
        appData: Boolean(caps.appData ?? manifest.appData),
        appFiles: Boolean(caps.appFiles ?? manifest.appFiles),
        spa: Boolean(isStatic && manifest.spa === true),
        pwa: manifest.pwa === false ? false : Boolean(manifest.pwa) || hasPwaFiles,
      },
    };
  }

  const magic = new TextDecoder().decode(prefix.subarray(0, 6));
  if (magic === 'NPKG2\n') {
    return {
      format: 'npkg2',
      unsigned: false,
      digest: null,
      declarations: [],
      configMeta: {},
      app: null,
      capabilities: { database: false, dbMigrations: 0, storage: null, auth: false, pwa: false },
    };
  }
  if (magic !== 'NPKG3\n') throw Error('不支持的安装包格式');

  const length = view.getUint32(6, false);
  if (length < 1 || length > 4 * 1024 ** 2 || length + 10 >= file.size) {
    throw Error('安装包头无效');
  }
  const header = JSON.parse(new TextDecoder().decode(await file.slice(10, 10 + length).arrayBuffer()));
  const raw = bytes(header.index);
  const index = JSON.parse(new TextDecoder().decode(raw));
  if (index.format !== 3) throw Error('安装包格式不一致');

  const m = index.manifest;
  const declarations = m?.configuration ? configurationSchema(m.configuration) : [];
  const digest = hex(new Uint8Array(await cryptoApi.subtle.digest('SHA-256', raw)));

  return {
    format: 'npkg3',
    unsigned: false,
    digest,
    declarations,
    configMeta: {},
    app: m
      ? {
          id: m.id,
          slug: m.slug,
          name: m.name,
          version: m.version,
          description: m.description || '',
          basePath: m.basePath,
          memoryMiB: m.memoryMiB ?? 0,
          cpu: m.cpu ?? 0,
        }
      : null,
    capabilities: {
      database: m?.database === 'postgresql',
      dbMigrations: Array.isArray(m?.dbSchema?.migrations) ? m.dbSchema.migrations.length : 0,
      storage: m?.storage ? { quotaMiB: m.storage.quotaMiB, cache: m.storage.cache } : null,
      auth: false,
      pwa: Boolean(m?.pwa),
    },
  };
}

/**
 * Backward-compatible helper returning `{ digest, declarations }` when the package declares
 * configuration variables, or `null` otherwise.
 */
export async function packageConfigurationPreview(file, cryptoApi = globalThis.crypto) {
  const info = await inspectUploadPreview(file, cryptoApi);
  if (!info.declarations.length) return null;
  return { digest: info.digest, declarations: info.declarations };
}

export async function encryptApplicationConfiguration(values, jobId, digest, key, cryptoApi = globalThis.crypto) {
  if (!key || typeof key.spki !== 'string' || !cryptoApi?.subtle) {
    throw Error('安全配置通道未启用');
  }
  const spki = bytes(key.spki);
  if (hex(new Uint8Array(await cryptoApi.subtle.digest('SHA-256', spki))) !== key.id) {
    throw Error('配置公钥标识不匹配');
  }
  const rsa = await cryptoApi.subtle.importKey('spki', spki, { name: 'RSA-OAEP', hash: 'SHA-256' }, false, ['encrypt']);
  const aes = await cryptoApi.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt']);
  const iv = cryptoApi.getRandomValues(new Uint8Array(12));
  const plaintext = new TextEncoder().encode(JSON.stringify(values));
  if (plaintext.length > 512 * 1024) throw Error('配置数据过大');

  const ciphertext = new Uint8Array(
    await cryptoApi.subtle.encrypt(
      { name: 'AES-GCM', iv, additionalData: configEnvelopeAAD(jobId, digest, key.id) },
      aes,
      plaintext
    )
  );
  const raw = new Uint8Array(await cryptoApi.subtle.exportKey('raw', aes));
  try {
    const wrapped = new Uint8Array(await cryptoApi.subtle.encrypt({ name: 'RSA-OAEP' }, rsa, raw));
    return validateConfigEnvelope({
      digest,
      keyId: key.id,
      iv: b64(iv),
      wrappedKey: b64(wrapped),
      ciphertext: b64(ciphertext),
    });
  } finally {
    plaintext.fill(0);
    raw.fill(0);
  }
}
