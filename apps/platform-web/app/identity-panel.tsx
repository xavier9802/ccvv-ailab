'use client';
import { useEffect, useState } from 'react';

type Client = { id: string; appId: string; callback: string; trustedPath: boolean };
type Grant = { clientId: string; userId: string; role: string };
type WechatConfig = {
  enabled: boolean;
  mpAppId: string;
  hasMpSecret: boolean;
  mpSecretStatus?: 'ok' | 'reencrypt_recommended' | 'decrypt_failed' | 'missing';
  mpScope: string;
  openAppId: string;
  hasOpenSecret: boolean;
  openSecretStatus?: 'ok' | 'reencrypt_recommended' | 'decrypt_failed' | 'missing';
  autoRegister: boolean;
  autoGrantApps: string[];
  verifyFiles: string[];
  callbackUrl: string;
};
type AccessMode = 'public' | 'authenticated' | 'granted' | 'admin';
type IdentityApp = {
  id: string;
  name: string;
  basePath?: string | null;
  accessMode?: AccessMode;
  auth?: boolean;
  kind?: string;
  status?: string;
  visible?: boolean;
};
type Data = {
  clients: Client[];
  grants: Grant[];
  apps: IdentityApp[];
  users: { id: string; name: string }[];
  wechat?: WechatConfig;
};

const accessModeLabels: Record<AccessMode, string> = {
  public: '公开免登录（所有人直达）',
  authenticated: '需平台登录（全员登录后自动放行）',
  granted: '需平台登录 + 显式应用授权',
  admin: '仅平台管理员访问',
};
type Credential = { clientId: string; clientSecret: string; redirectUri: string };

