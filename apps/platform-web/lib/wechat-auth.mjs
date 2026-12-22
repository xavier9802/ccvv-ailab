// OpenInfinite Unified WeChat Login (Official Account Web OAuth2 + Open Platform PC QR Connect + UnionID merging).
// Secrets are AES-256-GCM encrypted at rest via NP_DATA_ENCRYPTION_KEY (fallback NP_SESSION_SECRET).
import { createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { encryptGatewaySecret, decryptGatewaySecret, inspectGatewaySecret } from './ai-gateway.mjs';
import { fail, passwordHash, signSession } from './catalog.mjs';

const WECHAT_DOMAIN = 'ailab-wechat-v1';
const STATE_COOKIE = 'np_wx_state';
const VERIFY_FILE_RE = /^MP_verify_[A-Za-z0-9]{4,64}\.txt$/;
const APPID_RE = /^[A-Za-z0-9_-]{8,48}$/;

const safeHtml = (v) =>
  String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function ensureWechat(s) {
  const w = (s.wechatAuth ??= {
    enabled: false,
    mpAppId: '',
    mpAppSecretEnc: '',
    mpScope: 'snsapi_userinfo',
    openAppId: '',
    openAppSecretEnc: '',
    autoRegister: true,
    autoGrantApps: [],
    verifyFiles: {},
  });
  w.autoGrantApps ??= [];
  w.verifyFiles ??= {};
  return w;
}

export function wechatPublicView(state, origin, env = null) {
  const w = ensureWechat(structuredClone(state));
  const mpStatus = env ? inspectGatewaySecret(w.mpAppSecretEnc, env, WECHAT_DOMAIN).status : w.mpAppSecretEnc ? 'ok' : 'missing';
  const openStatus = env ? inspectGatewaySecret(w.openAppSecretEnc, env, WECHAT_DOMAIN).status : w.openAppSecretEnc ? 'ok' : 'missing';
  return {
    enabled: w.enabled === true,
    mpAppId: w.mpAppId || '',
    hasMpSecret: Boolean(w.mpAppSecretEnc),
    mpSecretStatus: mpStatus,
    mpScope: w.mpScope === 'snsapi_base' ? 'snsapi_base' : 'snsapi_userinfo',
    openAppId: w.openAppId || '',
    hasOpenSecret: Boolean(w.openAppSecretEnc),
    openSecretStatus: openStatus,
    autoRegister: w.autoRegister !== false,
    autoGrantApps: [...(w.autoGrantApps ?? [])],
    verifyFiles: Object.keys(w.verifyFiles ?? {}),
    callbackUrl: `${origin}/api/identity/wechat/callback`,
  };
}

export function saveWechatConfig(state, input, env) {
  const w = ensureWechat(state);
  if (typeof input.enabled === 'boolean') w.enabled = input.enabled;
  if (typeof input.autoRegister === 'boolean') w.autoRegister = input.autoRegister;

  if (input.mpAppId !== undefined) {
    const v = String(input.mpAppId || '').trim();
    if (v && !APPID_RE.test(v)) fail('WECHAT_APPID_INVALID');
    w.mpAppId = v;
  }
  if (typeof input.mpAppSecret === 'string' && input.mpAppSecret.trim()) {
    w.mpAppSecretEnc = encryptGatewaySecret(input.mpAppSecret.trim(), env, WECHAT_DOMAIN);
  }
  if (input.mpScope !== undefined) {
    if (!['snsapi_userinfo', 'snsapi_base'].includes(input.mpScope)) fail('WECHAT_SCOPE_INVALID');
    w.mpScope = input.mpScope;
  }

  if (input.openAppId !== undefined) {
    const v = String(input.openAppId || '').trim();
    if (v && !APPID_RE.test(v)) fail('WECHAT_APPID_INVALID');
    w.openAppId = v;
  }
  if (typeof input.openAppSecret === 'string' && input.openAppSecret.trim()) {
    w.openAppSecretEnc = encryptGatewaySecret(input.openAppSecret.trim(), env, WECHAT_DOMAIN);
  }

  if (Array.isArray(input.autoGrantApps)) {
    const validIds = new Set((state.apps ?? []).map((a) => a.id));
    w.autoGrantApps = [...new Set(input.autoGrantApps.filter((id) => typeof id === 'string' && validIds.has(id)))].slice(
      0,
      64
    );
  }

  if (input.verifyFileName !== undefined) {
    const fname = String(input.verifyFileName || '').trim();
    const content = String(input.verifyFileContent || '').trim();
    if (fname) {
      if (!VERIFY_FILE_RE.test(fname)) fail('WECHAT_VERIFY_FILENAME_INVALID');
      if (!content || content.length > 256 || /[\r\n<>]/.test(content)) fail('WECHAT_VERIFY_CONTENT_INVALID');
      if (Object.keys(w.verifyFiles).length >= 5 && !Object.hasOwn(w.verifyFiles, fname)) {
        fail('WECHAT_VERIFY_FILE_LIMIT');
      }
      w.verifyFiles[fname] = content;
    }
  }
  if (typeof input.deleteVerifyFile === 'string' && Object.hasOwn(w.verifyFiles, input.deleteVerifyFile)) {
    delete w.verifyFiles[input.deleteVerifyFile];
  }
  return w;
}

function signStatePayload(payload, secret) {
  const b = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = createHmac('sha256', secret).update(`wx-state:${b}`).digest('base64url');
  return `${b}.${sig}`;
}

function parseStatePayload(raw, secret) {
  if (typeof raw !== 'string') return null;
  const [b, sig] = raw.split('.');
  if (!b || !sig) return null;
  const expected = createHmac('sha256', secret).update(`wx-state:${b}`).digest();
  const actual = Buffer.from(sig, 'base64url');
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return null;
  try {
    const data = JSON.parse(Buffer.from(b, 'base64url').toString('utf8'));
    if (!Number.isSafeInteger(data.exp) || data.exp <= Date.now()) return null;
    return data;
  } catch {
    return null;
  }
}

function safeReturnTo(raw) {
  if (typeof raw !== 'string' || !raw.startsWith('/') || raw.startsWith('//') || /[\x00-\x1f\\]/.test(raw)) return '/';
  if (
    raw === '/' ||
    raw.startsWith('/api/identity/authorize?') ||
    raw.startsWith('/api/identity/login?') ||
    raw === '/apps' ||
    raw.startsWith('/apps/')
  ) {
    return raw;
  }
  return '/';
}

function getCookie(req, name) {
  return (
    req.headers
      .get('cookie')
      ?.split(';')
      .map((x) => x.trim())
      .find((x) => x.startsWith(`${name}=`))
      ?.slice(name.length + 1) || ''
  );
}

function errorPage(title, msg) {
  return new Response(
    `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${safeHtml(title)}</title><style>body{font:16px system-ui;background:#f4f7fb;color:#15243a;margin:0;display:grid;min-height:100vh;place-items:center}main{background:#fff;padding:28px;border:1px solid #dee7f2;border-radius:16px;width:min(420px,86vw)}a{color:#2563eb}</style><main><h2>${safeHtml(title)}</h2><p>${safeHtml(msg)}</p><p><a href="/">返回首页</a></p></main></html>`,
    { status: 400, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } }
  );
}

