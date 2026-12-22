'use client';
import { useEffect, useState, useRef, type ReactNode } from 'react';
import FleetPanel from './fleet-panel';
import MarketplacePanel from './marketplace-panel';
import IdentityPanel from './identity-panel';
import AiGatewayPanel from './ai-gateway-panel';
import InstallerPanel, { type ConsoleApp, type ConsoleManifest } from './installer-panel';
import McpPanel from './mcp-panel';
import UpdatePanel from './update-panel';
import ReleaseCenterPanel from './release-center-panel';
import { readUpdateResponse } from '../lib/update-response.mjs';
import { adminEntry } from '../../../packages/contracts/routing.mjs';
import { PLATFORM_VERSION } from '../../../packages/contracts/version.mjs';

type Manifest = ConsoleManifest;
type Job = {
  id: string;
  appId: string;
  version: string;
  operation: string;
  status: string;
  error?: string;
  createdAt: string;
};
type App = ConsoleApp;
type User = { id: string; name: string; role: string };
type Audit = { id: string; actor: string; action: string; target: string; createdAt: string };
type Data = {
  managedEnabled?: boolean;
  jobs?: Job[];
  user: User | null;
  apps: App[];
  publicApps?: App[];
  users?: User[];
  audit?: Audit[];
};
type DeletePlan = {
  appId: string;
  name: string;
  willUnpublish: boolean;
  blockers: { code: string; message: string }[];
  cleanup: {
    releaseVersions: number;
    configEntries: number;
    deploymentJobs: number;
    installerHistoryEntries: number;
  };
  sharedImageReferences: number;
};

const groups = ['办公效率', '知识管理', '内容运营', '开发工具', '其他'];

const primaryMenu: [string, string, string][] = [
  ['overview', '工作台', 'dashboard'],
  ['apps', '应用管理', 'boxes'],
  ['marketplace', '应用市场', 'layers'],
  ['ai', 'AI 大模型网关', 'activity'],
  ['users', '用户与权限', 'users'],
  ['identity', '统一身份认证', 'shield'],
  ['audit', '操作审计', 'list'],
  ['developer', 'MCP 与开发', 'code'],
  ['updates', '系统更新', 'activity'],
  ['settings', '系统设置', 'settings'],
];

const advancedMenu: [string, string, string][] = [
  ['releases', '旧发行中心', 'layers'],
  ['instances', '接入实例', 'boxes'],
  ['fleet', '节点管理', 'activity'],
  ['routing', '应用分发', 'external'],
  ['tasks', '旧部署任务', 'activity'],
];

const visibilityLabels: Record<string, string> = {
  public: '公开（门户所有人可见）',
  authenticated: '仅登录用户可见',
  managers: '仅管理员可见',
};

type HostResources = {
  limit: {
    containers: number;
    memoryMiB: number;
    cpu: number;
    profile?: string;
    profileLabel?: string;
  };
  reserved: { containers: number; memoryMiB: number; cpu: number };
  active?: { containers: number; memoryMiB: number; cpu: number };
  running: number;
  static: number;
  diskFreeBytes: number;
  diskTotalBytes?: number | null;
  hostMemory?: { memTotalMiB: number | null; memAvailableMiB: number } | null;
};

type AuditPageState = {
  items: Audit[];
  total: number;
  limit: number;
  offset: number;
};

const paths: Record<string, ReactNode> = {
  dashboard: (
    <>
      <rect x="3" y="3" width="7" height="7" rx="1" />
      <rect x="14" y="3" width="7" height="7" rx="1" />
      <rect x="3" y="14" width="7" height="7" rx="1" />
      <rect x="14" y="14" width="7" height="7" rx="1" />
    </>
  ),
  boxes: <path d="m12 3 9 5-9 5-9-5 9-5Z M3 8v9l9 5 9-5V8 M12 13v9" />,
  layers: <path d="m12 3 9 5-9 5-9-5 9-5Z M3 12l9 5 9-5 M3 16l9 5 9-5" />,
  activity: <path d="M3 12h4l3-7 4 14 3-7h4" />,
  users: (
    <>
      <circle cx="9" cy="8" r="3" />
      <path d="M3 21v-3a6 6 0 0 1 12 0v3 M16 5a3 3 0 0 1 0 6 M18 14a5 5 0 0 1 3 5v2" />
    </>
  ),
  list: <path d="M8 6h13 M8 12h13 M8 18h13 M3 6h1 M3 12h1 M3 18h1" />,
  code: <path d="m8 6-6 6 6 6m8-12 6 6-6 6m-3-15-2 18" />,
  settings: (
    <>
      <circle cx="12" cy="12" r="3" />
      <path d="M12 2v3m0 14v3M2 12h3m14 0h3M5 5l2 2m10 10 2 2M5 19l2-2M17 7l2-2" />
    </>
  ),
  search: (
    <>
      <circle cx="10" cy="10" r="6" />
      <path d="m15 15 5 5" />
    </>
  ),
  arrow: <path d="M5 12h14m-6-6 6 6-6 6" />,
  plus: <path d="M12 5v14M5 12h14" />,
  shield: <path d="M12 3 4 6v6c0 5 8 9 8 9s8-4 8-9V6l-8-3Zm-4 9 3 3 5-6" />,
  external: <path d="M14 3h7v7m0-7L10 14M11 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-6" />,
  close: <path d="m6 6 12 12M6 18 18 6" />,
};

function Icon({ name, size = 18 }: { name: string; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {paths[name] || paths.boxes}
    </svg>
  );
}

function Empty({ children }: { children: ReactNode }) {
  return (
    <div className="empty">
      <span className="app-icon">
        <Icon name="boxes" size={25} />
      </span>
      {children}
    </div>
  );
}

const fmt = (v: string) => new Date(v).toLocaleString('zh-CN', { hour12: false });

