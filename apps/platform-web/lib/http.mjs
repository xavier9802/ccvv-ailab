import { revokePlatformSession } from './identity.mjs';
import { actor, login, signSession, publicApps, view, mutate, unpack, hardDeletePlan, fail } from './catalog.mjs';

const cookie = 'np_session';
const json = (data, status = 200, headers = {}) =>
  Response.json(data, { status, headers: { 'Cache-Control': 'no-store', ...headers } });
const token = (req) =>
  req.headers
    .get('cookie')
    ?.split(';')
    .map((x) => x.trim())
    .find((x) => x.startsWith(cookie + '='))
    ?.slice(cookie.length + 1);

export async function readPlatformSnapshot(sessionToken, store, env = process.env) {
  if (!env.NP_SESSION_SECRET || env.NP_SESSION_SECRET.length < 32 || !env.NP_ADMIN_PASSWORD_HASH) {
    fail('AUTH_NOT_CONFIGURED', 503);
  }
  if (env.NODE_ENV === 'production' && (!env.NP_PUBLIC_ORIGIN || !env.NP_PUBLIC_ORIGIN.startsWith('https://'))) {
    fail('PUBLIC_ORIGIN_REQUIRED', 503);
  }
  const state = await store.read();
  const user = actor(state, sessionToken, env);
  return {
    user,
    apps: publicApps(state, user),
    ...(user?.role === 'admin'
      ? {
          ...view(state),
          publicApps: publicApps(state, user),
          audit: await store.audit(),
          managedEnabled: env.NP_MANAGED_ENABLED === 'true' && env.NP_STORAGE === 'postgres',
        }
      : {}),
  };
}

export async function handler(req, store, env = process.env) {
  try {
    if (!env.NP_SESSION_SECRET || env.NP_SESSION_SECRET.length < 32 || !env.NP_ADMIN_PASSWORD_HASH) {
      fail('AUTH_NOT_CONFIGURED', 503);
    }
    if (env.NODE_ENV === 'production' && (!env.NP_PUBLIC_ORIGIN || !env.NP_PUBLIC_ORIGIN.startsWith('https://'))) {
      fail('PUBLIC_ORIGIN_REQUIRED', 503);
    }

    if (req.method === 'GET') {
      const url = new URL(req.url, 'http://localhost');
      if (url.searchParams.get('auditOnly') === '1') {
        const state = await store.read();
        const user = actor(state, token(req), env);
        if (user?.role !== 'admin') fail('FORBIDDEN', 403);
        const query = {
          limit: url.searchParams.get('limit') ?? '50',
          offset: url.searchParams.get('offset') ?? '0',
          q: url.searchParams.get('q') ?? '',
          action: url.searchParams.get('action') ?? '',
        };
        const page =
          typeof store.auditPage === 'function'
            ? await store.auditPage(query)
            : { items: await store.audit(), total: (await store.audit()).length, limit: 100, offset: 0 };
        return json({ auditPage: page });
      }
      return json(await readPlatformSnapshot(token(req), store, env));
    }

    if (req.method !== 'POST') fail('METHOD', 405);
    if (req.headers.get('origin') !== (env.NP_PUBLIC_ORIGIN || new URL(req.url).origin)) {
      fail('ORIGIN_REJECTED', 403);
    }

    const reader = req.body?.getReader();
    const chunks = [];
    let size = 0;
    if (!reader) fail('BODY_REQUIRED');
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > 3 * 1024 * 1024) {
        await reader.cancel();
        fail('BODY_TOO_LARGE', 413);
      }
      chunks.push(value);
    }

    let body;
    try {
      body = JSON.parse(Buffer.concat(chunks).toString());
    } catch {
      fail('INVALID_JSON');
    }
    if (!body || typeof body !== 'object') fail('INVALID_JSON');
    const { action, input = {} } = body;
    const secure = env.NODE_ENV === 'production' ? '; Secure' : '';

    if (action === 'login') {
      const u = await store.transact((state) => ({ value: login(state, input, env) }));
      if (!u) fail('LOGIN_FAILED_OR_RATE_LIMITED', 401);
      return json({ ok: true }, 200, {
        'Set-Cookie': `${cookie}=${signSession(u, env.NP_SESSION_SECRET)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=28800${secure}`,
      });
    }

    if (action === 'logout') {
      await store.transact((s) => {
        revokePlatformSession(s, token(req), env);
        return { value: true };
      });
      return json({ ok: true }, 200, {
        'Set-Cookie': `${cookie}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure}`,
      });
    }

    const state = await store.read();
    const user = actor(state, token(req), env);
    if (user?.role !== 'admin') fail('FORBIDDEN', 403);
    if (action === 'inspect') {
      return json({
        manifest: unpack(Buffer.from(input.base64 || '', 'base64')),
        trust: 'UNVERIFIED',
        managedEnabled: false,
      });
    }
    if (action === 'app-delete-check') return json({ plan: hardDeletePlan(state, input.id) });

    await store.transact((s) => {
      const current = actor(s, token(req), env);
      const audit = mutate(s, action, input, current, env);
      return { value: true, audit };
    });
    return json({ ok: true });
  } catch (e) {
    return json({ error: e.status ? e.message : 'SERVICE_UNAVAILABLE' }, e.status || 503);
  }
}
