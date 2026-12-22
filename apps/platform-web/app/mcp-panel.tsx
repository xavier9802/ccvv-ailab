'use client';
import { useCallback, useEffect, useState } from 'react';

type McpScopes = {
  staticDeploy: boolean;
  staticAi: boolean;
  staticBaas: boolean;
  logs: boolean;
  nativeUpgrade: boolean;
};

type McpKeyItem = {
  id: string;
  name: string;
  prefix: string;
  scopes: McpScopes;
  defaultAccessMode: 'authenticated' | 'public';
  allowedApps: string[];
  createdAt: string;
  expiresAt: string;
  createdBy: string;
  lastUsedAt: string | null;
};

type McpAppOption = {
  id: string;
  slug: string;
  name: string;
  kind: string;
  status: string;
};

type McpKeysResponse = {
  enabled: boolean;
  mcpEndpoint: string;
  keys: McpKeyItem[];
  apps: McpAppOption[];
};

type IssuedKey = {
  key: McpKeyItem;
  token: string;
  mcpEndpoint: string;
};

const mcpErrors: Record<string, string> = {
  FORBIDDEN: '仅平台管理员可管理 Agent / MCP 接入密钥。',
  MCP_KEY_NAME_INVALID: '密钥名称不能为空，且长度不超过 60 个字符。',
  MCP_KEY_LIMIT: '已达到最大密钥数量上限（20 个），请先吊销不再使用的密钥。',
  MCP_KEY_NOT_FOUND: '未找到对应的 MCP 密钥。',
  ADMIN_HEADER_REQUIRED: '安全校验失败：请通过 OpenInfinite 管理后台页面操作。',
  ADMIN_REFERER_REQUIRED: '安全校验失败：来源页面必须是管理后台（/admin）。',
};

function fmtTime(iso: string | null) {
  if (!iso) return '从未使用';
  try {
    return new Date(iso).toLocaleString('zh-CN', { hour12: false });
  } catch {
    return iso;
  }
}

function buildWindowsPowerShellSetup(relConfigPath: string, endpoint: string, token: string) {
  return `$p="$env:USERPROFILE\\${relConfigPath}"; New-Item -ItemType Directory -Force (Split-Path $p)|Out-Null; $c=if(Test-Path $p){Get-Content $p -Raw|ConvertFrom-Json}else{[pscustomobject]@{}}; if(-not $c.mcpServers){$c|Add-Member -NotePropertyName mcpServers -NotePropertyValue ([pscustomobject]@{})}; $c.mcpServers|Add-Member -Force -NotePropertyName openinfinite -NotePropertyValue ([pscustomobject]@{url='${endpoint}';headers=[pscustomobject]@{Authorization='Bearer ${token}'}}); [IO.File]::WriteAllText($p,($c|ConvertTo-Json -Depth 10)+"\`n",[Text.UTF8Encoding]::new($false)); Write-Host "OpenInfinite MCP ready -> $p"`;
}

function buildUnixNodeSetup(pathParts: string[], endpoint: string, token: string) {
  const partsLiteral = pathParts.map((seg) => JSON.stringify(seg)).join(',');
  return `node -e 'const fs=require("fs"),path=require("path"),os=require("os"),p=path.join(os.homedir(),${partsLiteral});fs.mkdirSync(path.dirname(p),{recursive:true});const c=fs.existsSync(p)?JSON.parse(fs.readFileSync(p,"utf8")):{};c.mcpServers=c.mcpServers||{};c.mcpServers.openinfinite={url:process.argv[1],headers:{Authorization:"Bearer "+process.argv[2]}};fs.writeFileSync(p,JSON.stringify(c,null,2)+"\\n",{mode:0o600});console.log("OpenInfinite MCP ready ->",p)' '${endpoint}' '${token}'`;
}

