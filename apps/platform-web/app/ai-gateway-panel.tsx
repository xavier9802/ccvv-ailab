'use client';
import { useEffect, useState } from 'react';

type Provider = {
  id: string;
  name: string;
  baseUrl: string;
  models: string[];
  enabled: boolean;
  priority: number;
  hasApiKey: boolean;
  apiKeyHint?: string;
  secretStatus?: 'ok' | 'reencrypt_recommended' | 'decrypt_failed' | 'missing';
};

type AliasTarget = {
  providerId: string;
  model: string;
  fallbackProviderId?: string;
  fallbackModel?: string;
};

type ClientRow = {
  appId: string;
  appName: string;
  appKind?: string;
  mode?: 'browser' | 'container';
  appStatus: string;
  enabled: boolean;
  dailyRequestLimit: number | null;
  dailyTokenLimit: number | null;
  todayUsage: { requests: number; promptTokens: number; completionTokens: number; errors: number };
};

type GatewayData = {
  enabled: boolean;
  globalDailyRequestLimit: number;
  globalDailyTokenLimit: number;
  aliases: Record<string, AliasTarget>;
  providers: Provider[];
  keyHealth?: {
    hasDedicatedKey: boolean;
    hasPreviousKey: boolean;
    brokenCount: number;
    reencryptCount: number;
  };
  clients: ClientRow[];
  todaySummary: { date: string; requests: number; tokens: number; errors: number };
  rotatePendingAppId: string | null;
};

const AI_ERROR_MESSAGES: Record<string, string> = {
  AI_SECRET_DECRYPT_FAILED:
    'API Key 解密失败（通常是宿主机加密密钥已变更或密文失效）：请点击该服务商右侧「编辑」重新粘贴 API Key 并保存，或在 .env 中配置 NP_SESSION_SECRET_PREVIOUS 兼容旧密钥。',
  SECRET_CORRUPT: '密文格式损坏，请点击「编辑」重新填入 API Key 并保存。',
  AI_GATEWAY_ERROR: 'AI 网关发生内部异常，请刷新重试或查看 core 容器日志。',
  AI_GATEWAY_UNAVAILABLE: 'AI 网关暂时不可用，请稍后重试。',
  AI_PROVIDER_URL_INVALID: 'Base URL 格式无效（生产环境需以 https:// 开头，且不可包含查询参数）。',
  AI_PROVIDER_MODELS_REQUIRED: '请至少填写一个模型名称。',
  AI_PROVIDER_KEY_REQUIRED: '新增服务商时必须填写 API Key。',
  AI_PROVIDER_NOT_FOUND: '未找到对应的模型服务商，请刷新列表。',
  AI_MODEL_UNAVAILABLE: '当前没有可用的上游模型，请检查服务商是否启用且密钥有效。',
  ORIGIN_REJECTED: '请求来源校验未通过，请确认访问域名与平台配置一致后刷新重试。',
  FORBIDDEN: '管理员会话已过期，请刷新页面重新登录。',
};

function formatAiError(code: string) {
  const clean = String(code || '').trim();
  return AI_ERROR_MESSAGES[clean] ? `${AI_ERROR_MESSAGES[clean]} (${clean})` : clean || '操作失败';
}

const ALIAS_LABELS: [string, string][] = [
  ['default', '默认对话模型 (default)'],
  ['fast', '快速轻量模型 (fast)'],
  ['strong', '深度推理模型 (strong)'],
  ['embedding', '向量检索模型 (embedding)'],
];

