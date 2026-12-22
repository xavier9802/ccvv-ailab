// Root-controlled per-app AI Gateway credential manager for `capabilities.ai: true`.
// Credentials are stored in mode-0440 root-owned files mounted read-only at /run/ailab-ai/client.json.
// Real upstream LLM API keys NEVER enter plugin containers; plugins only receive an app-scoped gateway token.
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { mkdir, writeFile, chown, chmod, rename, unlink, stat } from 'node:fs/promises';
import { join } from 'node:path';

const fail = (c) => {
  throw Error(c);
};

export const AI_TARGET = '/run/ailab-ai/client.json';

function sha256(value) {
  return createHash('sha256').update(value).digest('hex');
}

export function aiCredentialPath(s, root = '/installer') {
  if (
    typeof s?.appId !== 'string' ||
    s.appId.length > 100 ||
    !/^[a-z][a-z0-9-]*(\.[a-z][a-z0-9-]*){2,}$/.test(s.appId)
  ) {
    fail('APP_AI_ID_INVALID');
  }
  return join(root, 'app-ai', sha256(s.appId) + '.json');
}

export async function writeAiCredentialsAtomically(appId, payload, { root = '/installer', chownFn = chown } = {}) {
  const dir = join(root, 'app-ai');
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const target = aiCredentialPath({ appId }, root);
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

export async function removeAiFile(appId, root = '/installer') {
  const target = aiCredentialPath({ appId }, root);
  await unlink(target).catch((e) => {
    if (e.code !== 'ENOENT') throw e;
  });
}

export function clearAppAi(state, appId) {
  if (!state?.aiGateway?.clients) return;
  state.aiGateway.clients = state.aiGateway.clients.filter((c) => c.appId !== appId);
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
 * Provision or reuse the app-scoped AI Gateway token in `state.aiGateway.clients`
 * and materialize `/installer/app-ai/<hash>.json` for a plugin declaring `capabilities.ai: true`.
 */
export async function provisionAppAi(
  state,
  spec,
  {
    internalGateway = 'http://core:3000/api/ai/v1',
    root = '/installer',
    chownFn = chown,
    forceRotate = false,
    randomToken = () => 'ailab_ai_' + randomBytes(28).toString('base64url'),
  } = {}
) {
  const gw = (state.aiGateway ??= {
    enabled: false,
    providers: [],
    aliases: {},
    clients: [],
    usage: [],
    globalDailyRequestLimit: 2000,
    globalDailyTokenLimit: 2000000,
  });
  gw.clients ??= [];

  const existing = gw.clients.find((c) => c.appId === spec.appId);
  const now = new Date().toISOString();

  // Zero-memory static plugins call /api/ai/browser/v1/* via same-origin logged-in session;
  // they have no container mount file and never receive a static bearer token.
  if (spec.kind === 'static') {
    if (existing) {
      existing.mode = 'browser';
      existing.tokenHash = null;
      existing.rotatedAt = now;
      return { appId: spec.appId, reused: true, path: null, mode: 'browser' };
    }
    if (gw.clients.length >= 64) fail('AI_CLIENT_LIMIT');
    gw.clients.push({
      appId: spec.appId,
      mode: 'browser',
      tokenHash: null,
      enabled: true,
      dailyRequestLimit: null,
      dailyTokenLimit: null,
      createdAt: now,
      rotatedAt: now,
    });
    return { appId: spec.appId, reused: false, path: null, mode: 'browser' };
  }

  const target = aiCredentialPath(spec, root);

  if (!forceRotate && existing && existing.tokenHash && (await fileExists(target))) {
    return { appId: spec.appId, reused: true, path: target };
  }

  const apiKey = randomToken();
  const tokenHash = sha256(apiKey);

  if (existing) {
    existing.mode = 'container';
    existing.tokenHash = tokenHash;
    existing.rotatedAt = now;
  } else {
    if (gw.clients.length >= 64) fail('AI_CLIENT_LIMIT');
    gw.clients.push({
      appId: spec.appId,
      mode: 'container',
      tokenHash,
      enabled: true,
      dailyRequestLimit: null,
      dailyTokenLimit: null,
      createdAt: now,
      rotatedAt: now,
    });
  }

  await writeAiCredentialsAtomically(
    spec.appId,
    {
      appId: spec.appId,
      baseUrl: internalGateway,
      apiKey,
      defaultModel: 'default',
    },
    { root, chownFn }
  );

  return { appId: spec.appId, reused: false, path: target };
}