const errors: Record<string, string> = {
  PLATFORM_MAINTENANCE: '平台正在升级，暂时停止写入，请稍后重试。',
  SERVICE_UNAVAILABLE: '服务暂不可用，请检查 PostgreSQL 连接和数据库初始化。',
  STORAGE_NOT_CONFIGURED: '尚未配置数据存储。请按部署说明初始化。',
  AUTH_NOT_CONFIGURED: '尚未配置管理员和会话密钥。',
  LOGIN_FAILED_OR_RATE_LIMITED: '账号或密码错误，或尝试次数过多。',
  FORBIDDEN: '当前账号没有此操作权限。',
  APP_EXISTS: '应用已经登记。',
  RELEASE_CONFLICT: '发行版本已存在或应用 ID 不匹配。',
  HTTPS_REQUIRED: '请输入有效的 HTTPS 地址。',
  ADMIN_PATH_INVALID: '管理后台路径格式无效：托管插件须为相对路径（如 /manage），外部应用支持相对路径或 HTTPS 地址。',
  APP_ICON_INVALID: '应用图标格式无效：支持内置图标名（如 compass）、简短 Emoji（如 🧭）或相对图片路径（如 /icon.svg）。',
  APP_VISIBILITY_INVALID: '应用可见范围无效，请选择公开、仅登录用户或仅管理员。',
  ORIGIN_REJECTED: '访问域名与配置不一致，请检查 NP_PUBLIC_ORIGIN。',
  APP_INSTALLER_RESOURCE_REMAINS: '请先在应用管理中卸载该托管插件的容器资源。',
  APP_MANAGED_RESOURCE_REMAINS: '请先清理旧版受管容器资源。',
  APP_ROUTE_NOT_RELEASED: '请先释放旧网关路由记录后再永久删除。',
  APP_JOBS_ACTIVE: '该应用仍有未完成或待人工对账的部署任务。',
  APP_INSTALLER_JOB_ACTIVE: '该应用仍有未完成或待人工对账的安装任务。',
  APP_DELETE_CONFIRMATION_REQUIRED: '请输入完全一致的应用标识以确认永久删除。',
};

export type ConsoleInitialData = Data;

