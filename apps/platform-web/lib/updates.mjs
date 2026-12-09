import { createHmac, randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import http from 'node:http';
import { actor } from './catalog.mjs';

const MAX = 256 * 1024;
const TAG_RE = /^v\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
const reply = (data, status = 200) => Response.json(data, { status, headers: { 'Cache-Control': 'no-store' } });

export async function agentCall(payload, env = process.env) {
  const key = await readFile(env.NP_UPDATE_TOKEN_FILE || '/updater-ipc/token');
  const body = Buffer.from(JSON.stringify(payload));
  if (body.length > MAX) throw Error('REQUEST_TOO_LARGE');
  const t = String(Math.floor(Date.now() / 1000));
  const nonce = randomBytes(16).toString('hex');
  const sig = createHmac('sha256', key)
    .update(t + '\n' + nonce + '\n')
    .update(body)
    .digest('hex');

  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        socketPath: env.NP_UPDATE_SOCKET || '/updater-ipc/agent.sock',
        path: '/request',
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': body.length,
          'X-Time': t,
          'X-Nonce': nonce,
          'X-Signature': sig,
        },
      },
      (res) => {
        let n = 0;
        const parts = [];
        res.on('data', (c) => {
          n += c.length;
          if (n > MAX) {
            req.destroy(Error('RESPONSE_TOO_LARGE'));
            return;
          }
          parts.push(c);
        });
        res.on('error', reject);
        res.on('end', () => {
          try {
            resolve({ data: JSON.parse(Buffer.concat(parts).toString()), status: res.statusCode || 503 });
          } catch (e) {
            reject(e);
          }
        });
      }
    );
    req.setTimeout(90000, () => req.destroy(Error('UPDATER_TIMEOUT')));
    req.on('error', reject);
    req.end(body);
  });
}

export async function updateHandler(req, store, env = process.env, call = agentCall) {
  try {
    if (env.NP_UPDATE_ENABLED !== 'true') return reply({ error: 'UPDATE_DISABLED' }, 503);
    if (
      !env.NP_SESSION_SECRET ||
      env.NP_SESSION_SECRET.length < 32 ||
      !env.NP_ADMIN_PASSWORD_HASH ||
      !env.NP_PUBLIC_ORIGIN?.startsWith('https://')
    ) {
      return reply({ error: 'AUTH_NOT_CONFIGURED' }, 503);
    }
    const token = req.headers
      .get('cookie')
      ?.split(';')
      .map((v) => v.trim())
      .find((v) => v.startsWith('np_session='))
      ?.slice(11);
    const user = actor(await store.read(), token, env);
    if (user?.role !== 'admin') return reply({ error: 'FORBIDDEN' }, 403);

    if (req.method === 'GET') {
      const r = await call({ op: 'status', actor: user.name }, env);
      return reply(r.data, r.status);
    }
    if (req.method !== 'POST') return reply({ error: 'METHOD' }, 405);
    if (req.headers.get('origin') !== env.NP_PUBLIC_ORIGIN) return reply({ error: 'ORIGIN_REJECTED' }, 403);
    if (!req.headers.get('content-type')?.startsWith('application/json')) return reply({ error: 'CONTENT_TYPE' }, 415);

    let n = 0;
    const parts = [];
    for await (const c of req.body ?? []) {
      n += c.length;
      if (n > MAX) return reply({ error: 'BODY_TOO_LARGE' }, 413);
      parts.push(c);
    }
    let input;
    try {
      input = JSON.parse(Buffer.concat(parts).toString());
    } catch {
      return reply({ error: 'INVALID_JSON' }, 400);
    }

    const op = input?.op;
    if (!['check', 'apply', 'rollback'].includes(op)) return reply({ error: 'OPERATION_UNSUPPORTED' }, 400);
    const payload = { op, actor: user.name };

    if (op === 'check' && input.envelope !== undefined) {
      if (!input.envelope || typeof input.envelope !== 'object') return reply({ error: 'ENVELOPE_INVALID' }, 400);
      payload.envelope = input.envelope;
    }
    if (op === 'check' && input.tag !== undefined) {
      if (typeof input.tag !== 'string' || !TAG_RE.test(input.tag)) {
        return reply({ error: 'RELEASE_TAG_INVALID' }, 400);
      }
      payload.tag = input.tag;
    }
    if (op === 'apply') {
      if (input.confirm !== true || !/^([a-f0-9]{64})$/.test(input.digest)) {
        return reply({ error: 'CONFIRM_REQUIRED' }, 400);
      }
      payload.digest = input.digest;
    }
    if (op === 'rollback' && input.confirm !== true) return reply({ error: 'CONFIRM_REQUIRED' }, 400);

    const r = await call(payload, env);
    return reply(r.data, r.status);
  } catch (error) {
    return error?.message === 'UPDATER_TIMEOUT'
      ? reply({ error: 'UPDATER_TIMEOUT' }, 504)
      : reply({ error: 'UPDATER_UNAVAILABLE' }, 503);
  }
}