export default function McpPanel() {
  const [data, setData] = useState<McpKeysResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [copiedId, setCopiedId] = useState('');

  const [name, setName] = useState('默认 AI Agent 密钥');
  const [ttlDays, setTtlDays] = useState(30);
  const [staticDeploy, setStaticDeploy] = useState(true);
  const [staticAi, setStaticAi] = useState(true);
  const [staticBaas, setStaticBaas] = useState(true);
  const [logs, setLogs] = useState(true);
  const [nativeUpgrade, setNativeUpgrade] = useState(false);
  const [defaultAccessMode, setDefaultAccessMode] = useState<'authenticated' | 'public'>('authenticated');
  const [selectedApps, setSelectedApps] = useState<string[]>([]);

  const [issued, setIssued] = useState<IssuedKey | null>(null);
  const [clientTab, setClientTab] = useState<'antigravity' | 'cursor' | 'claude' | 'json'>('antigravity');
  const [osTab, setOsTab] = useState<'windows' | 'unix'>('windows');

  const load = useCallback(async () => {
    setError('');
    try {
      const res = await fetch('/api/mcp/keys', {
        headers: { 'X-OpenInfinite-Admin': '1' },
        cache: 'no-store',
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        setError(mcpErrors[body?.error] || body?.error || `HTTP ${res.status}`);
      } else {
        setData(body as McpKeysResponse);
      }
    } catch {
      setError('无法连接平台接口，请稍后重试。');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const copyText = async (key: string, text: string) => {
    try {
      await navigator.clipboard?.writeText(text);
      setCopiedId(key);
      setTimeout(() => setCopiedId((cur) => (cur === key ? '' : cur)), 2000);
    } catch {
      setError('浏览器未授予剪贴板权限，请手动全选复制。');
    }
  };

  const createKey = async () => {
    setBusy(true);
    setError('');
    try {
      const res = await fetch('/api/mcp/keys', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-OpenInfinite-Admin': '1',
        },
        body: JSON.stringify({
          action: 'create',
          name: name.trim(),
          ttlDays,
          scopes: {
            staticDeploy,
            staticAi: staticDeploy && staticAi,
            staticBaas: staticDeploy && staticBaas,
            logs,
            nativeUpgrade,
          },
          defaultAccessMode,
          allowedApps: selectedApps,
        }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        setError(mcpErrors[body?.error] || body?.error || `HTTP ${res.status}`);
        return;
      }
      setIssued(body as IssuedKey);
      setName('');
      setSelectedApps([]);
      await load();
    } catch {
      setError('签发密钥失败，请检查网络连接。');
    } finally {
      setBusy(false);
    }
  };

  const revokeKey = async (item: McpKeyItem) => {
    if (!confirm(`确认立即吊销密钥「${item.name}」？吊销后所有使用该密钥的 AI 客户端将立即失效。`)) return;
    setBusy(true);
    setError('');
    try {
      const res = await fetch('/api/mcp/keys', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-OpenInfinite-Admin': '1',
        },
        body: JSON.stringify({ action: 'revoke', id: item.id }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        setError(mcpErrors[body?.error] || body?.error || `HTTP ${res.status}`);
        return;
      }
      if (issued?.key.id === item.id) setIssued(null);
      await load();
    } finally {
      setBusy(false);
    }
  };

  const toggleGlobal = async () => {
    if (!data) return;
    const nextDisabled = data.enabled;
    if (
      nextDisabled &&
      !confirm('确认立即暂停全平台远程 MCP 访问？暂停期间所有 Agent 密钥均会被拦截（503），可随时恢复。')
    ) {
      return;
    }
    setBusy(true);
    setError('');
    try {
      const res = await fetch('/api/mcp/keys', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-OpenInfinite-Admin': '1',
        },
        body: JSON.stringify({ action: 'toggle-global', disabled: nextDisabled }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        setError(mcpErrors[body?.error] || body?.error || `HTTP ${res.status}`);
        return;
      }
      await load();
    } finally {
      setBusy(false);
    }
  };

  const toggleAppFilter = (appId: string) => {
    setSelectedApps((prev) => (prev.includes(appId) ? prev.filter((x) => x !== appId) : [...prev, appId]));
  };

  const endpoint =
    issued?.mcpEndpoint ||
    data?.mcpEndpoint ||
    (typeof window !== 'undefined' ? `${window.location.origin}/api/mcp` : 'https://your-domain/api/mcp');

  const rawJsonSnippet = issued
    ? JSON.stringify(
        {
          mcpServers: {
            openinfinite: {
              url: endpoint,
              headers: {
                Authorization: `Bearer ${issued.token}`,
              },
            },
          },
        },
        null,
        2
      )
    : '';

  const claudeCmd = issued
    ? `claude mcp add --transport http openinfinite "${endpoint}" --header "Authorization: Bearer ${issued.token}"`
    : '';

  const antigravityCmd = issued
    ? osTab === 'windows'
      ? buildWindowsPowerShellSetup('.gemini\\config\\mcp_config.json', endpoint, issued.token)
      : buildUnixNodeSetup(['.gemini', 'config', 'mcp_config.json'], endpoint, issued.token)
    : '';

  const cursorCmd = issued
    ? osTab === 'windows'
      ? buildWindowsPowerShellSetup('.cursor\\mcp.json', endpoint, issued.token)
      : buildUnixNodeSetup(['.cursor', 'mcp.json'], endpoint, issued.token)
    : '';

  const activeSnippet =
    clientTab === 'antigravity'
      ? antigravityCmd
      : clientTab === 'cursor'
        ? cursorCmd
        : clientTab === 'claude'
          ? claudeCmd
          : rawJsonSnippet;

  return (
    <section className="panel section" style={{ marginBottom: 16 }}>
      <div className="sectionhead" style={{ flexWrap: 'wrap', gap: 10 }}>
        <div>
          <h2 style={{ marginBottom: 4 }}>
            远程 Agent / MCP 一键接入{' '}
            <span className="pill" style={{ marginLeft: 6 }}>
              {data?.enabled === false ? '已全局暂停' : 'Streamable HTTP · 零本地路径'}
            </span>
          </h2>
          <small className="muted">
            远程端点：<code>{endpoint}</code> · 配一次永久管理全部允许的应用，无需 clone 仓库，无需手动改本地脚本路径
          </small>
        </div>
        <button
          className={data?.enabled === false ? 'primary' : 'ghost danger'}
          type="button"
          disabled={busy || loading}
          onClick={() => void toggleGlobal()}
        >
          {data?.enabled === false ? '恢复远程 MCP 接入' : '紧急暂停全部 MCP'}
        </button>
      </div>

      {error && (
        <div className="alert danger" style={{ marginBottom: 12 }}>
          {error}
        </div>
      )}

      {data?.enabled === false && (
        <div className="alert warning" style={{ marginBottom: 12 }}>
          全平台远程 MCP 已处于熔断暂停状态，所有 <code>oi_mcp_*</code> 密钥的请求均会被服务端拒绝。
        </div>
      )}

      <div className="release-block" style={{ marginTop: 8 }}>
        <h3>1. 签发平台级限权 Agent 密钥</h3>
        <p className="muted" style={{ marginBottom: 10 }}>
          安全边界：MCP 密钥无法登录后台、无法读取大模型 API Key / 微信密钥、无法管理用户或卸载应用；所有写入操作均记录操作审计并受限流与容量保护。
        </p>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12 }}>
          <label>
            密钥名称
            <input
              value={name}
              maxLength={60}
              placeholder="例如：我的主力电脑 Antigravity"
              disabled={busy}
              onChange={(e) => setName(e.target.value)}
            />
          </label>
          <label>
            有效期
            <select value={ttlDays} disabled={busy} onChange={(e) => setTtlDays(Number(e.target.value))}>
              <option value={7}>7 天（短期测试）</option>
              <option value={30}>30 天（推荐）</option>
              <option value={90}>90 天</option>
              <option value={365}>365 天</option>
            </select>
          </label>
          <label>
            新建静态应用默认访问控制
            <select
              value={defaultAccessMode}
              disabled={busy || !staticDeploy}
              onChange={(e) => setDefaultAccessMode(e.target.value as 'authenticated' | 'public')}
            >
              <option value="authenticated">仅登录用户可访问（安全推荐）</option>
              <option value="public">公开访问（任何人可打开）</option>
            </select>
          </label>
        </div>

        <div style={{ display: 'grid', gap: 8, marginTop: 12 }}>
          <strong style={{ fontSize: 13 }}>权限范围（最小权限原则）</strong>
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 400 }}>
            <input
              type="checkbox"
              checked={staticDeploy}
              disabled={busy}
              onChange={(e) => setStaticDeploy(e.target.checked)}
            />
            允许新建与更新「零内存静态 AI 插件」（0 MiB 沙箱，禁止覆盖已有容器应用）
          </label>
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 400, marginLeft: 20 }}>
            <input
              type="checkbox"
              checked={staticDeploy && staticAi}
              disabled={busy || !staticDeploy}
              onChange={(e) => setStaticAi(e.target.checked)}
            />
            允许静态插件启用「同域浏览器 AI 网关」（大模型密钥仅保留在服务端）
          </label>
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 400, marginLeft: 20 }}>
            <input
              type="checkbox"
              checked={staticDeploy && staticBaas}
              disabled={busy || !staticDeploy}
              onChange={(e) => setStaticBaas(e.target.checked)}
            />
            允许静态插件启用「轻数据 / 轻文件存储」（严格按用户隔离，含配额保护）
          </label>
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 400 }}>
            <input type="checkbox" checked={logs} disabled={busy} onChange={(e) => setLogs(e.target.checked)} />
            允许查看应用健康探针与只读脱敏容器日志
          </label>
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 400 }}>
            <input
              type="checkbox"
              checked={nativeUpgrade}
              disabled={busy}
              onChange={(e) => setNativeUpgrade(e.target.checked)}
            />
            允许通过 CLI 升级已有 Next.js 容器应用（高权限，默认关闭；严禁新建容器与静默新增 DB/存储权限）
          </label>
        </div>

        {data && data.apps.length > 0 && (
          <details style={{ marginTop: 12 }}>
            <summary style={{ cursor: 'pointer', fontSize: 13, fontWeight: 600 }}>
              可选：限定可操作的应用白名单（当前未限定，选中 {selectedApps.length} 个）
            </summary>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 8 }}>
              {data.apps.map((a) => (
                <label
                  key={a.id}
                  className="pill"
                  style={{ display: 'inline-flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}
                >
                  <input
                    type="checkbox"
                    checked={selectedApps.includes(a.id)}
                    onChange={() => toggleAppFilter(a.id)}
                  />
                  {a.name} ({a.slug})
                </label>
              ))}
            </div>
          </details>
        )}

        <div className="row-actions" style={{ marginTop: 14 }}>
          <button
            className="primary"
            type="button"
            disabled={busy || !name.trim()}
            onClick={() => void createKey()}
          >
            {busy ? '生成中…' : '生成 MCP 密钥并获取一键配置'}
          </button>
        </div>
      </div>

      {issued && (
        <div className="alert warning" style={{ marginTop: 14 }}>
          <div className="sectionhead" style={{ marginBottom: 8 }}>
            <b>2. 一键完成客户端接入（密钥仅展示这一次，请立即执行或保存）</b>
            <button className="secondary" type="button" onClick={() => setIssued(null)}>
              我已完成接入，隐藏密钥
            </button>
          </div>
          <p style={{ marginBottom: 10, fontSize: 13 }}>
            以下安装命令全部为<strong>纯本地配置写入</strong>（不下载任何远程脚本），会自动保留你已有的其他 MCP Server 配置：
          </p>

          <div className="row-actions" style={{ gap: 6, flexWrap: 'wrap', marginBottom: 8 }}>
            {(
              [
                ['antigravity', 'Antigravity（一条命令）'],
                ['cursor', 'Cursor（一条命令）'],
                ['claude', 'Claude Code（原生命令）'],
                ['json', '通用 3 行 JSON'],
              ] as const
            ).map(([k, label]) => (
              <button
                key={k}
                type="button"
                className={clientTab === k ? 'primary' : 'secondary'}
                onClick={() => setClientTab(k)}
              >
                {label}
              </button>
            ))}
          </div>

          {(clientTab === 'antigravity' || clientTab === 'cursor') && (
            <div className="row-actions" style={{ gap: 6, marginBottom: 8 }}>
              <button
                type="button"
                className={osTab === 'windows' ? 'primary' : 'secondary'}
                onClick={() => setOsTab('windows')}
              >
                Windows PowerShell
              </button>
              <button
                type="button"
                className={osTab === 'unix' ? 'primary' : 'secondary'}
                onClick={() => setOsTab('unix')}
              >
                macOS / Linux
              </button>
            </div>
          )}

          <pre
            style={{
              margin: '8px 0',
              padding: 12,
              borderRadius: 8,
              background: 'rgba(15, 23, 42, 0.92)',
              color: '#e2e8f0',
              whiteSpace: 'pre-wrap',
              wordBreak: 'break-all',
              fontSize: 12,
            }}
          >
            {activeSnippet}
          </pre>

          <div className="row-actions" style={{ gap: 8, flexWrap: 'wrap' }}>
            <button
              className="primary"
              type="button"
              onClick={() => void copyText(clientTab, activeSnippet)}
            >
              {copiedId === clientTab ? '已复制到剪贴板' : '一键复制'}
            </button>
            <button
              className="secondary"
              type="button"
              onClick={() => void copyText('token', issued.token)}
            >
              {copiedId === 'token' ? '已复制密钥' : '仅复制密钥'}
            </button>
          </div>
          <small style={{ display: 'block', marginTop: 8 }}>
            配置完成后重启/刷新客户端 MCP 列表，即可直接用自然语言让 AI 调用{' '}
            <code>openinfinite_deploy_static</code>、<code>openinfinite_list_apps</code>、
            <code>openinfinite_status</code> 与 <code>openinfinite_logs</code>。
          </small>
        </div>
      )}

      <div className="release-block" style={{ marginTop: 14, marginBottom: 0 }}>
        <h3>已签发的 MCP 密钥（{data?.keys.length ?? 0} / 20）</h3>
        {loading ? (
          <p className="muted">加载中…</p>
        ) : data && data.keys.length > 0 ? (
          <div style={{ display: 'grid', gap: 8, marginTop: 8 }}>
            {data.keys.map((k) => (
              <div className="app-row" key={k.id} style={{ flexWrap: 'wrap', gap: 10 }}>
                <div className="grow">
                  <b>{k.name}</b>{' '}
                  <code style={{ fontSize: 12 }}>{k.prefix}</code>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 4 }}>
                    {k.scopes.staticDeploy && <span className="pill">静态直发</span>}
                    {k.scopes.staticAi && <span className="pill">AI 网关</span>}
                    {k.scopes.staticBaas && <span className="pill">轻数据/文件</span>}
                    {k.scopes.logs && <span className="pill">脱敏日志</span>}
                    {k.scopes.nativeUpgrade && <span className="pill">容器升级</span>}
                    <span className="pill">
                      默认：{k.defaultAccessMode === 'authenticated' ? '需登录' : '公开'}
                    </span>
                    {k.allowedApps.length > 0 && (
                      <span className="pill">仅限 {k.allowedApps.length} 个应用</span>
                    )}
                  </div>
                  <small className="muted" style={{ display: 'block', marginTop: 4 }}>
                    签发人：{k.createdBy} · 最近使用：{fmtTime(k.lastUsedAt)} · 到期：{fmtTime(k.expiresAt)}
                  </small>
                </div>
                <button
                  className="ghost danger"
                  type="button"
                  disabled={busy}
                  onClick={() => void revokeKey(k)}
                >
                  吊销
                </button>
              </div>
            ))}
          </div>
        ) : (
          <p className="muted" style={{ marginTop: 6 }}>
            尚未签发平台级 MCP 密钥。点击上方按钮生成后，一条命令即可接入 Antigravity / Cursor / Claude Code。
          </p>
        )}
      </div>
    </section>
  );
}
