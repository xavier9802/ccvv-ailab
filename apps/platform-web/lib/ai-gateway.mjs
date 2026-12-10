// CCVV AILAB Unified AI Gateway (OpenAI-compatible proxy + encrypted provider store + alias routing + fallback + budgets).
// Real upstream LLM API keys are AES-256-GCM encrypted at rest and never exposed to plugins or browsers.
import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { actor, fail } from './catalog.mjs';

const ALIAS_KEYS = ['default', 'fast', 'strong', 'embedding'];
const MAX_PROVIDERS = 16;
const MAX_USAGE_DAYS = 14;
const MAX_BODY_BYTES = 2 * 1024 * 1024;

const json = (v, status = 200) =>
  Response.json(v, {
    status,
    headers: {
      'Cache-Control': 'no-store',
      'Referrer-Policy': 'no-referrer',
      'X-Content-Type-Options': 'nosniff',
    },
  });

const sha256 = (v) => createHash('sha256').update(String(v)).digest('hex');

const sessionToken = (req) =>
  req.headers
    .get('cookie')
    ?.split(';')
    .map((x) => x.trim())
    .find((x) => x.startsWith('np_session='))
    ?.slice(11) || '';

function audit(u, action, target) {
  return { id: randomUUID(), action, actor: u.name, target, createdAt: new Date().toISOString() };
}

function keyFromSecret(secret, domain = 'ailab-ai-gateway-v1') {
  if (typeof secret !== 'string' || secret.length < 32) fail('AUTH_NOT_CONFIGURED', 503);
  return createHash('sha256').update(`${domain}:${secret}`).digest();
}