export default function AiGatewayPanel() {
  const [data, setData] = useState<GatewayData | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [pName, setPName] = useState('');
  const [pUrl, setPUrl] = useState('https://api.deepseek.com/v1');
  const [pKey, setPKey] = useState('');
  const [pModels, setPModels] = useState('deepseek-chat, deepseek-reasoner');
  const [pPriority, setPPriority] = useState('100');
  const [reqLimit, setReqLimit] = useState('2000');
  const [tokLimit, setTokLimit] = useState('2000000');
  const [aliases, setAliases] = useState<Record<string, AliasTarget>>({});
  const [testResult, setTestResult] = useState<Record<string, string>>({});

  async function load() {
    const r = await fetch('/api/ai/admin', { cache: 'no-store' });
    const j = await r.json();
    if (!r.ok) throw Error(j.error || '读取 AI 网关配置失败');
    const g = j as GatewayData;
    setData(g);
    setReqLimit(String(g.globalDailyRequestLimit ?? 2000));
    setTokLimit(String(g.globalDailyTokenLimit ?? 2000000));
    setAliases(g.aliases ?? {});
  }

  useEffect(() => {
    void load().catch((e) => setError((e as Error).message));
  }, []);

  async function post(payload: Record<string, unknown>, msg = '已保存') {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const r = await fetch('/api/ai/admin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const j = await r.json();
      if (!r.ok) throw Error(j.error || '操作失败');
      if (j.providers) {
        const g = j as GatewayData;
        setData(g);
        setAliases(g.aliases ?? {});
      }
      setNotice(msg);
      return { ok: true as const, data: j };
    } catch (e) {
      const code = e instanceof Error ? e.message : '操作失败';
      setError(formatAiError(code));
      return { ok: false as const, error: code };
    } finally {
      setBusy(false);
    }
  }

  function startEdit(p?: Provider) {
    if (!p) {
      setEditingId(null);
      setPName('');
      setPUrl('https://api.deepseek.com/v1');
      setPKey('');
      setPModels('deepseek-chat, deepseek-reasoner');
      setPPriority('100');
      return;
    }
    setEditingId(p.id);
    setPName(p.name);
    setPUrl(p.baseUrl);
    setPKey('');
    setPModels(p.models.join(', '));
    setPPriority(String(p.priority ?? 100));
  }

  async function testProvider(id: string) {
    setTestResult((prev) => ({ ...prev, [id]: '测试中…' }));
    const res = await post({ action: 'test-provider', id }, '已完成连通性测试');
    if (res.ok) {
      const payload = res.data;
      setTestResult((prev) => ({
        ...prev,
        [id]: payload.ok
          ? `连接成功（HTTP ${payload.status} · ${payload.latencyMs}ms${payload.sampleModels?.length ? ` · 探测到 ${payload.sampleModels.length} 个模型` : ''}）`
          : `连接失败（${payload.error ? formatAiError(payload.error) : `HTTP ${payload.status}`}${payload.latencyMs ? ` · ${payload.latencyMs}ms` : ''}）`,
      }));
    } else {
      setTestResult((prev) => ({
        ...prev,
        [id]: `测试失败（${formatAiError(res.error)}）`,
      }));
    }
  }

  const allModels = (data?.providers ?? []).flatMap((p) => p.models.map((m) => ({ providerId: p.id, providerName: p.name, model: m })));

  return (
    <section className="panel section">
      <div className="sectionhead" style={{ flexWrap: 'wrap', gap: 10 }}>
        <div>
          <h2>统一 AI 大模型网关</h2>
          <p>
            在平台配置一次 OpenAI 兼容大模型，所有声明 <code>capabilities.ai: true</code> 的插件即可直接通过内部网关调用；真实 API Key 加密保存于平台，永不进入插件容器。
          </p>
        </div>
        <div className="row-actions" style={{ gap: 8 }}>
          <button
            className={data?.enabled ? 'secondary' : 'primary'}
            disabled={busy || !data}
            onClick={() => void post({ action: 'save-config', enabled: !data?.enabled }, data?.enabled ? '已暂停统一 AI 网关' : '已启用统一 AI 网关')}
          >
            {data?.enabled ? '暂停网关' : '启用网关'}
          </button>
          <button className="secondary" disabled={busy} onClick={() => void load().catch((e) => setError((e as Error).message))}>
            刷新
          </button>
        </div>
      </div>

      {error && (
        <div className="alert error" role="alert">
          {error}
        </div>
      )}
      {notice && <div className="alert">{notice}</div>}

      {data?.keyHealth && data.keyHealth.brokenCount > 0 && (
        <div className="alert error" role="alert">
          检测到 <b>{data.keyHealth.brokenCount}</b> 个模型服务商的 API Key 无法使用当前宿主机密钥解密（通常因更换 <code>NP_SESSION_SECRET</code> 或跨机迁移导致）。请点击下方对应服务商的「重新配置 Key」重新保存，或在宿主机 <code>.env</code> 中补充 <code>NP_SESSION_SECRET_PREVIOUS</code> 兼容旧密钥。
        </div>
      )}

      {data?.keyHealth && data.keyHealth.reencryptCount > 0 && (
        <div className="alert" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
          <span>
            当前有 <b>{data.keyHealth.reencryptCount}</b> 份密文正在通过兼容/旧版格式解密运行（业务不受影响）。建议一键迁移重加密至当前主密钥。
          </span>
          <button
            className="primary"
            disabled={busy}
            onClick={() => void post({ action: 'reencrypt-secrets' }, '已完成密文迁移至当前主密钥')}
          >
            一键迁移至当前主密钥
          </button>
        </div>
      )}

      {data && (
        <div className="stats" style={{ marginBottom: 16 }}>
          <div className="panel stat">
            <span className="muted">网关状态</span>
            <strong>{data.enabled ? '已启用' : '未启用'}</strong>
          </div>
          <div className="panel stat">
            <span className="muted">今日调用次数</span>
            <strong>
              {data.todaySummary.requests} / {data.globalDailyRequestLimit || '不限'}
            </strong>
          </div>
          <div className="panel stat">
            <span className="muted">今日 Token 消耗</span>
            <strong>{data.todaySummary.tokens.toLocaleString()}</strong>
          </div>
          <div className="panel stat">
            <span className="muted">已接入插件</span>
            <strong>{data.clients.length}</strong>
          </div>
        </div>
      )}

      <div className="release-block">
        <h3>{editingId ? '编辑模型服务商' : '添加模型服务商（OpenAI 兼容）'}</h3>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void post(
              {
                action: 'save-provider',
                ...(editingId ? { id: editingId } : {}),
                name: pName,
                baseUrl: pUrl,
                apiKey: pKey,
                models: pModels,
                priority: Number.parseInt(pPriority, 10) || 100,
              },
              editingId ? '服务商配置已更新' : '服务商已添加'
            ).then((res) => {
              if (res.ok) startEdit(undefined);
            });
          }}
        >
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12 }}>
            <label>
              服务商名称
              <input required placeholder="如 DeepSeek / 通义千问 / OpenRouter" value={pName} onChange={(e) => setPName(e.target.value)} />
            </label>
            <label>
              Base URL（不含 /chat/completions）
              <input required placeholder="https://api.deepseek.com/v1" value={pUrl} onChange={(e) => setPUrl(e.target.value)} />
            </label>
            <label>
              API Key {editingId ? '（留空则保留原密钥）' : '（加密存储）'}
              <input type="password" required={!editingId} placeholder="sk-..." value={pKey} onChange={(e) => setPKey(e.target.value)} />
            </label>
            <label>
              模型列表（逗号分隔）
              <input required placeholder="deepseek-chat, deepseek-reasoner" value={pModels} onChange={(e) => setPModels(e.target.value)} />
            </label>
            <label>
              优先级（越小越优先）
              <input type="number" min={1} max={999} value={pPriority} onChange={(e) => setPPriority(e.target.value)} />
            </label>
          </div>
          <div className="row-actions" style={{ marginTop: 10, gap: 8 }}>
            <button className="primary" disabled={busy}>
              {editingId ? '保存修改' : '添加服务商'}
            </button>
            {editingId && (
              <button type="button" className="secondary" onClick={() => startEdit(undefined)}>
                取消编辑
              </button>
            )}
          </div>
        </form>

        {(data?.providers ?? []).length > 0 && (
          <div style={{ marginTop: 14 }}>
            {data!.providers.map((p) => (
              <div className="app-row" key={p.id}>
                <div className="grow">
                  <b>
                    {p.name} <span className="pill">{p.enabled ? '启用' : '停用'}</span>
                    {p.secretStatus === 'decrypt_failed' && (
                      <span className="pill" style={{ background: '#fee2e2', color: '#991b1b', marginLeft: 6 }}>
                        密钥不可用，需重新填写
                      </span>
                    )}
                    {p.secretStatus === 'reencrypt_recommended' && (
                      <span className="pill" style={{ background: '#fef3c7', color: '#92400e', marginLeft: 6 }}>
                        兼容密钥运行中
                      </span>
                    )}
                  </b>
                  <small>
                    {p.baseUrl} · 密钥：{p.apiKeyHint || '已配置'} · 模型：{p.models.join(', ')}
                  </small>
                  {testResult[p.id] && <small style={{ display: 'block', marginTop: 4 }}>{testResult[p.id]}</small>}
                </div>
                <div className="row-actions" style={{ gap: 6 }}>
                  <button className="secondary" disabled={busy} onClick={() => void testProvider(p.id)}>
                    测试连通
                  </button>
                  <button
                    className={p.secretStatus === 'decrypt_failed' ? 'primary' : 'secondary'}
                    disabled={busy}
                    onClick={() => startEdit(p)}
                  >
                    {p.secretStatus === 'decrypt_failed' ? '重新配置 Key' : '编辑'}
                  </button>
                  <button
                    className="ghost danger"
                    disabled={busy}
                    onClick={() => {
                      if (confirm(`确认删除服务商「${p.name}」？`)) {
                        void post({ action: 'delete-provider', id: p.id }, '已删除服务商');
                      }
                    }}
                  >
                    删除
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="release-block">
        <h3>场景别名路由与全站每日预算</h3>
        <p>插件代码只需传入 <code>model: &quot;default&quot;</code> 或 <code>&quot;fast&quot;</code>，后台随时切换底层模型并自动主备降级。</p>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void post(
              {
                action: 'save-config',
                globalDailyRequestLimit: Number.parseInt(reqLimit, 10) || 0,
                globalDailyTokenLimit: Number.parseInt(tokLimit, 10) || 0,
                aliases,
              },
              '路由与预算配置已保存'
            );
          }}
        >
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12 }}>
            <label>
              全站每日调用次数上限（0=不限）
              <input type="number" min={0} value={reqLimit} onChange={(e) => setReqLimit(e.target.value)} />
            </label>
            <label>
              全站每日 Token 上限（0=不限）
              <input type="number" min={0} step={10000} value={tokLimit} onChange={(e) => setTokLimit(e.target.value)} />
            </label>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 12, marginTop: 12 }}>
            {ALIAS_LABELS.map(([key, label]) => {
              const cur = aliases[key];
              const curVal = cur ? `${cur.providerId}::${cur.model}` : '';
              const fbVal = cur?.fallbackProviderId && cur?.fallbackModel ? `${cur.fallbackProviderId}::${cur.fallbackModel}` : '';
              return (
                <div className="release-block" key={key} style={{ margin: 0 }}>
                  <label>
                    {label} · 主模型
                    <select
                      value={curVal}
                      onChange={(e) => {
                        const v = e.target.value;
                        setAliases((prev) => {
                          const next = { ...prev };
                          if (!v) {
                            delete next[key];
                          } else {
                            const [providerId, ...rest] = v.split('::');
                            next[key] = { ...(next[key] || {}), providerId, model: rest.join('::') };
                          }
                          return next;
                        });
                      }}
                    >
                      <option value="">（未绑定）</option>
                      {allModels.map((opt) => (
                        <option key={`${opt.providerId}::${opt.model}`} value={`${opt.providerId}::${opt.model}`}>
                          {opt.providerName} · {opt.model}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    备用降级模型（可选）
                    <select
                      value={fbVal}
                      disabled={!cur}
                      onChange={(e) => {
                        const v = e.target.value;
                        setAliases((prev) => {
                          const next = { ...prev };
                          if (!next[key]) return next;
                          if (!v) {
                            const { fallbackProviderId, fallbackModel, ...rest } = next[key];
                            next[key] = rest;
                          } else {
                            const [fallbackProviderId, ...rest] = v.split('::');
                            next[key] = { ...next[key], fallbackProviderId, fallbackModel: rest.join('::') };
                          }
                          return next;
                        });
                      }}
                    >
                      <option value="">（无备用）</option>
                      {allModels.map((opt) => (
                        <option key={`fb-${opt.providerId}::${opt.model}`} value={`${opt.providerId}::${opt.model}`}>
                          {opt.providerName} · {opt.model}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
              );
            })}
          </div>
          <div style={{ marginTop: 12 }}>
            <button className="primary" disabled={busy}>
              保存路由与预算
            </button>
          </div>
        </form>
      </div>

      <div className="release-block">
        <h3>已接入统一 AI 网关的插件</h3>
        {data?.clients.length ? (
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>插件</th>
                  <th>状态</th>
                  <th>今日调用 / Tokens</th>
                  <th>操作</th>
                </tr>
              </thead>
              <tbody>
                {data.clients.map((c) => (
                  <tr key={c.appId}>
                    <td>
                      <b>{c.appName}</b>
                      {c.mode === 'browser' && (
                        <span className="pill" style={{ marginLeft: 6 }}>
                          零内存静态 · 会话代理
                        </span>
                      )}
                      <small style={{ display: 'block' }}>{c.appId}</small>
                    </td>
                    <td>
                      <span className="pill">{c.enabled ? '允许调用' : '已熔断'}</span>
                    </td>
                    <td>
                      {c.todayUsage.requests} 次 · {(c.todayUsage.promptTokens + c.todayUsage.completionTokens).toLocaleString()} tokens
                    </td>
                    <td>
                      <div className="row-actions" style={{ gap: 6 }}>
                        <button
                          className="secondary"
                          disabled={busy}
                          onClick={() =>
                            void post(
                              { action: 'update-client', appId: c.appId, enabled: !c.enabled },
                              c.enabled ? '已暂停该插件 AI 调用' : '已恢复该插件 AI 调用'
                            )
                          }
                        >
                          {c.enabled ? '熔断' : '恢复'}
                        </button>
                        {c.mode !== 'browser' && (
                          <button
                            className="secondary"
                            disabled={busy || data.rotatePendingAppId === c.appId}
                            onClick={() => {
                              if (confirm(`轮换「${c.appName}」的 AI 网关令牌？将更新容器只读凭据文件。`)) {
                                void post({ action: 'rotate-client', appId: c.appId }, '已提交令牌轮换任务');
                              }
                            }}
                          >
                            {data.rotatePendingAppId === c.appId ? '轮换中…' : '轮换令牌'}
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="muted">尚无声明 <code>capabilities.ai: true</code> 的已安装插件。</p>
        )}
      </div>
    </section>
  );
}
