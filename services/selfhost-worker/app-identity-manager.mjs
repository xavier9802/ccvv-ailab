// Root-controlled per-app OAuth2/PKCE client credential manager for `capabilities.auth: true`.
// Credentials are stored in mode-0440 root-owned files mounted read-only at /run/ailab-auth/client.json,
// never exposed via Docker env vars or plaintext PostgreSQL fields.
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { mkdir, writeFile, chown, chmod, rename, unlink, stat } from 'node:fs/promises';
import { join } from 'node:path';

const fail = (c) => {
  throw Error(c);
};

export const IDENTITY_TARGET = '/run/ailab-auth/client.json';

function sha256(value) {
  return createHash('sha256').update(value).digest('hex');
}

export function identityPath(s, root = '/installer') {
  if (
    typeof s?.appId !== 'string' ||
    s.appId.length > 100 ||
    !/^[a-z][a-z0-9-]*(\.[a-z][a-z0-9-]*){2,}$/.test(s.appId)
  ) {
    fail('APP_IDENTITY_INVALID');
  }
  return join(root, 'app-identity', sha256(s.appId) + '.json');
}

export async function writeIdentityAtomically(
  appId,
  payload,
  { root = '/installer', chownFn = chown } = {}
) {
  const dir = join(root, 'app-identity');
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const target = identityPath({ appId }, root);
  const tmp = `${target}.tmp-${randomUUID()}`;
  const body = JSON.stringify(payload, null, 2) + '\n';
  try {
    await writeFile(tmp, body, { flag: 'wx', mode: 0o400 });
    if (chownFn && typeof process.getuid === 'function' && process.getuid() === 0) {
      await chownFn(tmp, 0, 1000);
    }
    await chmod(tmp, 0o440);
    await rename(tmp, target);
    return target;
  } catch (e) {
    await unlink(tmp).catch(() => {});
    throw e;
  }
}

export async function removeIdentityFile(appId, root = '/installer') {
  const target = identityPath({ appId }, root);
  await unlink(target).catch((e) => {
    if (e.code !== 'ENOENT') throw e;
  });
}

async function fileExists(path) {
  try {
    return (await stat(path)).isFile();
  } catch (e) {
    if (e.code === 'ENOENT') return false;
    throw e;
  }
}

/**
 * Provision or reuse the confidential OAuth2 client record in `state.identity` and
 * materialize `/installer/app-identity/<hash>.json` for a plugin declaring `capabilities.auth: true`.
 */
export async function provisionAppIdentity(
  state,
  spec,
  {
    appCreatedAt,
    origin,
    internalIssuer = 'http://core:3000',
    root = '/installer',
    chownFn = chown,
    randomSecret = () => randomBytes(32).toString('base64url'),
    randomId = () => randomUUID(),
  } = {}
) {
  if (!origin || typeof origin !== 'string') fail('IDENTITY_ORIGIN_REQUIRED');
  const u = new URL(origin);
  if (u.origin !== origin || (u.protocol !== 'https:' && !(u.protocol === 'http:' && u.hostname === 'localhost'))) {
    fail('IDENTITY_ORIGIN_REQUIRED');
  }

  const callback = `${origin}${spec.basePath}/api/ailab/callback`;
  const db = (state.identity ??= { clients: [], grants: [], codes: [], tokens: [] });
  const existing = db.clients.find((c) => c.appId === spec.appId);
  const target = identityPath(spec, root);

  // Reuse existing client credentials across upgrades when the secret file is intact
  // and callback matches so active sessions survive upgrades seamlessly.
  if (existing && existing.callback === callback && (await fileExists(target))) {
    if (appCreatedAt) existing.appCreatedAt = appCreatedAt;
    if (!db.grants.some((g) => g.clientId === existing.id)) {
      db.grants.push({ clientId: existing.id, userId: 'root', role: 'manager' });
    }
    return { clientId: existing.id, callback, reused: true, path: target };
  }

  const clientSecret = randomSecret();
  const secretHash = sha256(clientSecret);
  let clientId;

  if (existing) {
    clientId = existing.id;
    existing.appCreatedAt = appCreatedAt || existing.appCreatedAt;
    existing.callback = callback;
    existing.trustedPath = true;
    existing.secretHash = secretHash;
    db.codes = (db.codes ?? []).filter((x) => x.clientId !== clientId);
    db.tokens = (db.tokens ?? []).filter((x) => x.clientId !== clientId);
  } else {
    if (db.clients.length >= 30) fail('IDENTITY_CLIENT_LIMIT_OR_EXISTS');
    clientId = randomId();
    db.clients.push({
      id: clientId,
      appId: spec.appId,
      appCreatedAt: appCreatedAt || new Date().toISOString(),
      callback,
      trustedPath: true,
      secretHash,
    });
  }

  if (!db.grants.some((g) => g.clientId === clientId)) {
    db.grants.push({ clientId, userId: 'root', role: 'manager' });
  }

  await writeIdentityAtomically(
    spec.appId,
    {
      clientId,
      clientSecret,
      issuer: origin,
      internalIssuer,
      redirectUri: callback,
      authorizeUrl: `${origin}/api/identity/authorize`,
      tokenUrl: `${internalIssuer}/api/identity/token`,
      profileUrl: `${internalIssuer}/api/identity/profile`,
      revokeUrl: `${internalIssuer}/api/identity/revoke`,
    },
    { root, chownFn }
  );

  return { clientId, callback, reused: false, path: target };
}