export function encryptGatewaySecret(plaintext, secret, domain = 'ailab-ai-gateway-v1') {
  const key = keyFromSecret(secret, domain);
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([cipher.update(String(plaintext), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString('base64url')}:${tag.toString('base64url')}:${enc.toString('base64url')}`;
}

export function decryptGatewaySecret(blob, secret, domain = 'ailab-ai-gateway-v1') {
  if (typeof blob !== 'string' || !blob.startsWith('v1:')) fail('SECRET_CORRUPT', 500);
  const parts = blob.split(':');
  if (parts.length !== 4) fail('SECRET_CORRUPT', 500);
  const key = keyFromSecret(secret, domain);
  const iv = Buffer.from(parts[1], 'base64url');
  const tag = Buffer.from(parts[2], 'base64url');
  const enc = Buffer.from(parts[3], 'base64url');
  const decipher = createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(enc), decipher.final()]).toString('utf8');
}

function maskKey(k) {
  const s = String(k || '').trim();
  if (!s) return '';
  if (s.length <= 8) return '****';
  return `${s.slice(0, 4)}••••${s.slice(-4)}`;
}

function validateProviderUrl(raw) {
  let u;
  try {
    u = new URL(String(raw || '').trim());
  } catch {
    fail('AI_PROVIDER_URL_INVALID');
  }
  const isLocalHttp =
    u.protocol === 'http:' &&
    ['localhost', '127.0.0.1', 'host.docker.internal', 'ollama'].includes(u.hostname);
  if ((u.protocol !== 'https:' && !isLocalHttp) || u.username || u.password || u.search || u.hash) {
    fail('AI_PROVIDER_URL_INVALID');
  }
  return u.href.replace(/\/+$/, '');
}

function ensureState(s) {
  const gw = (s.aiGateway ??= {
    enabled: false,
    providers: [],
    aliases: {},
    clients: [],
    usage: [],
    globalDailyRequestLimit: 2000,
    globalDailyTokenLimit: 2000000,
  });
  gw.providers ??= [];
  gw.aliases ??= {};
  gw.clients ??= [];
  gw.usage ??= [];
  return gw;
}

function todayKey() {
  return new Date().toISOString().slice(0, 10);
}

function pruneUsage(gw) {
  const cutoff = new Date(Date.now() - MAX_USAGE_DAYS * 86400000).toISOString().slice(0, 10);
  gw.usage = (gw.usage ?? []).filter((u) => typeof u?.date === 'string' && u.date >= cutoff);
}

function adminOrigin(env, req) {
  const expected = env.NP_PUBLIC_ORIGIN || new URL(req.url, 'http://localhost').origin;
  if (req.headers.get('origin') !== expected) fail('ORIGIN_REJECTED', 403);
}

function requireAdmin(state, req, env) {
  const u = actor(state, sessionToken(req), env);
  if (u?.role !== 'admin') fail('FORBIDDEN', 403);
  return u;
}

async function readJsonBody(req, limit = MAX_BODY_BYTES) {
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

export function sanitizeAdminView(state) {
  const gw = ensureState(structuredClone(state));
  const today = todayKey();
  const todayRows = (gw.usage ?? []).filter((u) => u.date === today);
  const byApp = {};
  let todayRequests = 0;
  let todayTokens = 0;
  let todayErrors = 0;
  for (const row of todayRows) {
    todayRequests += row.requests || 0;
    todayTokens += (row.promptTokens || 0) + (row.completionTokens || 0);
    todayErrors += row.errors || 0;
    const acc = (byApp[row.appId] ??= { requests: 0, promptTokens: 0, completionTokens: 0, errors: 0 });
    acc.requests += row.requests || 0;
    acc.promptTokens += row.promptTokens || 0;
    acc.completionTokens += row.completionTokens || 0;
    acc.errors += row.errors || 0;
  }

  return {
    enabled: gw.enabled === true,
    globalDailyRequestLimit: gw.globalDailyRequestLimit ?? 2000,
    globalDailyTokenLimit: gw.globalDailyTokenLimit ?? 2000000,
    aliases: gw.aliases ?? {},
    providers: gw.providers.map(({ apiKeyEnc, ...p }) => ({
      ...p,
      hasApiKey: Boolean(apiKeyEnc),
    })),
    clients: gw.clients.map(({ tokenHash, ...c }) => {
      const app = state.apps.find((a) => a.id === c.appId);
      return {
        ...c,
        appName: app?.name || c.appId,
        appStatus: app?.managed?.status || 'UNKNOWN',
        todayUsage: byApp[c.appId] ?? { requests: 0, promptTokens: 0, completionTokens: 0, errors: 0 },
      };
    }),
    todaySummary: { date: today, requests: todayRequests, tokens: todayTokens, errors: todayErrors },
    rotatePendingAppId: state.aiRotateRequest?.appId || null,
  };
}

export function resolveModelCandidates(gw, requestedModel) {
  const activeProviders = (gw.providers ?? [])
    .filter((p) => p.enabled !== false && p.apiKeyEnc)
    .sort((a, b) => (a.priority ?? 100) - (b.priority ?? 100));
  if (!activeProviders.length) return [];

  const byId = new Map(activeProviders.map((p) => [p.id, p]));
  const candidates = [];
  const seen = new Set();
  const push = (provider, model) => {
    if (!provider || !model) return;
    const key = `${provider.id}:${model}`;
    if (seen.has(key)) return;
    seen.add(key);
    candidates.push({ provider, model });
  };

  const alias = gw.aliases?.[requestedModel];
  if (alias?.providerId && alias?.model) {
    push(byId.get(alias.providerId), alias.model);
    if (alias.fallbackProviderId && alias.fallbackModel) {
      push(byId.get(alias.fallbackProviderId), alias.fallbackModel);
    }
  }

  // Direct model name match across enabled providers
  for (const p of activeProviders) {
    if (Array.isArray(p.models) && p.models.includes(requestedModel)) {
      push(p, requestedModel);
    }
  }

  // Fallback to default alias if caller passed "default" or empty
  if (!candidates.length && (!requestedModel || requestedModel === 'default')) {
    const def = gw.aliases?.default;
    if (def?.providerId && def?.model) push(byId.get(def.providerId), def.model);
    const first = activeProviders[0];
    if (first?.models?.[0]) push(first, first.models[0]);
  }

  return candidates;
}

function checkBudgets(gw, client) {
  const today = todayKey();
  let globalReq = 0;
  let globalTok = 0;
  let appReq = 0;
  let appTok = 0;
  for (const row of gw.usage ?? []) {
    if (row.date !== today) continue;
    const r = row.requests || 0;
    const t = (row.promptTokens || 0) + (row.completionTokens || 0);
    globalReq += r;
    globalTok += t;
    if (row.appId === client.appId) {
      appReq += r;
      appTok += t;
    }
  }
  if (gw.globalDailyRequestLimit > 0 && globalReq >= gw.globalDailyRequestLimit) fail('AI_DAILY_BUDGET_EXCEEDED', 429);
  if (gw.globalDailyTokenLimit > 0 && globalTok >= gw.globalDailyTokenLimit) fail('AI_DAILY_BUDGET_EXCEEDED', 429);
  if (client.dailyRequestLimit > 0 && appReq >= client.dailyRequestLimit) fail('AI_APP_BUDGET_EXCEEDED', 429);
  if (client.dailyTokenLimit > 0 && appTok >= client.dailyTokenLimit) fail('AI_APP_BUDGET_EXCEEDED', 429);
}

function recordUsage(state, appId, model, { promptTokens = 0, completionTokens = 0, error = false } = {}) {
  const gw = ensureState(state);
  pruneUsage(gw);
  const date = todayKey();
  let row = gw.usage.find((u) => u.date === date && u.appId === appId && u.model === model);
  if (!row) {
    row = { date, appId, model, requests: 0, promptTokens: 0, completionTokens: 0, errors: 0 };
    gw.usage.push(row);
  }
  row.requests += 1;
  row.promptTokens += Math.max(0, Number(promptTokens) || 0);
  row.completionTokens += Math.max(0, Number(completionTokens) || 0);
  if (error) row.errors += 1;
}

function authenticateAppClient(state, req) {
  if (req.headers.has('origin') || req.headers.has('cookie')) fail('AI_SERVER_ONLY', 403);
  const auth = req.headers.get('authorization') || '';
  if (!auth.startsWith('Bearer ')) fail('AI_AUTH_REQUIRED', 401);
  const token = auth.slice(7).trim();
  if (!token || token.length < 16 || token.length > 256) fail('AI_AUTH_INVALID', 401);
  const h = sha256(token);
  const gw = ensureState(state);
  const client = gw.clients.find((c) => {
    if (typeof c.tokenHash !== 'string' || c.tokenHash.length !== h.length) return false;
    return timingSafeEqual(Buffer.from(c.tokenHash), Buffer.from(h));
  });
  if (!client) fail('AI_AUTH_INVALID', 401);
  const app = state.apps.find((a) => a.id === client.appId && !a.archived && (!a.managed || a.managed.status === 'RUNNING'));
  if (!app) fail('AI_APP_INACTIVE', 403);
  if (gw.enabled !== true) fail('AI_GATEWAY_DISABLED', 503);
  if (client.enabled === false) fail('AI_APP_DISABLED', 403);
  return { gw, client, app };
}

export async function aiGatewayHandler(req, store, segments, env = process.env, { fetchImpl = fetch } = {}) {
  try {
    if (!env.NP_SESSION_SECRET || env.NP_SESSION_SECRET.length < 32 || !env.NP_ADMIN_PASSWORD_HASH) {
      fail('AUTH_NOT_CONFIGURED', 503);
    }

    const route = Array.isArray(segments) ? segments.join('/') : String(segments || '');

    // 1. Admin Management API (/api/ai/admin)
    if (route === 'admin') {
      if (req.method === 'GET') {
        const state = await store.read();
        requireAdmin(state, req, env);
        return json(sanitizeAdminView(state));
      }
      if (req.method !== 'POST') fail('METHOD', 405);
      adminOrigin(env, req);
      const input = await readJsonBody(req, 64 * 1024);

      if (input.action === 'test-provider') {
        const state = await store.read();
        requireAdmin(state, req, env);
        const gw = ensureState(state);
        const provider = gw.providers.find((p) => p.id === input.id);
        if (!provider) fail('AI_PROVIDER_NOT_FOUND', 404);
        const apiKey = decryptGatewaySecret(provider.apiKeyEnc, env.NP_SESSION_SECRET);
        const started = Date.now();
        try {
          const upstream = await fetchImpl(`${provider.baseUrl}/models`, {
            method: 'GET',
            headers: { Authorization: `Bearer ${apiKey}`, Accept: 'application/json' },
            signal: AbortSignal.timeout(10000),
          });
          const latencyMs = Date.now() - started;
          let sampleModels = [];
          if (upstream.ok) {
            try {
              const data = await upstream.json();
              if (Array.isArray(data?.data)) {
                sampleModels = data.data.slice(0, 8).map((m) => String(m?.id || '')).filter(Boolean);
              }
            } catch {}
          }
          return json({ ok: upstream.ok, status: upstream.status, latencyMs, sampleModels });
        } catch (err) {
          return json({ ok: false, status: 0, latencyMs: Date.now() - started, error: err?.message || 'CONNECT_FAILED' });
        }
      }

      const out = await store.transact((state) => {
        const u = requireAdmin(state, req, env);
        const gw = ensureState(state);
        let target = 'ai-gateway';

        if (input.action === 'save-provider') {
          const name = String(input.name || '').trim();
          if (!name || name.length > 60) fail('AI_PROVIDER_NAME_INVALID');
          const baseUrl = validateProviderUrl(input.baseUrl);
          const models = Array.isArray(input.models)
            ? [...new Set(input.models.map((x) => String(x || '').trim()).filter((x) => x && x.length <= 120))].slice(0, 40)
            : String(input.models || '')
                .split(/[\n,]/)
                .map((x) => x.trim())
                .filter((x) => x && x.length <= 120)
                .slice(0, 40);
          if (!models.length) fail('AI_PROVIDER_MODELS_REQUIRED');
          const enabled = input.enabled !== false;
          const priority = Number.isInteger(Number(input.priority)) ? Math.min(Math.max(Number(input.priority), 1), 999) : 100;
          const rawKey = typeof input.apiKey === 'string' ? input.apiKey.trim() : '';

          const existing = input.id ? gw.providers.find((p) => p.id === input.id) : null;
          if (existing) {
            existing.name = name;
            existing.baseUrl = baseUrl;
            existing.models = models;
            existing.enabled = enabled;
            existing.priority = priority;
            if (rawKey) {
              existing.apiKeyEnc = encryptGatewaySecret(rawKey, env.NP_SESSION_SECRET);
              existing.apiKeyHint = maskKey(rawKey);
            }
            existing.updatedAt = new Date().toISOString();
            target = existing.id;
          } else {
            if (gw.providers.length >= MAX_PROVIDERS) fail('AI_PROVIDER_LIMIT');
            if (!rawKey) fail('AI_PROVIDER_KEY_REQUIRED');
            const id = randomUUID();
            gw.providers.push({
              id,
              name,
              baseUrl,
              models,
              enabled,
              priority,
              apiKeyEnc: encryptGatewaySecret(rawKey, env.NP_SESSION_SECRET),
              apiKeyHint: maskKey(rawKey),
              createdAt: new Date().toISOString(),
              updatedAt: new Date().toISOString(),
            });
            if (!gw.aliases.default && models[0]) {
              gw.aliases.default = { providerId: id, model: models[0] };
            }
            target = id;
          }
        } else if (input.action === 'delete-provider') {
          const id = String(input.id || '');
          const idx = gw.providers.findIndex((p) => p.id === id);
          if (idx < 0) fail('AI_PROVIDER_NOT_FOUND', 404);
          gw.providers.splice(idx, 1);
          for (const k of Object.keys(gw.aliases)) {
            if (gw.aliases[k]?.providerId === id) delete gw.aliases[k];
            else if (gw.aliases[k]?.fallbackProviderId === id) {
              delete gw.aliases[k].fallbackProviderId;
              delete gw.aliases[k].fallbackModel;
            }
          }
          target = id;
        } else if (input.action === 'save-config') {
          if (typeof input.enabled === 'boolean') gw.enabled = input.enabled;
          if (input.globalDailyRequestLimit !== undefined) {
            const n = Number(input.globalDailyRequestLimit);
            if (!Number.isInteger(n) || n < 0 || n > 1000000) fail('AI_LIMIT_INVALID');
            gw.globalDailyRequestLimit = n;
          }
          if (input.globalDailyTokenLimit !== undefined) {
            const n = Number(input.globalDailyTokenLimit);
            if (!Number.isInteger(n) || n < 0 || n > 1000000000) fail('AI_LIMIT_INVALID');
            gw.globalDailyTokenLimit = n;
          }
          if (input.aliases && typeof input.aliases === 'object') {
            const nextAliases = {};
            for (const key of ALIAS_KEYS) {
              const entry = input.aliases[key];
              if (!entry || !entry.providerId || !entry.model) continue;
              if (!gw.providers.some((p) => p.id === entry.providerId)) fail('AI_ALIAS_PROVIDER_INVALID');
              const clean = { providerId: String(entry.providerId), model: String(entry.model).trim().slice(0, 120) };
              if (entry.fallbackProviderId && entry.fallbackModel && gw.providers.some((p) => p.id === entry.fallbackProviderId)) {
                clean.fallbackProviderId = String(entry.fallbackProviderId);
                clean.fallbackModel = String(entry.fallbackModel).trim().slice(0, 120);
              }
              nextAliases[key] = clean;
            }
            gw.aliases = nextAliases;
          }
        } else if (input.action === 'update-client') {
          const client = gw.clients.find((c) => c.appId === input.appId);
          if (!client) fail('AI_CLIENT_NOT_FOUND', 404);
          if (typeof input.enabled === 'boolean') client.enabled = input.enabled;
          if (input.dailyRequestLimit !== undefined) {
            client.dailyRequestLimit =
              input.dailyRequestLimit === null || input.dailyRequestLimit === ''
                ? null
                : Math.max(0, Number.parseInt(String(input.dailyRequestLimit), 10) || 0);
          }
          if (input.dailyTokenLimit !== undefined) {
            client.dailyTokenLimit =
              input.dailyTokenLimit === null || input.dailyTokenLimit === ''
                ? null
                : Math.max(0, Number.parseInt(String(input.dailyTokenLimit), 10) || 0);
          }
          target = client.appId;
        } else if (input.action === 'rotate-client') {
          const client = gw.clients.find((c) => c.appId === input.appId);
          if (!client) fail('AI_CLIENT_NOT_FOUND', 404);
          state.aiRotateRequest = { id: randomUUID(), appId: client.appId, requestedAt: new Date().toISOString() };
          target = client.appId;
        } else {
          fail('AI_ACTION_INVALID');
        }

        return { value: sanitizeAdminView(state), audit: audit(u, `ai-${input.action}`, target) };
      });
      return json(out);
    }

    // 2. OpenAI-Compatible Runtime Endpoints (/api/ai/v1/...)
    if (route === 'v1/models') {
      if (req.method !== 'GET') fail('METHOD', 405);
      const state = await store.read();
      const { gw } = authenticateAppClient(state, req);
      const ids = new Set(Object.keys(gw.aliases ?? {}));
      for (const p of gw.providers ?? []) {
        if (p.enabled !== false && p.apiKeyEnc) {
          for (const m of p.models ?? []) ids.add(m);
        }
      }
      return json({
        object: 'list',
        data: [...ids].map((id) => ({ id, object: 'model', owned_by: 'ccvv-ailab' })),
      });
    }

    if (route === 'v1/chat/completions' || route === 'v1/embeddings') {
      if (req.method !== 'POST') fail('METHOD', 405);
      const state = await store.read();
      const { gw, client } = authenticateAppClient(state, req);
      checkBudgets(gw, client);

      const payload = await readJsonBody(req);
      const requestedModel = typeof payload.model === 'string' && payload.model.trim() ? payload.model.trim() : 'default';
      const candidates = resolveModelCandidates(gw, requestedModel);
      if (!candidates.length) fail('AI_MODEL_UNAVAILABLE', 503);

      const endpointPath = route === 'v1/embeddings' ? '/embeddings' : '/chat/completions';
      const wantStream = route === 'v1/chat/completions' && payload.stream === true;
      let lastStatus = 502;
      let lastErrorText = 'UPSTREAM_FAILED';

      for (const candidate of candidates) {
        const apiKey = decryptGatewaySecret(candidate.provider.apiKeyEnc, env.NP_SESSION_SECRET);
        const upstreamBody = JSON.stringify({ ...payload, model: candidate.model });
        let res;
        try {
          res = await fetchImpl(`${candidate.provider.baseUrl}${endpointPath}`, {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${apiKey}`,
              'Content-Type': 'application/json',
              Accept: wantStream ? 'text/event-stream' : 'application/json',
            },
            body: upstreamBody,
            signal: AbortSignal.timeout(60000),
          });
        } catch (err) {
          lastStatus = 504;
          lastErrorText = err?.message || 'UPSTREAM_TIMEOUT';
          continue;
        }

        if (res.status >= 500 || res.status === 429) {
          lastStatus = res.status;
          lastErrorText = (await res.text().catch(() => '')).slice(0, 500);
          continue;
        }

        if (!res.ok) {
          await store
            .transact((s) => {
              recordUsage(s, client.appId, candidate.model, { error: true });
              return { value: true };
            })
            .catch(() => {});
          const errText = await res.text().catch(() => '');
          return new Response(errText || JSON.stringify({ error: { message: 'Upstream AI error' } }), {
            status: res.status,
            headers: {
              'Content-Type': res.headers.get('content-type') || 'application/json',
              'Cache-Control': 'no-store',
            },
          });
        }

        if (wantStream && res.body) {
          await store
            .transact((s) => {
              recordUsage(s, client.appId, candidate.model, { promptTokens: 0, completionTokens: 0 });
              return { value: true };
            })
            .catch(() => {});
          return new Response(res.body, {
            status: 200,
            headers: {
              'Content-Type': res.headers.get('content-type') || 'text/event-stream; charset=utf-8',
              'Cache-Control': 'no-store',
              'X-Accel-Buffering': 'no',
              'X-Ailab-Ai-Model': candidate.model,
            },
          });
        }

        const data = await res.json();
        const promptTokens = Number(data?.usage?.prompt_tokens || 0);
        const completionTokens = Number(data?.usage?.completion_tokens || 0);
        await store
          .transact((s) => {
            recordUsage(s, client.appId, candidate.model, { promptTokens, completionTokens });
            return { value: true };
          })
          .catch(() => {});

        return Response.json(data, {
          status: 200,
          headers: {
            'Cache-Control': 'no-store',
            'X-Ailab-Ai-Model': candidate.model,
          },
        });
      }

      await store
        .transact((s) => {
          recordUsage(s, client.appId, requestedModel, { error: true });
          return { value: true };
        })
        .catch(() => {});
      return json({ error: { message: lastErrorText, code: 'AI_UPSTREAM_UNAVAILABLE' } }, lastStatus);
    }

    return json({ error: 'NOT_FOUND' }, 404);
  } catch (e) {
    return json({ error: e.status ? e.message : 'AI_GATEWAY_ERROR' }, e.status || 503);
  }
}