export default function IdentityPanel() {
  const [data, setData] = useState<Data>({ clients: [], grants: [], apps: [], users: [] });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [cred, setCred] = useState<Credential | null>(null);
  const [wxEnabled, setWxEnabled] = useState(false);
  const [wxMpId, setWxMpId] = useState('');
  const [wxMpSecret, setWxMpSecret] = useState('');
  const [wxMpScope, setWxMpScope] = useState('snsapi_userinfo');
  const [wxOpenId, setWxOpenId] = useState('');
  const [wxOpenSecret, setWxOpenSecret] = useState('');
  const [wxAutoReg, setWxAutoReg] = useState(true);
  const [wxAutoApps, setWxAutoApps] = useState<string[]>([]);
  const [verifyName, setVerifyName] = useState('');
  const [verifyContent, setVerifyContent] = useState('');

  const load = async () => {
    const r = await fetch('/api/identity/admin', { cache: 'no-store' });
    if (!r.ok) throw Error('读取身份配置失败');
    const j = (await r.json()) as Data;
    setData(j);
    if (j.wechat) {
      setWxEnabled(j.wechat.enabled);
      setWxMpId(j.wechat.mpAppId);
      setWxMpScope(j.wechat.mpScope || 'snsapi_userinfo');
      setWxOpenId(j.wechat.openAppId);
      setWxAutoReg(j.wechat.autoRegister);
      setWxAutoApps(j.wechat.autoGrantApps ?? []);
    }
  };

  useEffect(() => {
    void load().catch((e) => setError((e as Error).message));
  }, []);

  async function run(input: Record<string, unknown>) {
    setBusy(true);
    setError('');
    setCred(null);
    try {
      const r = await fetch('/api/identity/admin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(input),
      });
      const v = await r.json();
      if (!r.ok) throw Error(v.error || '操作失败');
      if (v.clientSecret) setCred(v);
      if (input.action === 'wechat-save') {
        setWxMpSecret('');
        setWxOpenSecret('');
        setVerifyName('');
        setVerifyContent('');
        setNotice('微信登录配置已保存');
      } else if (input.action === 'set-access-mode') {
        setNotice(
          v.routeSyncQueued
            ? '应用登录策略已更新，Traefik 网关正在热同步（约 1-2 秒生效，无需重启应用）'
            : '应用登录策略已保存'
        );
      }
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : '操作失败');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel section">
      <div className="sectionhead">
        <div>
          <h2>统一身份认证</h2>
          <p>
            管理已发布应用的 OAuth2/PKCE 客户端、账号授权与应用角色。声明 <code>capabilities.auth: true</code> 的插件会在安装时自动完成注册与密钥挂载。
          </p>
        </div>
        <button className="secondary" disabled={busy} onClick={() => void load().catch((e) => setError((e as Error).message))}>
          刷新
        </button>
      </div>

      <div className="alert warning">
        同域名路径应用必须完全可信。同一浏览器源并不是安全隔离边界；不可信应用请使用独立 HTTPS 源。应用角色与平台管理员权限相互独立。
      </div>

      {error && (
        <div className="alert error" role="alert">
          {error}
        </div>
      )}
      {notice && <div className="alert">{notice}</div>}

      <div className="release-block" style={{ marginTop: 16 }}>
        <h3>应用登录与访问控制（按应用统一开关）</h3>
        <p>
          在此按应用统一指定是否需要平台登录。开启登录保护后由 Traefik 网关自动通过 <code>/api/identity/forward-auth</code> 拦截并跳转统一登录页（支持账号密码与微信登录），无需重启应用容器。
        </p>
        {data.apps.length === 0 ? (
          <p className="muted">暂无可配置的应用，请先在「应用管理」中安装或登记应用。</p>
        ) : (
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>应用名称</th>
                  <th>路径 / 能力</th>
                  <th>网关登录策略</th>
                  <th>同步操作</th>
                </tr>
              </thead>
              <tbody>
                {data.apps.map((a) => {
                  const mode: AccessMode = a.accessMode || 'public';
                  return (
                    <tr key={a.id}>
                      <td>
                        <b>{a.name}</b>
                        <small>{a.id}</small>
                      </td>
                      <td>
                        {a.basePath ? <code>{a.basePath}</code> : <span className="muted">外部链接</span>}
                        {a.auth && (
                          <small>
                            内置 SSO（<code>capabilities.auth</code>）
                            {mode === 'public' ? ' · 网关已放行，若插件内强制跳转需插件支持访客态' : ''}
                          </small>
                        )}
                      </td>
                      <td>
                        <select
                          aria-label={`${a.name} 登录策略`}
                          disabled={busy}
                          value={mode}
                          onChange={(e) => {
                            const nextMode = e.target.value as AccessMode;
                            setNotice('');
                            void run({
                              action: 'set-access-mode',
                              appId: a.id,
                              accessMode: nextMode,
                              syncVisibility: true,
                            });
                          }}
                        >
                          {(Object.keys(accessModeLabels) as AccessMode[]).map((k) => (
                            <option key={k} value={k}>
                              {accessModeLabels[k]}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td>
                        <span className="pill">
                          {mode === 'public' ? '免登录公开' : mode === 'admin' ? '仅管理员' : '需登录保护'}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="release-block" style={{ marginTop: 16 }}>
        <h3>微信统一登录（配置一次，全站插件通用）</h3>
        <p>
          支持<strong>微信公众号网页授权</strong>（手机微信内一键登录）与<strong>微信开放平台网站应用</strong>（PC 浏览器扫码登录），同主体下通过 UnionID 自动合并账号。所有声明 <code>capabilities.auth: true</code> 的插件零改动即可使用。
        </p>
        {data.wechat?.callbackUrl && (
          <p>
            授权回调地址：<code>{data.wechat.callbackUrl}</code>
          </p>
        )}
        {(data.wechat?.mpSecretStatus === 'decrypt_failed' || data.wechat?.openSecretStatus === 'decrypt_failed') && (
          <div className="alert error" role="alert" style={{ marginBottom: 12 }}>
            检测到微信 <b>AppSecret</b> 密文无法使用当前宿主机密钥解密，请重新粘贴对应 AppSecret 并保存（或在宿主机 <code>.env</code> 中补充 <code>NP_SESSION_SECRET_PREVIOUS</code>）。
          </div>
        )}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            setNotice('');
            void run({
              action: 'wechat-save',
              enabled: wxEnabled,
              mpAppId: wxMpId,
              ...(wxMpSecret ? { mpAppSecret: wxMpSecret } : {}),
              mpScope: wxMpScope,
              openAppId: wxOpenId,
              ...(wxOpenSecret ? { openAppSecret: wxOpenSecret } : {}),
              autoRegister: wxAutoReg,
              autoGrantApps: wxAutoApps,
              ...(verifyName.trim() ? { verifyFileName: verifyName.trim(), verifyFileContent: verifyContent.trim() } : {}),
            });
          }}
        >
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16, marginBottom: 10 }}>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <input type="checkbox" checked={wxEnabled} onChange={(e) => setWxEnabled(e.target.checked)} />
              启用微信统一登录
            </label>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <input type="checkbox" checked={wxAutoReg} onChange={(e) => setWxAutoReg(e.target.checked)} />
              首次微信登录自动创建平台普通用户
            </label>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(230px, 1fr))', gap: 12 }}>
            <label>
              微信公众号 AppID（服务号网页授权）
              <input placeholder="wx..." value={wxMpId} onChange={(e) => setWxMpId(e.target.value)} />
            </label>
            <label>
              微信公众号 AppSecret {data.wechat?.hasMpSecret ? '（已加密保存，留空保留原值）' : '（加密存储）'}
              <input type="password" placeholder="留空不修改" value={wxMpSecret} onChange={(e) => setWxMpSecret(e.target.value)} />
            </label>
            <label>
              公众号授权范围
              <select value={wxMpScope} onChange={(e) => setWxMpScope(e.target.value)}>
                <option value="snsapi_userinfo">snsapi_userinfo（获取昵称与头像）</option>
                <option value="snsapi_base">snsapi_base（静默登录仅 OpenID）</option>
              </select>
            </label>
            <label>
              微信开放平台 AppID（PC 扫码登录）
              <input placeholder="wx..." value={wxOpenId} onChange={(e) => setWxOpenId(e.target.value)} />
            </label>
            <label>
              开放平台 AppSecret {data.wechat?.hasOpenSecret ? '（已加密保存，留空保留原值）' : '（加密存储）'}
              <input type="password" placeholder="留空不修改" value={wxOpenSecret} onChange={(e) => setWxOpenSecret(e.target.value)} />
            </label>
          </div>

          {data.apps.length > 0 && (
            <div style={{ marginTop: 12 }}>
              <small style={{ display: 'block', marginBottom: 6 }}>
                允许新登录用户自动开通普通成员（<code>member</code>）权限的应用（<code>manager</code> 管理员权限仍须下方人工授权）：
              </small>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12 }}>
                {data.apps.map((a) => {
                  const checked = wxAutoApps.includes(a.id);
                  return (
                    <label key={a.id} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) =>
                          setWxAutoApps((prev) =>
                            e.target.checked ? [...new Set([...prev, a.id])] : prev.filter((x) => x !== a.id)
                          )
                        }
                      />
                      {a.name}
                    </label>
                  );
                })}
              </div>
            </div>
          )}

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12, marginTop: 12 }}>
            <label>
              域名校验文件名（可选，如 MP_verify_xxxx.txt）
              <input placeholder="MP_verify_xxxx.txt" value={verifyName} onChange={(e) => setVerifyName(e.target.value)} />
            </label>
            <label>
              校验文件内容
              <input placeholder="粘贴微信提供的校验字符串" value={verifyContent} onChange={(e) => setVerifyContent(e.target.value)} />
            </label>
          </div>
          {(data.wechat?.verifyFiles ?? []).length > 0 && (
            <div style={{ marginTop: 8, display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
              <small>已托管校验文件：</small>
              {data.wechat!.verifyFiles.map((f) => (
                <span key={f} className="pill" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                  <a href={`/${f}`} target="_blank" rel="noopener noreferrer">
                    /{f}
                  </a>
                  <button
                    type="button"
                    className="ghost danger"
                    style={{ padding: '0 4px' }}
                    onClick={() => void run({ action: 'wechat-save', deleteVerifyFile: f })}
                  >
                    ×
                  </button>
                </span>
              ))}
            </div>
          )}

          <div style={{ marginTop: 12 }}>
            <button className="primary" disabled={busy}>
              保存微信登录配置
            </button>
          </div>
        </form>
      </div>

      {cred && (
        <div className="alert warning">
          <h3>仅本次显示客户端密钥</h3>
          <p>请保存到应用服务端秘密配置，不得放入前端、源码或聊天记录。</p>
          <label>
            Client ID
            <input readOnly value={cred.clientId} />
          </label>
          <label>
            Client Secret
            <input
              readOnly
              type="password"
              value={cred.clientSecret}
              onFocus={(e) => {
                e.currentTarget.type = 'text';
              }}
              onBlur={(e) => {
                e.currentTarget.type = 'password';
              }}
            />
          </label>
          <label>
            Callback
            <input readOnly value={cred.redirectUri} />
          </label>
          <button className="secondary" onClick={() => setCred(null)}>
            已安全保存，关闭
          </button>
        </div>
      )}

      <h3>手动登记应用客户端</h3>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          void run({ action: 'create', appId: f.get('appId'), trustedPath: f.get('trustedPath') === 'on' });
        }}
      >
        <label>
          已发布应用
          <select name="appId" required>
            <option value="">请选择</option>
            {data.apps
              .filter((a) => !data.clients.some((c) => c.appId === a.id))
              .map((a) => (
                <option value={a.id} key={a.id}>
                  {a.name} · {a.id}
                </option>
              ))}
          </select>
        </label>
        <label>
          <input type="checkbox" name="trustedPath" /> 如为同域名路径应用，我确认其代码和发行者完全可信
        </label>
        <button className="primary" disabled={busy}>
          创建客户端
        </button>
      </form>

      <h3>应用授权</h3>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void run({ action: 'grant', ...Object.fromEntries(new FormData(e.currentTarget)) });
        }}
      >
        <label>
          客户端
          <select name="clientId" required>
            <option value="">请选择</option>
            {data.clients.map((c) => (
              <option value={c.id} key={c.id}>
                {c.appId}
              </option>
            ))}
          </select>
        </label>
        <label>
          平台账号
          <select name="userId" required>
            <option value="">请选择</option>
            {data.users.map((u) => (
              <option value={u.id} key={u.id}>
                {u.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          应用角色
          <select name="role">
            <option value="member">普通成员</option>
            <option value="manager">应用管理员</option>
          </select>
        </label>
        <button className="primary" disabled={busy}>
          保存授权
        </button>
      </form>

      <h3>客户端与授权记录</h3>
      {data.clients.length === 0 && <p>暂无客户端</p>}
      {data.clients.map((c) => (
        <div key={c.id} className="panel section">
          <b>{c.appId}</b>
          <p style={{ overflowWrap: 'anywhere' }}>{c.callback}</p>
          <small>{c.id}</small>
          <p>
            <button
              className="secondary"
              disabled={busy}
              onClick={() => {
                if (confirm('轮换后原密钥和短期凭证将失效，确认继续？')) {
                  void run({ action: 'rotate', clientId: c.id });
                }
              }}
            >
              轮换密钥
            </button>{' '}
            <button
              className="ghost danger"
              disabled={busy}
              onClick={() => {
                if (confirm('删除客户端和全部应用授权？')) {
                  void run({ action: 'remove', clientId: c.id });
                }
              }}
            >
              删除
            </button>
          </p>
          {data.grants
            .filter((g) => g.clientId === c.id)
            .map((g) => (
              <div key={g.userId} className="app-row">
                <span className="grow">{data.users.find((u) => u.id === g.userId)?.name || '已移除账号'}</span>
                <span className="pill">{g.role === 'manager' ? '应用管理员' : '普通成员'}</span>
                <button
                  className="ghost danger"
                  disabled={busy}
                  onClick={() => void run({ action: 'revoke', clientId: c.id, userId: g.userId })}
                >
                  撤销
                </button>
              </div>
            ))}
        </div>
      ))}
    </section>
  );
}