export default function Console({
  initialData = null,
  initialError = '',
}: {
  initialData?: Data | null;
  initialError?: string;
} = {}) {
  const [data, setData] = useState<Data | null>(initialData);
  const [authLoading, setAuthLoading] = useState(!initialData && !initialError);
  const [page, setPage] = useState('overview');
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [modal, setModal] = useState('');
  const [selected, setSelected] = useState<App | null>(null);
  const [error, setError] = useState(initialError ? errors[initialError] || initialError : '');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [mobile, setMobile] = useState(false);
  const [imported, setImported] = useState<Manifest | null>(null);
  const [raw, setRaw] = useState('');
  const [form, setForm] = useState({
    name: '',
    description: '',
    category: '其他',
    url: '',
    version: '1.0.0',
    adminPath: '',
    icon: '',
    visibility: 'public',
  });
  const [hostResources, setHostResources] = useState<HostResources | null>(null);
  const [auditQuery, setAuditQuery] = useState('');
  const [auditAction, setAuditAction] = useState('');
  const [auditPage, setAuditPage] = useState<AuditPageState | null>(null);
  const [auditLoading, setAuditLoading] = useState(false);
  const [cfg, setCfg] = useState<Record<string, string | boolean | number>>({});
  const file = useRef<HTMLInputElement>(null);
  const [routeService, setRouteService] = useState<Record<string, string>>({});
  const [deletePlan, setDeletePlan] = useState<DeletePlan | null>(null);
  const [deleteConfirm, setDeleteConfirm] = useState('');
  const [hydrated, setHydrated] = useState(false);
  const [installedVersion, setInstalledVersion] = useState('');

  useEffect(() => {
    setHydrated(true);
    if (typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('advanced') === '1') {
      setShowAdvanced(true);
    }
  }, []);

  const adminId = data?.user?.role === 'admin' ? data.user.id : null;
  useEffect(() => {
    let active = true;
    setInstalledVersion('');
    if (adminId) {
      void fetch('/api/updates', { cache: 'no-store' })
        .then(readUpdateResponse)
        .then((j) => {
          if (active && typeof j.version === 'string') setInstalledVersion(j.version);
        })
        .catch(() => {});
      void fetch('/api/installer', { cache: 'no-store' })
        .then((r) => (r.ok ? r.json() : null))
        .then((j) => {
          if (active && j?.resources) setHostResources(j.resources as HostResources);
        })
        .catch(() => {});
    }
    return () => {
      active = false;
    };
  }, [adminId]);

  async function loadAuditPage(offset = 0, q = auditQuery, action = auditAction) {
    setAuditLoading(true);
    try {
      const params = new URLSearchParams({ auditOnly: '1', limit: '30', offset: String(offset) });
      if (q.trim()) params.set('q', q.trim());
      if (action.trim()) params.set('action', action.trim());
      const r = await fetch(`/api/platform?${params.toString()}`, { cache: 'no-store' });
      const j = await r.json();
      if (r.ok && j.auditPage) setAuditPage(j.auditPage as AuditPageState);
    } finally {
      setAuditLoading(false);
    }
  }

  useEffect(() => {
    if (adminId && page === 'audit') {
      void loadAuditPage(0, auditQuery, auditAction);
    }
  }, [adminId, page]);

  async function load() {
    const r = await fetch('/api/platform', { cache: 'no-store' });
    const j = await r.json();
    if (!r.ok) throw Error(j.error);
    setData(j);
    return j as Data;
  }

  useEffect(() => {
    if (initialData || initialError) {
      setAuthLoading(false);
      return;
    }
    load()
      .catch((e) => setError(errors[e.message] || e.message))
      .finally(() => setAuthLoading(false));
  }, [initialData, initialError]);

  async function call(action: string, input: object = {}) {
    const r = await fetch('/api/platform', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, input }),
    });
    const j = await r.json();
    if (!r.ok) throw Error(j.error);
    return j;
  }

  async function run(action: string, input: object = {}, close = true) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await call(action, input);
      await load();
      if (action === 'app-hard-delete') {
        setDeletePlan(null);
        setDeleteConfirm('');
      }
      if (close) setModal('');
      setNotice(action === 'logout' ? '已退出登录' : '操作成功');
    } catch (e) {
      const m = (e as Error).message;
      setError(errors[m] || m);
    } finally {
      setBusy(false);
    }
  }

  function openApp(a?: App) {
    setError('');
    setImported(null);
    setRaw('');
    setSelected(a || null);
    setForm(
      a
        ? {
            name: a.name,
            description: a.description,
            category: a.category,
            url: a.url,
            version: a.version,
            adminPath: a.adminPath || a.installer?.adminPath || '',
            icon: a.icon || a.installer?.icon || '',
            visibility: a.visibility || 'public',
          }
        : {
            name: '',
            description: '',
            category: '其他',
            url: '',
            version: '1.0.0',
            adminPath: '',
            icon: '',
            visibility: 'public',
          }
    );
    setModal(a ? 'edit' : 'register');
  }

  function useManifest(m: Manifest) {
    if (!m || typeof m.name !== 'string' || typeof m.version !== 'string' || !m.id) {
      throw Error('无效 Manifest');
    }
    setImported(m);
    setForm((f) => ({ ...f, name: m.name, version: m.version, description: m.description || '' }));
    setNotice('已读取声明；保存时校验协议。');
  }

  async function importFile(f: File) {
    setError('');
    try {
      if (f.size > 2 * 1024 * 1024) throw Error('文件超过 2 MB');
      if (f.name.endsWith('.json')) {
        const t = await f.text();
        setRaw(t);
        useManifest(JSON.parse(t));
      } else {
        const bytes = new Uint8Array(await f.arrayBuffer());
        let binary = '';
        for (let i = 0; i < bytes.length; i += 8192) {
          binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
        }
        const j = await call('inspect', { base64: btoa(binary) });
        useManifest(j.manifest);
        setRaw(JSON.stringify(j.manifest, null, 2));
      }
    } catch (e) {
      setError((e as Error).message);
    }
  }

  function openConfig(a: App) {
    setSelected(a);
    const m = a.releases.at(-1)?.manifest;
    setCfg(
      Object.fromEntries(
        Object.entries(m?.configuration || {})
          .filter(([, f]) => !f.secret)
          .map(([k, f]) => [k, a.config[k] ?? f.default ?? (f.type === 'boolean' ? false : f.type === 'string' ? '' : 0)])
      )
    );
    setModal('config');
  }

  async function prepareDelete(a: App) {
    setSelected(a);
    setDeletePlan(null);
    setDeleteConfirm('');
    setError('');
    setNotice('');
    setModal('delete');
    setBusy(true);
    try {
      const result = await call('app-delete-check', { id: a.id });
      setDeletePlan(result.plan as DeletePlan);
    } catch (e) {
      const m = (e as Error).message;
      setError(errors[m] || m);
    } finally {
      setBusy(false);
    }
  }

  async function releaseLegacyRoute(a: App, recheckDelete = false) {
    if (!a.route) return;
    if (!confirm(`确认已清理「${a.name}」的旧网关规则（${a.route.basePath}）并释放平台路径占用？`)) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      if (a.route.status === 'OPERATOR_CONFIRMED') {
        await call('route-unpublish', { id: a.id });
      }
      await call('route-release', { id: a.id, removed: true });
      await load();
      setNotice('已释放旧路由记录。');
      if (recheckDelete) {
        const result = await call('app-delete-check', { id: a.id });
        setDeletePlan(result.plan as DeletePlan);
      }
    } catch (e) {
      const m = (e as Error).message;
      setError(errors[m] || m);
    } finally {
      setBusy(false);
    }
  }

  const apps = data?.apps || [];
  const active = apps.filter((a) => !a.archived);
  const visible = active.filter((a) => a.visible);
  const managedPlugins = apps.filter((a) => Boolean(a.installer));
  const runningPlugins = managedPlugins.filter((a) => a.managed?.status === 'RUNNING');

  const message = (
    <>
      {error && (
        <div className="alert error" role="alert">
          {error}
        </div>
      )}
      {notice && (
        <div className="alert success" role="status">
          {notice}
        </div>
      )}
    </>
  );

  const login = (
    <form
      method="post"
      className="login panel"
      onSubmit={(e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        void run('login', { name: f.get('name'), password: f.get('password') });
      }}
    >
      <a className="login-brand" href="/" aria-label="OpenInfinite 首页">
        <img src="/mark.svg" width="58" height="44" alt="" />
        <span className="brand-wordmark">
          Open<b>Infinite</b>
        </span>
      </a>
      <h1>登录管理控制台</h1>
      <p>进入应用管理工作台</p>
      <label>
        账号
        <input name="name" required autoComplete="username" disabled={!hydrated} />
      </label>
      <label>
        密码
        <input name="password" type="password" required autoComplete="current-password" disabled={!hydrated} />
      </label>
      <button type="submit" disabled={!hydrated || busy} className="primary">
        登录
      </button>
      <a href="/">返回应用门户</a>
    </form>
  );

  if (authLoading && !data) {
    return (
      <div className="loginwrap" aria-busy="true" aria-live="polite">
        <div className="panel login" style={{ alignItems: 'center', textAlign: 'center', gap: 12 }}>
          <img src="/mark.svg" width="58" height="44" alt="" />
          <p style={{ margin: 0 }}>正在加载管理控制台…</p>
        </div>
      </div>
    );
  }

  if (!data?.user) {
    return (
      <div className="loginwrap">
        <div className="login-intro">
          <img src="/mark.svg" alt="" width="90" height="68" />
          <span>CCVV / OPENINFINITE</span>
          <h2>
            让每一个想法，
            <br />
            成为独立应用。
          </h2>
          <p>
            统一开发、安装与管理应用。
            <br />
            自托管，独立运行，按需扩展。
          </p>
        </div>
        <div className="login-body">
          {message}
          {login}
        </div>
      </div>
    );
  }

  if (data.user.role !== 'admin') {
    return (
      <div className="loginwrap">
        <div className="panel login">
          <h2>当前为普通用户</h2>
          <p>你可以访问已发布的应用目录。</p>
          <a href="/applications" className="button primary">
            进入应用中心
          </a>
          <button className="secondary" onClick={() => void run('logout')}>
            退出登录
          </button>
        </div>
      </div>
    );
  }

  const title = [...primaryMenu, ...advancedMenu].find((m) => m[0] === page)?.[1] || '工作台';
  const latest = selected?.releases.at(-1)?.manifest;

  return (
    <div className="shell">
      <aside className={mobile ? 'sidebar mobile-open' : 'sidebar'}>
        <a href="/admin" className="brand">
          <span className="brandmark">
            <img src="/mark.svg" alt="" width="32" height="32" />
          </span>
          <span className="brand-wordmark">
            Open<b>Infinite</b>
            <small>BY CCVV</small>
          </span>
        </a>
        <div className="navlabel">工作空间</div>
        <nav>
          {primaryMenu.map(([k, t, ic]) => (
            <button
              key={k}
              className={page === k ? 'navitem current' : 'navitem'}
              aria-current={page === k ? 'page' : undefined}
              onClick={() => {
                setPage(k);
                setMobile(false);
                setError('');
                setNotice('');
              }}
            >
              <Icon name={ic} />
              {t}
            </button>
          ))}
          {showAdvanced && (
            <>
              <div className="navlabel" style={{ marginTop: 12 }}>
                高级 / 历史兼容
              </div>
              {advancedMenu.map(([k, t, ic]) => (
                <button
                  key={k}
                  className={page === k ? 'navitem current' : 'navitem'}
                  aria-current={page === k ? 'page' : undefined}
                  onClick={() => {
                    setPage(k);
                    setMobile(false);
                    setError('');
                    setNotice('');
                  }}
                >
                  <Icon name={ic} />
                  {t}
                </button>
              ))}
            </>
          )}
        </nav>
        <div className="sidebarbottom">
          <div className="statusdot" /> Docker / PostgreSQL{' '}
          <small>Self-Hosted · {installedVersion ? `v${installedVersion}` : 'V1.0'}</small>
          <a href="/" className="navitem">
            <Icon name="external" />
            访问门户
          </a>
        </div>
      </aside>

      <div className="workspace">
        <header className="topbar">
          <button className="mobilemenu secondary" onClick={() => setMobile(!mobile)}>
            菜单
          </button>
          <span>
            管理控制台 <span className="muted"> / {title}</span>
          </span>
          <div className="user">
            <span className="avatar">{data.user.name[0]?.toUpperCase()}</span>
            <span>
              {data.user.name}
              <small>管理员</small>
            </span>
            <button className="ghost" onClick={() => void run('logout')}>
              退出
            </button>
          </div>
        </header>

        <main className="content">
          <div className="pagetitle">
            <div>
              <span className="eyebrow">WORKSPACE / {page.toUpperCase()}</span>
              <h1>{title}</h1>
              <p>
                {page === 'overview'
                  ? '统一管理已安装插件、外部应用与平台运行状态。'
                  : page === 'apps'
                    ? '一站式上传插件包、启停更新、调整门户展示及清理应用。'
                    : 'OpenInfinite 控制面 · 极简插件化自托管平台'}
              </p>
            </div>
            {page === 'overview' && (
              <button className="primary" onClick={() => setPage('apps')}>
                <Icon name="plus" />
                安装 / 管理应用
              </button>
            )}
          </div>

          {message}

          {page === 'overview' && (
            <>
              <section className="workspace-hero">
                <div>
                  <span className="eyebrow">PLUGIN ZIP 2.0 · SELF-HOSTED</span>
                  <h2>欢迎使用 OpenInfinite</h2>
                  <p>直接上传 `ailab pack` 打包的标准 `.zip` 插件即可一键上线，容器隔离、免签名、支持独立数据库与持久化存储。</p>
                  <button className="primary" onClick={() => setPage('apps')}>
                    <Icon name="plus" /> 前往应用管理
                  </button>
                </div>
                <img src="/mark.svg" alt="" width="130" height="98" />
              </section>

              <div className="stats">
                {[
                  ['托管插件', managedPlugins.length, 'boxes'],
                  ['运行中插件', runningPlugins.length, 'activity'],
                  ['门户已发布', visible.length, 'dashboard'],
                  ['全部登记应用', active.length, 'layers'],
                ].map(([t, v, ic]) => (
                  <div className="panel stat" key={String(t)}>
                    <span className="muted">{t}</span>
                    <Icon name={String(ic)} size={21} />
                    <strong>{v}</strong>
                  </div>
                ))}
              </div>

              {hostResources && (() => {
                const act = hostResources.active ?? hostResources.reserved;
                const lim = hostResources.limit;
                const pct = (u: number, m: number) => Math.min(100, Math.round((u / Math.max(1, m)) * 100));
                const bars: [string, string, number][] = [
                  lim.containers > 0
                    ? ['运行中插件配额', `${act.containers} / ${lim.containers} 个`, pct(act.containers, lim.containers)]
                    : [
                        '托管应用状态',
                        `${act.containers} 运行中 · 共 ${hostResources.reserved.containers} 个（数量不限）`,
                        hostResources.reserved.containers > 0
                          ? pct(act.containers, hostResources.reserved.containers)
                          : 0,
                      ],
                  ['容器内存预算', `${act.memoryMiB} / ${lim.memoryMiB} MiB`, pct(act.memoryMiB, lim.memoryMiB)],
                  ['容器 CPU 预算', `${act.cpu} / ${lim.cpu} Core`, pct(act.cpu, lim.cpu)],
                ];
                return (
                  <section className="panel section">
                    <div className="sectionhead">
                      <div>
                        <h2>宿主机实时资源水位</h2>
                        <p>
                          规格档位：<b>{lim.profileLabel || lim.profile || 'Lite 2C2G'}</b>
                          {hostResources.hostMemory
                            ? ` · 宿主机可用内存 ${hostResources.hostMemory.memAvailableMiB} MiB${
                                hostResources.hostMemory.memTotalMiB
                                  ? ` / ${hostResources.hostMemory.memTotalMiB} MiB`
                                  : ''
                              }`
                            : ''}
                          {' · '}
                          磁盘可用 {(hostResources.diskFreeBytes / 1024 ** 3).toFixed(2)} GiB
                        </p>
                      </div>
                      <button
                        className="secondary"
                        onClick={() => {
                          void fetch('/api/installer', { cache: 'no-store' })
                            .then((r) => (r.ok ? r.json() : null))
                            .then((j) => {
                              if (j?.resources) setHostResources(j.resources as HostResources);
                            })
                            .catch(() => {});
                        }}
                      >
                        刷新水位
                      </button>
                    </div>
                    <div
                      style={{
                        display: 'grid',
                        gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
                        gap: 14,
                        marginTop: 10,
                      }}
                    >
                      {bars.map(([label, text, ratio]) => (
                        <div className="release-block" key={label} style={{ margin: 0 }}>
                          <div className="sectionhead" style={{ marginBottom: 6 }}>
                            <span className="muted">{label}</span>
                            <b>{text}</b>
                          </div>
                          <div
                            style={{
                              height: 8,
                              borderRadius: 999,
                              background: 'rgba(148,163,184,0.22)',
                              overflow: 'hidden',
                            }}
                          >
                            <div
                              style={{
                                width: `${ratio}%`,
                                height: '100%',
                                borderRadius: 999,
                                background: ratio >= 90 ? '#dc2626' : ratio >= 75 ? '#d97706' : '#2563eb',
                                transition: 'width .2s ease',
                              }}
                            />
                          </div>
                        </div>
                      ))}
                    </div>
                  </section>
                );
              })()}

              <section className="panel section">
                <div className="sectionhead">
                  <h2>近期应用</h2>
                  <button className="ghost" onClick={() => setPage('apps')}>
                    全部应用 <Icon name="arrow" size={15} />
                  </button>
                </div>
                {active.length ? (
                  active
                    .slice(-6)
                    .reverse()
                    .map((a) => {
                      const adminUrl = adminEntry(a);
                      return (
                        <div className="app-row" key={a.id}>
                          <span className="app-icon">
                            <Icon name="boxes" />
                          </span>
                          <div className="grow">
                            <b>{a.name}</b>
                            <small>
                              {a.id} · v{a.version}
                            </small>
                          </div>
                          <span className="pill">{a.visible ? '已发布' : '未发布'}</span>
                          {adminUrl ? (
                            <a className="button primary" href={adminUrl} target="_blank" rel="noopener noreferrer">
                              管理应用
                            </a>
                          ) : (
                            <a className="button secondary" href={a.url} target="_blank" rel="noopener noreferrer">
                              访问应用
                            </a>
                          )}
                        </div>
                      );
                    })
                ) : (
                  <Empty>
                    <h3>开始安装第一个应用</h3>
                    <p>前往「应用管理」上传 Plugin ZIP 2.0 插件包或登记外部应用。</p>
                    <button className="primary" onClick={() => setPage('apps')}>
                      前往应用管理
                    </button>
                  </Empty>
                )}
              </section>
            </>
          )}

          {page === 'apps' && (
            <InstallerPanel
              catalogApps={apps}
              onRefreshCatalog={async () => {
                await load();
              }}
              onRegisterExternal={() => openApp()}
              onEditApp={(a) => openApp(a as App)}
              onToggleVisibility={(a) => void run('visibility', { id: a.id, visible: !a.visible })}
              onPrepareDelete={(a) => void prepareDelete(a as App)}
              onRestoreArchive={(a) => void run('restore', { id: a.id })}
              onArchiveApp={(a) => {
                if (confirm('仅解绑门户入口，不会停止或删除服务。继续？')) {
                  void run('archive', { id: a.id });
                }
              }}
              onOpenLegacyConfig={(a) => openConfig(a as App)}
              onReleaseRoute={(a) => void releaseLegacyRoute(a as App, false)}
            />
          )}

          {page === 'users' && (
            <section className="panel section">
              <div className="sectionhead">
                <h2>平台账号</h2>
                <button className="primary" onClick={() => setModal('user')}>
                  新增账号
                </button>
              </div>
              <div className="app-row">
                <span className="avatar">A</span>
                <div className="grow">
                  <b>环境引导管理员</b>
                  <small>通过环境变量设置，不可从后台删除</small>
                </div>
                <span className="pill">管理员</span>
              </div>
              {data.users?.map((u) => (
                <div className="app-row" key={u.id}>
                  <span className="avatar">{u.name[0]}</span>
                  <b className="grow">{u.name}</b>
                  <span className="pill">{u.role === 'admin' ? '管理员' : '普通用户'}</span>
                  <button
                    disabled={u.id === data.user?.id}
                    className="ghost danger"
                    onClick={() => {
                      if (confirm('移除账号并撤销其会话？')) void run('user-remove', { id: u.id });
                    }}
                  >
                    移除
                  </button>
                </div>
              ))}
            </section>
          )}

          {page === 'identity' && <IdentityPanel />}

          {page === 'audit' && (() => {
            const list = auditPage ? auditPage.items : data.audit ?? [];
            const total = auditPage ? auditPage.total : list.length;
            const offset = auditPage ? auditPage.offset : 0;
            const limit = auditPage ? auditPage.limit : 30;
            return (
              <section className="panel section">
                <div className="sectionhead" style={{ flexWrap: 'wrap', gap: 10 }}>
                  <h2>
                    操作审计 <small>共 {total} 条记录</small>
                  </h2>
                  <form
                    className="row-actions"
                    style={{ flexWrap: 'wrap', gap: 8 }}
                    onSubmit={(e) => {
                      e.preventDefault();
                      void loadAuditPage(0, auditQuery, auditAction);
                    }}
                  >
                    <input
                      aria-label="搜索审计日志"
                      placeholder="搜索操作人 / 动作 / 目标…"
                      value={auditQuery}
                      onChange={(e) => setAuditQuery(e.target.value)}
                      style={{ minWidth: 190 }}
                    />
                    <input
                      aria-label="按精确动作筛选"
                      placeholder="动作名（如 installer-install）"
                      value={auditAction}
                      onChange={(e) => setAuditAction(e.target.value)}
                      style={{ minWidth: 160 }}
                    />
                    <button className="primary" type="submit" disabled={auditLoading}>
                      {auditLoading ? '查询中…' : '筛选'}
                    </button>
                    {(auditQuery || auditAction) && (
                      <button
                        className="secondary"
                        type="button"
                        disabled={auditLoading}
                        onClick={() => {
                          setAuditQuery('');
                          setAuditAction('');
                          void loadAuditPage(0, '', '');
                        }}
                      >
                        重置
                      </button>
                    )}
                  </form>
                </div>
                {list.length ? (
                  <>
                    <div className="table-scroll">
                      <table>
                        <thead>
                          <tr>
                            <th>时间</th>
                            <th>操作人</th>
                            <th>操作</th>
                            <th>目标</th>
                          </tr>
                        </thead>
                        <tbody>
                          {list.map((a) => (
                            <tr key={a.id}>
                              <td>{fmt(a.createdAt)}</td>
                              <td>{a.actor}</td>
                              <td>{a.action}</td>
                              <td>{a.target}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    <div className="sectionhead" style={{ marginTop: 12 }}>
                      <small className="muted">
                        当前显示第 {offset + 1} – {Math.min(offset + list.length, total)} 条（共 {total} 条）
                      </small>
                      <div className="row-actions" style={{ gap: 8 }}>
                        <button
                          className="secondary"
                          disabled={auditLoading || offset <= 0}
                          onClick={() => void loadAuditPage(Math.max(0, offset - limit), auditQuery, auditAction)}
                        >
                          上一页
                        </button>
                        <button
                          className="secondary"
                          disabled={auditLoading || offset + limit >= total}
                          onClick={() => void loadAuditPage(offset + limit, auditQuery, auditAction)}
                        >
                          下一页
                        </button>
                      </div>
                    </div>
                  </>
                ) : (
                  <Empty>暂无符合条件的管理操作记录</Empty>
                )}
              </section>
            );
          })()}

          {page === 'developer' && (
            <>
              <McpPanel />
              <section className="panel section">
                <h2>插件与开发规范（Plugin ZIP 2.0 · 静态 AI + Next.js 全栈）</h2>
              <p>
                OpenInfinite 采用对标 Discuz! 的极简插件包协议：使用标准 Next.js standalone 工程，根目录只需一份
                <code>ailab.json</code>（必填仅 <code>slug</code>、<code>name</code>、<code>version</code>
                ，可选声明 <code>adminPath</code>、<code>config</code> 与 <code>capabilities</code>），无需签名、无需手填镜像摘要，支持在
                macOS / Windows / Linux 上一键打包上传。
              </p>
              <div className="doclinks">
                <a className="button primary" href="/developer/app-zip-guide.md" download>
                  Plugin ZIP 2.0 快速指南 <Icon name="arrow" />
                </a>
                <a className="button secondary" href="/developer/ailab.example.json" download>
                  下载 ailab.json 示例 <Icon name="arrow" />
                </a>
                <a className="button secondary" href="/developer/guide.md" download>
                  开发接入说明 <Icon name="arrow" />
                </a>
                <a
                  className="button secondary"
                  href="https://github.com/xavier9802/ccvv-ailab/blob/main/docs/APP-DEVELOPMENT-STANDARD-V0.8.0.md"
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  完整 V0.8.0 权威规范 <Icon name="external" />
                </a>
              </div>

              <h3>三步上线流程</h3>
              <div className="stepgrid">
                {[
                  'ailab init 初始化标准插件工程',
                  '实现业务页面与 /api/health（数据库需 /api/ready）',
                  'ailab pack 一键打包（含原生模块加 --docker）',
                  '在「应用管理」上传 .zip 并一键上线',
                ].map((s, i) => (
                  <div key={s}>
                    <span>{i + 1}</span>
                    {s}
                  </div>
                ))}
              </div>

              <h3>统一身份认证与运行时扩展</h3>
              <p>应用服务端如需对接平台统一账号，可在「统一身份认证」登记客户端并集成 Identity SDK。</p>
              <div className="doclinks">
                <a className="button secondary" href="/developer/identity-sdk.mjs" download>
                  下载身份 SDK <Icon name="arrow" />
                </a>
                <a className="button secondary" href="/developer/identity-guide.md" download>
                  身份接入规范 <Icon name="arrow" />
                </a>
                <a className="button secondary" href="/developer/native-sdk.mjs" download>
                  下载 Native Runtime SDK <Icon name="arrow" />
                </a>
              </div>
            </section>
            </>
          )}

          {page === 'updates' && (
            <>
              <UpdatePanel onVersion={setInstalledVersion} />
              <details className="panel section" style={{ marginTop: 16 }}>
                <summary style={{ cursor: 'pointer', fontWeight: 600 }}>高级 / 独立部署中心入口</summary>
                <p style={{ marginTop: 10 }}>
                  如需在主站维护或故障恢复期间通过独立认证通道执行部署，可访问独立部署中心。
                </p>
                <a className="button secondary" href="/deploy/" target="_blank" rel="noopener noreferrer">
                  <Icon name="external" /> 打开独立部署中心
                </a>
              </details>
            </>
          )}

          {page === 'settings' && (
            <section className="panel section">
              <h2>系统信息</h2>
              {[
                ['平台版本', installedVersion ? `v${installedVersion}` : `v${PLATFORM_VERSION}`],
                ['应用交付标准', 'Plugin ZIP 2.0 (ailab.json · 免签名沙箱运行，兼容 App ZIP 1.0 / NPKG)'],
                ['生产数据库', 'PostgreSQL（支持应用级独立隔离库自动分配）'],
                ['加密配置通道', '自动启用（浏览器端公钥加密提交，容器只读挂载）'],
                ['持久化存储', '支持宿主机目录级自动挂载 /data 及独立配额卷'],
                ['平台更新通道', 'GitHub Release + 不可变 GHCR 镜像摘要（零插件重启、失败自动回滚）'],
                ['健康检查接口', '/api/health · /api/ready'],
              ].map(([k, v]) => (
                <div className="setting-row" key={k}>
                  <span>{k}</span>
                  <b>{v}</b>
                </div>
              ))}
              <div style={{ marginTop: 16 }}>
                <button className="secondary" onClick={() => setShowAdvanced((v) => !v)}>
                  {showAdvanced ? '隐藏高级 / 历史兼容菜单' : '显示高级 / 历史兼容菜单'}
                </button>
              </div>
            </section>
          )}

          {page === 'fleet' && <FleetPanel />}
          {page === 'marketplace' && <MarketplacePanel />}
          {page === 'ai' && <AiGatewayPanel />}
          {page === 'releases' && (
            <section className="panel section">
              <h2>旧发行中心与应用发行版本</h2>
              <ReleaseCenterPanel />
            </section>
          )}
          {page === 'instances' && (
            <section className="panel section">
              <h2>接入实例（历史视图）</h2>
              {apps.map((a) => (
                <div className="app-row" key={a.id}>
                  <span className="app-icon">
                    <Icon name="boxes" />
                  </span>
                  <div className="grow">
                    <b>{a.name}</b>
                    <small>
                      {a.id} · {a.managementMode}
                    </small>
                    <a href={a.url} target="_blank" rel="noopener noreferrer">
                      {a.url}
                    </a>
                  </div>
                  <span className="pill">{a.archived ? '已解绑' : a.managed?.status || '外部接入'}</span>
                </div>
              ))}
              {!apps.length && <Empty>没有已登记的实例。</Empty>}
            </section>
          )}
          {page === 'routing' && (
            <section className="panel section">
              <h2>统一域名应用分发（历史路径接入）</h2>
              {apps
                .filter((a) => !a.installer && (a.route || (!a.archived && a.releases.at(-1)?.manifest.routing)))
                .map((a) => {
                  const m = a.releases.at(-1)?.manifest;
                  const r = a.route;
                  return (
                    <div className="release-block" key={a.id}>
                      <div className="sectionhead">
                        <b>{a.name}</b>
                        <span className="pill">
                          {r?.status === 'OPERATOR_CONFIRMED' ? '已确认' : r ? '待核对' : '未配置'}
                        </span>
                      </div>
                      <p>
                        {m?.routing?.basePath || r?.basePath} · v{a.version}
                      </p>
                      {!a.archived && m?.routing && (
                        <form
                          onSubmit={(e) => {
                            e.preventDefault();
                            void run(
                              'route-plan',
                              { id: a.id, service: routeService[a.id] || r?.service || '', trusted: true },
                              false
                            );
                          }}
                        >
                          <label>
                            目标服务名称
                            <input
                              required
                              value={routeService[a.id] ?? r?.service ?? ''}
                              onChange={(e) => setRouteService((v) => ({ ...v, [a.id]: e.target.value }))}
                            />
                          </label>
                          <button className="secondary" disabled={busy}>
                            保存分发计划
                          </button>
                        </form>
                      )}
                      <div className="row-actions">
                        {r && (
                          <button className="ghost danger" onClick={() => void releaseLegacyRoute(a, false)}>
                            释放旧路由记录
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              {!apps.some((a) => !a.installer && (a.route || a.releases.at(-1)?.manifest.routing)) && (
                <Empty>暂无历史路径路由记录。</Empty>
              )}
            </section>
          )}
          {page === 'tasks' && (
            <section className="panel section">
              <h2>旧版受管部署任务</h2>
              {data.jobs?.length ? (
                <div className="table-scroll">
                  <table>
                    <thead>
                      <tr>
                        <th>应用 / 版本</th>
                        <th>操作</th>
                        <th>状态</th>
                        <th>时间</th>
                      </tr>
                    </thead>
                    <tbody>
                      {[...data.jobs].reverse().map((j) => (
                        <tr key={j.id}>
                          <td>
                            {j.appId}
                            <small>
                              {j.version} · {j.id}
                            </small>
                          </td>
                          <td>{j.operation}</td>
                          <td>
                            <b>{j.status}</b>
                            {j.error && <small>{j.error}</small>}
                          </td>
                          <td>{fmt(j.createdAt)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <Empty>暂无旧版受管任务。</Empty>
              )}
            </section>
          )}

          <footer>
            OpenInfinite <span>A CCVV Product · Self-Hosted · Docker · PostgreSQL</span>
          </footer>
        </main>
      </div>

      {modal && (
        <div className="overlay" onClick={() => !busy && setModal('')}>
          <section
            role="dialog"
            aria-modal="true"
            aria-label="应用管理操作"
            className="dialog"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="sectionhead">
              <h2>
                {(
                  {
                    register: '登记外部应用',
                    edit: selected?.installer ? '编辑门户展示信息' : '编辑应用',
                    release: '记录发行版本',
                    config: '旧版平台配置',
                    delete: '永久删除应用',
                    user: '新增账号',
                  } as Record<string, string>
                )[modal]}
              </h2>
              <button aria-label="关闭" className="ghost" onClick={() => setModal('')}>
                <Icon name="close" />
              </button>
            </div>
            {message}

            {['register', 'edit', 'release'].includes(modal) && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  let m = imported;
                  try {
                    if (raw.trim()) m = JSON.parse(raw);
                    if (modal === 'release') {
                      if (!m) throw Error('请输入 Manifest');
                      void run('release', { id: selected?.id, manifest: m });
                    } else {
                      void run(modal, {
                        ...form,
                        id: selected?.id,
                        ...(modal === 'register' ? { manifest: m } : {}),
                      });
                    }
                  } catch (err) {
                    setError((err as Error).message);
                  }
                }}
              >
                {modal === 'register' && (
                  <div className="importbox">
                    <div className="sectionhead">
                      <b>可选导入 Manifest JSON</b>
                      <button type="button" className="secondary" onClick={() => file.current?.click()}>
                        选择文件
                      </button>
                      <input
                        hidden
                        type="file"
                        accept=".json,.npkg,.zip"
                        ref={file}
                        onChange={(e) => {
                          if (e.target.files?.[0]) void importFile(e.target.files[0]);
                        }}
                      />
                    </div>
                    <textarea
                      rows={3}
                      placeholder="手工登记外部应用可留空"
                      value={raw}
                      onChange={(e) => {
                        setRaw(e.target.value);
                        setImported(null);
                      }}
                    />
                  </div>
                )}

                {modal !== 'release' && (
                  <>
                    <label>
                      应用名称
                      <input
                        required
                        value={form.name}
                        onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
                      />
                    </label>
                    <label>
                      应用分类
                      <select
                        value={form.category}
                        onChange={(e) => setForm((f) => ({ ...f, category: e.target.value }))}
                      >
                        {groups.map((g) => (
                          <option key={g}>{g}</option>
                        ))}
                      </select>
                    </label>
                    <label>
                      应用简介
                      <input
                        value={form.description}
                        onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))}
                      />
                    </label>
                    <label>
                      应用图标（可选）
                      <small style={{ display: 'block' }}>
                        支持 Emoji（如 🧭）、内置图标名（compass / bot / book / code / shield / rocket / database / chart）或相对图片路径（如 /icon.svg）
                      </small>
                      <input
                        placeholder="例如 🧭 或 compass 或 /icon.svg"
                        value={form.icon}
                        onChange={(e) => setForm((f) => ({ ...f, icon: e.target.value }))}
                      />
                    </label>
                    <label>
                      门户可见范围
                      <select
                        value={form.visibility}
                        onChange={(e) => setForm((f) => ({ ...f, visibility: e.target.value }))}
                      >
                        {Object.entries(visibilityLabels).map(([val, label]) => (
                          <option key={val} value={val}>
                            {label}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label>
                      管理后台路径（可选）
                      <small style={{ display: 'block' }}>
                        {selected?.installer
                          ? '相对路径（如 /manage）；留空则沿用插件包默认声明'
                          : '相对路径（如 /manage）或完整 HTTPS 管理后台地址'}
                      </small>
                      <input
                        placeholder={selected?.installer ? '/manage' : '/manage 或 https://...'}
                        value={form.adminPath}
                        onChange={(e) => setForm((f) => ({ ...f, adminPath: e.target.value }))}
                      />
                    </label>
                    {!selected?.installer && (
                      <>
                        <label>
                          访问地址（HTTPS）
                          <input
                            required
                            value={form.url}
                            onChange={(e) => setForm((f) => ({ ...f, url: e.target.value }))}
                          />
                        </label>
                        <label>
                          版本标记
                          <input
                            required
                            readOnly={modal === 'edit'}
                            value={form.version}
                            onChange={(e) => setForm((f) => ({ ...f, version: e.target.value }))}
                          />
                        </label>
                      </>
                    )}
                    {selected?.installer && (
                      <p className="muted">
                        访问路径（<code>{selected.url}</code>）与版本号（<code>v{selected.version}</code>）由插件包自动托管。
                      </p>
                    )}
                  </>
                )}

                <div className="dialogfooter">
                  <button type="button" className="secondary" onClick={() => setModal('')}>
                    取消
                  </button>
                  <button disabled={busy} className="primary">
                    {busy ? '保存中…' : '保存'}
                  </button>
                </div>
              </form>
            )}

            {modal === 'config' && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void run('config', { id: selected?.id, values: cfg });
                }}
              >
                <p>仅保存旧版平台侧非敏感配置，不会自动同步到外部应用。</p>
                {Object.entries(latest?.configuration || {}).map(([k, f]) => (
                  <label key={k}>
                    {k}
                    <small>{f.description || f.type}</small>
                    {f.secret ? (
                      <input disabled placeholder="秘密配置请使用插件加密配置通道" />
                    ) : f.type === 'boolean' ? (
                      <input
                        type="checkbox"
                        checked={!!cfg[k]}
                        onChange={(e) => setCfg((c) => ({ ...c, [k]: e.target.checked }))}
                      />
                    ) : (
                      <input
                        type={f.type === 'string' ? 'text' : 'number'}
                        step={f.type === 'integer' ? 1 : 'any'}
                        required
                        value={String(cfg[k] ?? '')}
                        onChange={(e) =>
                          setCfg((c) => ({ ...c, [k]: f.type === 'string' ? e.target.value : Number(e.target.value) }))
                        }
                      />
                    )}
                  </label>
                ))}
                <div className="dialogfooter">
                  <button className="primary" disabled={busy}>
                    保存配置
                  </button>
                </div>
              </form>
            )}

            {modal === 'delete' && (
              <div>
                <p>
                  永久删除将清除该应用在 OpenInfinite 中的目录记录、旧版配置、发行元数据和历史任务记录，不会删除外部业务数据库。
                </p>
                {!deletePlan ? (
                  <p>正在检查应用状态、运行资源和路由依赖…</p>
                ) : (
                  <>
                    <div className="delete-summary">
                      <div className="setting-row">
                        <span>应用标识</span>
                        <b>{deletePlan.appId}</b>
                      </div>
                      <div className="setting-row">
                        <span>发行版本记录</span>
                        <b>{deletePlan.cleanup.releaseVersions}</b>
                      </div>
                      <div className="setting-row">
                        <span>关联任务 / 安装历史</span>
                        <b>
                          {deletePlan.cleanup.deploymentJobs} / {deletePlan.cleanup.installerHistoryEntries}
                        </b>
                      </div>
                    </div>
                    {deletePlan.willUnpublish && (
                      <div className="alert warning">该应用当前已发布，删除时将自动撤销门户入口。</div>
                    )}
                    {deletePlan.blockers.length > 0 && (
                      <div className="alert error">
                        <b>当前存在阻止删除的条件</b>
                        <ul>
                          {deletePlan.blockers.map((b) => (
                            <li key={b.code}>{b.message}</li>
                          ))}
                        </ul>
                        {selected?.route && deletePlan.blockers.some((b) => b.code === 'APP_ROUTE_NOT_RELEASED') && (
                          <button
                            type="button"
                            className="secondary"
                            disabled={busy}
                            style={{ marginTop: 8 }}
                            onClick={() => void releaseLegacyRoute(selected, true)}
                          >
                            一键释放旧路由记录并重新检查
                          </button>
                        )}
                      </div>
                    )}
                    <label>
                      输入完整应用标识确认永久删除
                      <input
                        value={deleteConfirm}
                        onChange={(e) => setDeleteConfirm(e.target.value)}
                        placeholder={deletePlan.appId}
                        autoComplete="off"
                      />
                    </label>
                    <div className="dialogfooter">
                      <button type="button" className="secondary" onClick={() => setModal('')}>
                        取消
                      </button>
                      <button
                        className="ghost danger"
                        disabled={busy || deletePlan.blockers.length > 0 || deleteConfirm.trim() !== deletePlan.appId}
                        onClick={() =>
                          void run('app-hard-delete', {
                            id: deletePlan.appId,
                            confirmId: deleteConfirm.trim(),
                            confirmed: true,
                          })
                        }
                      >
                        永久删除
                      </button>
                    </div>
                  </>
                )}
              </div>
            )}

            {modal === 'user' && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const f = new FormData(e.currentTarget);
                  void run('user-add', Object.fromEntries(f));
                }}
              >
                <label>
                  账号
                  <input name="name" minLength={3} required />
                </label>
                <label>
                  密码（至少 12 位）
                  <input name="password" type="password" minLength={12} maxLength={128} required />
                </label>
                <label>
                  角色
                  <select name="role">
                    <option value="viewer">普通用户</option>
                    <option value="admin">管理员</option>
                  </select>
                </label>
                <div className="dialogfooter">
                  <button className="primary" disabled={busy}>
                    创建账号
                  </button>
                </div>
              </form>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