function pickUniqueUsername(users, nickname, fallbackSuffix) {
  const base = String(nickname || '')
    .replace(/[^a-zA-Z0-9_\u4e00-\u9fa5.-]/g, '')
    .slice(0, 24);
  const candidate = base || `wx_${fallbackSuffix}`;
  if (!users.some((u) => u.name === candidate)) return candidate;
  for (let i = 1; i <= 99; i++) {
    const next = `${candidate.slice(0, 20)}_${i}`;
    if (!users.some((u) => u.name === next)) return next;
  }
  return `wx_${randomBytes(4).toString('hex')}`;
}

export function resolveWechatChannel(state, req, requestedChannel = '') {
  const w = ensureWechat(state);
  if (w.enabled !== true) return null;
  const hasMp = Boolean(w.mpAppId && w.mpAppSecretEnc);
  const hasOpen = Boolean(w.openAppId && w.openAppSecretEnc);
  const ua = req.headers.get('user-agent') || '';
  const inWeChat = /MicroMessenger/i.test(ua);
  if (requestedChannel === 'mp' && hasMp) return 'mp';
  if (requestedChannel === 'open' && hasOpen) return 'open';
  if (inWeChat && hasMp) return 'mp';
  if (hasOpen) return 'open';
  if (hasMp) return 'mp';
  return null;
}

