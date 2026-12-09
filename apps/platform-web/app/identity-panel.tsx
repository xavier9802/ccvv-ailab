'use client';
import { useEffect, useState } from 'react';

type Client = { id: string; appId: string; callback: string; trustedPath: boolean };
type Grant = { clientId: string; userId: string; role: string };
type Data = {
  clients: Client[];
  grants: Grant[];
  apps: { id: string; name: string }[];
  users: { id: string; name: string }[];
};
type Credential = { clientId: string; clientSecret: string; redirectUri: string };

export default function IdentityPanel() {
  const [data, setData] = useState<Data>({ clients: [], grants: [], apps: [], users: [] });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [cred, setCred] = useState<Credential | null>(null);

  const load = async () => {
    const r = await fetch('/api/identity/admin', { cache: 'no-store' });
    if (!r.ok) throw Error('读取身份配置失败');
    setData(await r.json());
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