export async function wechatHandler(req, store, op, env = process.env, { fetchImpl = fetch } = {}) {
  try {
    if (!env.NP_SESSION_SECRET || env.NP_SESSION_SECRET.length < 32 || !env.NP_ADMIN_PASSWORD_HASH) {
      fail('AUTH_NOT_CONFIGURED', 503);
    }

    if (op === 'verify-file') {
      if (req.method !== 'GET') fail('METHOD', 405);
      const u = new URL(req.url, 'http://localhost');
      const name = u.searchParams.get('name') || '';
      if (!VERIFY_FILE_RE.test(name)) return new Response('Not Found', { status: 404 });
      const state = await store.read();
      const content = state.wechatAuth?.verifyFiles?.[name];
      if (typeof content !== 'string') return new Response('Not Found', { status: 404 });
      return new Response(content, {
        status: 200,
        headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'public, max-age=300' },
      });
    }

    const origin = env.NP_PUBLIC_ORIGIN;
    if (!origin || (!origin.startsWith('https://') && !(env.NODE_ENV !== 'production' && origin.startsWith('http://localhost')))) {
      fail('IDENTITY_ORIGIN_REQUIRED', 503);
    }
    const secure = env.NODE_ENV === 'production' ? '; Secure' : '';

    if (op === 'start') {
      if (req.method !== 'GET') fail('METHOD', 405);
      const state = await store.read();
      const u = new URL(req.url, origin);
      const channel = resolveWechatChannel(state, req, u.searchParams.get('channel') || '');
      if (!channel) return errorPage('微信登录未启用', '管理员尚未完成微信公众号或开放平台配置。');

      const w = ensureWechat(state);
      const returnTo = safeReturnTo(u.searchParams.get('returnTo') || '/');
      const nonce = randomBytes(18).toString('base64url');
      const signed = signStatePayload({ nonce, channel, returnTo, exp: Date.now() + 300000 }, env.NP_SESSION_SECRET);
      const redirectUri = `${origin}/api/identity/wechat/callback`;

      let authUrl;
      if (channel === 'mp') {
        const scope = w.mpScope === 'snsapi_base' ? 'snsapi_base' : 'snsapi_userinfo';
        const qs = new URLSearchParams({
          appid: w.mpAppId,
          redirect_uri: redirectUri,
          response_type: 'code',
          scope,
          state: nonce,
        });
        authUrl = `https://open.weixin.qq.com/connect/oauth2/authorize?${qs.toString()}#wechat_redirect`;
      } else {
        const qs = new URLSearchParams({
          appid: w.openAppId,
          redirect_uri: redirectUri,
          response_type: 'code',
          scope: 'snsapi_login',
          state: nonce,
        });
        authUrl = `https://open.weixin.qq.com/connect/qrconnect?${qs.toString()}#wechat_redirect`;
      }

      return new Response(null, {
        status: 302,
        headers: {
          Location: authUrl,
          'Cache-Control': 'no-store',
          'Set-Cookie': `${STATE_COOKIE}=${signed}; Path=/api/identity/wechat; HttpOnly; SameSite=Lax; Max-Age=300${secure}`,
        },
      });
    }

    if (op === 'callback') {
      if (req.method !== 'GET') fail('METHOD', 405);
      const u = new URL(req.url, origin);
      const code = u.searchParams.get('code') || '';
      const returnedState = u.searchParams.get('state') || '';
      const parsed = parseStatePayload(getCookie(req, STATE_COOKIE), env.NP_SESSION_SECRET);

      if (!code || !returnedState || !parsed || typeof parsed.nonce !== 'string') {
        return errorPage('微信登录已失效', '授权状态校验失败或已过期，请返回重试。');
      }
      const a = Buffer.from(returnedState);
      const b = Buffer.from(parsed.nonce);
      if (a.length !== b.length || !timingSafeEqual(a, b)) {
        return errorPage('微信登录校验失败', '请求状态不匹配，请重新发起登录。');
      }

      const snapshot = await store.read();
      const w = ensureWechat(snapshot);
      if (w.enabled !== true) return errorPage('微信登录未启用', '管理员已关闭微信登录。');

      const isMp = parsed.channel === 'mp';
      const appId = isMp ? w.mpAppId : w.openAppId;
      const secretEnc = isMp ? w.mpAppSecretEnc : w.openAppSecretEnc;
      if (!appId || !secretEnc) return errorPage('微信配置不完整', '请联系管理员检查微信 AppID 与 AppSecret。');
      let appSecret;
      try {
        appSecret = decryptGatewaySecret(secretEnc, env, WECHAT_DOMAIN);
      } catch {
        return errorPage('微信密钥解密失败', '平台加密密钥可能已变更，请联系管理员在「统一身份认证」中重新保存微信 AppSecret。');
      }

      const tokenQs = new URLSearchParams({
        appid: appId,
        secret: appSecret,
        code,
        grant_type: 'authorization_code',
      });
      const tokenRes = await fetchImpl(`https://api.weixin.qq.com/sns/oauth2/access_token?${tokenQs.toString()}`, {
        signal: AbortSignal.timeout(10000),
      });
      const tokenData = await tokenRes.json();
      if (!tokenRes.ok || !tokenData?.openid) {
        return errorPage('微信授权失败', `微信接口返回异常（${tokenData?.errcode || tokenRes.status}），请重试。`);
      }

      const openid = String(tokenData.openid);
      let unionid = tokenData.unionid ? String(tokenData.unionid) : '';
      let nickname = '';
      let avatar = '';

      if (tokenData.access_token && (parsed.channel === 'open' || w.mpScope !== 'snsapi_base')) {
        try {
          const infoQs = new URLSearchParams({
            access_token: String(tokenData.access_token),
            openid,
            lang: 'zh_CN',
          });
          const infoRes = await fetchImpl(`https://api.weixin.qq.com/sns/userinfo?${infoQs.toString()}`, {
            signal: AbortSignal.timeout(8000),
          });
          if (infoRes.ok) {
            const info = await infoRes.json();
            if (!info.errcode) {
              if (info.unionid) unionid = String(info.unionid);
              if (typeof info.nickname === 'string') nickname = info.nickname.trim().slice(0, 60);
              if (typeof info.headimgurl === 'string' && /^https?:\/\//i.test(info.headimgurl)) {
                avatar = info.headimgurl.replace(/^http:\/\//i, 'https://').slice(0, 512);
              }
            }
          }
        } catch {}
      }

      const loginUser = await store.transact((s) => {
        const cfg = ensureWechat(s);
        let user =
          (unionid && s.users.find((x) => x.wechat?.unionid === unionid)) ||
          s.users.find((x) => (isMp ? x.wechat?.mpOpenId === openid : x.wechat?.openOpenId === openid));

        if (user) {
          user.wechat = {
            ...(user.wechat ?? {}),
            ...(unionid ? { unionid } : {}),
            ...(isMp ? { mpOpenId: openid } : { openOpenId: openid }),
            ...(nickname ? { nickname } : {}),
            updatedAt: new Date().toISOString(),
          };
          if (avatar) user.avatar = avatar;
          return {
            value: user,
            audit: { id: randomUUID(), action: 'wechat-login', actor: user.name, target: user.id, createdAt: new Date().toISOString() },
          };
        }

        if (cfg.autoRegister === false) return { value: null };
        if (s.users.length >= 500) fail('USER_LIMIT_REACHED', 409);

        const id = randomUUID();
        const name = pickUniqueUsername(s.users, nickname, openid.slice(-6));
        user = {
          id,
          name,
          role: 'viewer',
          password: passwordHash(randomBytes(24).toString('hex')),
          rev: randomUUID(),
          ...(avatar ? { avatar } : {}),
          wechat: {
            ...(unionid ? { unionid } : {}),
            ...(isMp ? { mpOpenId: openid } : { openOpenId: openid }),
            ...(nickname ? { nickname } : {}),
            createdAt: new Date().toISOString(),
          },
          createdAt: new Date().toISOString(),
        };
        s.users.push(user);
        return {
          value: user,
          audit: { id: randomUUID(), action: 'wechat-register', actor: user.name, target: user.id, createdAt: new Date().toISOString() },
        };
      });

      if (!loginUser) {
        return errorPage('账号未注册', '该微信尚未绑定平台账号，且平台已关闭首次微信自动注册。请联系管理员。');
      }

      const headers = new Headers({
        Location: safeReturnTo(parsed.returnTo),
        'Cache-Control': 'no-store',
        'Referrer-Policy': 'no-referrer',
      });
      headers.append(
        'Set-Cookie',
        `np_session=${signSession(loginUser, env.NP_SESSION_SECRET)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=28800${secure}`
      );
      headers.append(
        'Set-Cookie',
        `${STATE_COOKIE}=; Path=/api/identity/wechat; HttpOnly; SameSite=Lax; Max-Age=0${secure}`
      );
      return new Response(null, { status: 303, headers });
    }

    return Response.json({ error: 'NOT_FOUND' }, { status: 404, headers: { 'Cache-Control': 'no-store' } });
  } catch (e) {
    return Response.json({ error: e.status ? e.message : 'WECHAT_AUTH_ERROR' }, { status: e.status || 503 });
  }
}
