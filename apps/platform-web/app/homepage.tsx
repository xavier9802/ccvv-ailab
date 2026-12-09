'use client';
import { useEffect, useState, type FormEvent } from 'react';
import { safeAppUrl, readPublicDirectory } from '../lib/public-directory.mjs';
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from '../components/ui/card';
import { Button, LinkButton } from '../components/ui/button';
import { Input } from '../components/ui/input';
import { Icon, ICON_NAMES } from '../components/ui/icon';

type PublicApp = {
  id: string;
  name: string;
  description: string;
  category: string;
  url: string;
  version: string;
  icon?: string;
};

const groups = ['全部', '办公效率', '知识管理', '内容运营', '开发工具', '其他'];

const categoryDefaultIcon: Record<string, string> = {
  办公效率: 'compass',
  知识管理: 'book',
  内容运营: 'sparkles',
  开发工具: 'code',
  其他: 'box',
};

const capabilities = [
  ['box', 'Plugin ZIP 2.0', '只需一份 3 字段 ailab.json，通过 ailab pack 打包 .zip，上传即可秒级上线。', '#developers'],
  ['database', '有状态能力托管', '自动分配隔离 PostgreSQL 独立库与 /data 持久目录，支持卸载保留、复用与销毁。', '#deployment'],
  ['shield', '统一身份认证 (SSO)', '声明 capabilities.auth 自动注入 OAuth2+PKCE 客户端，插件免配密钥直连平台账号。', '#developers'],
  ['terminal', '全链路运维抽屉', '管理控制台直达应用后台，内置只读脱敏实时日志、资源占用与增量配置轮换。', '#apps'],
];

const steps = [
  ['terminal', '初始化脚手架', 'ailab init <slug>'],
  ['code', '专注业务开发', 'Next.js 本地调试'],
  ['box', '一键打插件包', 'ailab pack .'],
  ['rocket', '上传即刻上线', '自动路由与健康校验'],
  ['grid', '统一运营管理', '后台直达与实时日志'],
];

const navigation = [
  ['#apps', '应用中心'],
  ['#features', '核心能力'],
  ['#developers', '插件开发'],
  ['#deployment', '自托管架构'],
];

function Brand() {
  return (
    <a className="home-brand" href="/" aria-label="CCVV AILAB 首页">
      <img src="/mark.svg" alt="" width="34" height="34" />
      <span className="brand-wordmark">
        CCVV <b>AILAB</b>
      </span>
    </a>
  );
}

function SectionHead({ title, description, id }: { title: string; description: string; id?: string }) {
  return (
    <div className="home-sectionhead">
      <h2 id={id}>{title}</h2>
      <p>{description}</p>
    </div>
  );
}

function resolveAppIconSrc(app: PublicApp): string | null {
  if (!app.icon || !app.icon.startsWith('/')) return null;
  if (app.url.startsWith('/apps/')) {
    const base = app.url.replace(/\/+$/, '');
    return base + app.icon;
  }
  try {
    const u = new URL(app.url);
    return u.origin + app.icon;
  } catch {
    return null;
  }
}

function AppBadge({ app, index }: { app: PublicApp; index: number }) {
  const icon = app.icon?.trim();
  const imgSrc = resolveAppIconSrc(app);
  const tintClass = `catalog-app-icon tint${index % 4}`;

  if (imgSrc) {
    return (
      <span className={tintClass}>
        <img
          src={imgSrc}
          alt=""
          width="28"
          height="28"
          style={{ borderRadius: 6, objectFit: 'contain' }}
        />
      </span>
    );
  }
  if (icon && ICON_NAMES.has(icon)) {
    return (
      <span className={tintClass}>
        <Icon name={icon} size={24} />
      </span>
    );
  }
  if (icon) {
    return (
      <span className={tintClass} style={{ fontSize: 22, lineHeight: 1 }} aria-hidden="true">
        {icon}
      </span>
    );
  }
  return (
    <span className={tintClass}>
      <Icon name={categoryDefaultIcon[app.category] || 'box'} size={24} />
    </span>
  );
}

function Preview({ apps, loaded }: { apps: PublicApp[]; loaded: boolean }) {
  const example = apps.length === 0;
  const rows: PublicApp[] = example
    ? [
        { id: 'nav', name: '内网业务导航', description: '', category: '办公效率', version: '1.4.3', url: '/apps/nav/', icon: 'compass' },
        { id: 'kb', name: '团队知识库', description: '', category: '知识管理', version: '1.0.0', url: '/apps/kb/', icon: 'book' },
        { id: 'ai', name: 'AI 业务助手', description: '', category: '开发工具', version: '1.0.0', url: '/apps/ai/', icon: 'bot' },
      ]
    : apps.slice(0, 3);

  return (
    <div className="hero-visual">
      <div className="hero-orbit" />
      <div className="hero-code" aria-hidden="true">
        <Icon name="code" size={47} />
      </div>
      <div className="preview-window" aria-label="应用门户界面预览">
        <div className="preview-top">
          <div className="preview-brand">
            <img src="/mark.svg" width="21" height="21" alt="" />
            CCVV AILAB
          </div>
          <div className="preview-search">
            <Icon name="search" size={12} /> 搜索已发布应用与插件…
          </div>
          <span className="preview-avatar">
            <Icon name="grid" size={13} />
          </span>
        </div>
        <div className="preview-body">
          <aside className="preview-nav" aria-hidden="true">
            {[
              ['grid', '应用'],
              ['shield', 'SSO'],
              ['database', '数据'],
              ['terminal', '日志'],
              ['rocket', '更新'],
              ['settings', '设置'],
            ].map(([ic, label], i) => (
              <div key={label} className={i === 0 ? 'selected' : ''}>
                <Icon name={ic} size={15} />
                {label}
              </div>
            ))}
          </aside>
          <div className="preview-main">
            <div className="preview-heading">
              <div>
                <h3>应用管理</h3>
                <p>Plugin ZIP 2.0 · 上传即上线</p>
              </div>
              <span className="preview-label">{example ? '界面示意' : '实时目录'}</span>
            </div>
            <div className="preview-stats">
              {[
                ['已发布应用', loaded ? String(apps.length) : '—'],
                ['打包格式', 'ZIP 2.0'],
                ['访问方式', '统一域名'],
              ].map(([label, value]) => (
                <div key={label}>
                  <span>{label}</span>
                  <strong>{value}</strong>
                </div>
              ))}
            </div>
            <div className="preview-tablehead">
              <strong>应用列表</strong>
              <span>统一入口</span>
            </div>
            <div className="preview-columns">
              <span>应用名称</span>
              <span>状态</span>
              <span>版本</span>
            </div>
            {rows.map((a, i) => (
              <div className="preview-row" key={a.id}>
                <span>
                  <span className={'mini-icon tint' + (i % 3)}>
                    <Icon name={a.icon && ICON_NAMES.has(a.icon) ? a.icon : categoryDefaultIcon[a.category] || 'box'} size={13} />
                  </span>
                  <b>{a.name}</b>
                </span>
                <span className={example ? 'preview-status demo' : 'preview-status'}>
                  {example ? '示例' : '运行中'}
                </span>
                <span>{example ? '—' : `v${a.version}`}</span>
              </div>
            ))}
          </div>
        </div>
      </div>
      <div className="route-float">
        <span className="float-icon">
          <Icon name="route" size={17} />
        </span>
        <div>
          <b>同域路径分发</b>
          <small>独立沙箱 · 统一认证</small>
          <code>/apps/your-plugin</code>
        </div>
        <Icon name="arrow" size={16} />
      </div>
    </div>
  );
}

export default function Homepage() {
  const [apps, setApps] = useState<PublicApp[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('全部');
  const [mobile, setMobile] = useState(false);
  const [signedIn, setSignedIn] = useState(false);

  async function load(signal?: AbortSignal) {
    setError('');
    setLoaded(false);
    try {
      const res = await fetch('/api/platform', { cache: 'no-store', signal });
      if (!res.ok) throw Error('catalog');
      const data = await res.json();
      setApps(readPublicDirectory(data));
      setSignedIn(Boolean(data.user));
      setLoaded(true);
    } catch (e) {
      if ((e as Error).name !== 'AbortError') {
        setApps([]);
        setError('应用目录暂时无法加载，请稍后重试。');
      }
    }
  }

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, []);

  const filtered = apps.filter(
    (a) =>
      (category === '全部' || a.category === category) &&
      [a.name, a.description, a.id].some((v) => v.toLowerCase().includes(query.trim().toLowerCase()))
  );

  function searchSubmit(e: FormEvent) {
    e.preventDefault();
    setCategory('全部');
    setMobile(false);
    document.getElementById('apps')?.scrollIntoView({ block: 'start' });
    document.getElementById('catalog-search')?.focus({ preventScroll: true });
  }

  return (
    <div className="home-site">
      <a className="skip-link" href="#main-content">
        跳到主要内容
      </a>
      <header className="home-header">
        <div className="home-container home-header-inner">
          <Brand />
          <nav className="home-nav" aria-label="主导航">
            {navigation.map(([url, label]) => (
              <a key={url} href={url}>
                {label}
              </a>
            ))}
            <a href="/developer/guide.md" download>
              开发规范
            </a>
          </nav>
          <form className="header-search" onSubmit={searchSubmit}>
            <Icon name="search" size={15} />
            <Input
              aria-label="全站应用搜索"
              placeholder="搜索应用…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </form>
          <div className="header-actions">
            <LinkButton variant="outline" size="sm" href="/admin">
              {signedIn ? '控制台' : '登录'}
            </LinkButton>
            <LinkButton size="sm" href="#apps">
              应用中心 <Icon name="arrow" size={14} />
            </LinkButton>
            <Button
              variant="ghost"
              size="icon"
              className="mobile-nav-trigger"
              aria-label="展开导航"
              aria-expanded={mobile}
              aria-controls="mobile-nav"
              onClick={() => setMobile((v) => !v)}
            >
              <Icon name="menu" />
            </Button>
          </div>
        </div>
        {mobile && (
          <nav id="mobile-nav" className="mobile-nav" aria-label="移动导航">
            {navigation.map(([url, label]) => (
              <a key={url} href={url} onClick={() => setMobile(false)}>
                {label}
              </a>
            ))}
            <a href="/developer/guide.md" download>
              下载开发规范
            </a>
            <a href="/admin">管理控制台</a>
          </nav>
        )}
      </header>

      <main id="main-content">
        <section className="home-hero">
          <div className="home-container hero-layout">
            <div className="hero-copy">
              <span className="hero-kicker">
                <span /> CCVV AILAB · 轻量自托管 AI 应用与插件平台
              </span>
              <h1>
                让团队的每个工具，
                <br className="desktop-break" />
                打包即<span>独立应用</span>
              </h1>
              <p>
                面向自托管团队的一体化 Next.js 插件平台：统一域名入口、独立数据库与持久化存储、一键接入平台 SSO、实时容器日志与一键系统更新。
              </p>
              <div className="hero-actions">
                <LinkButton href="#apps" size="lg">
                  进入应用中心 <Icon name="arrow" size={17} />
                </LinkButton>
                <LinkButton variant="outline" href="/admin" size="lg">
                  <Icon name="grid" size={17} /> 管理控制台
                </LinkButton>
              </div>
              <div className="hero-checks">
                {['Plugin ZIP 2.0 极简打包', '独立数据库 & /data', '一键统一 SSO'].map((t) => (
                  <span key={t}>
                    <Icon name="check" size={16} />
                    {t}
                  </span>
                ))}
              </div>
            </div>
            <Preview apps={apps} loaded={loaded} />
          </div>
        </section>

        <div className="home-container home-content">
          <section className="home-section" id="apps">
            <SectionHead
              title="应用中心"
              description="所有已发布插件与业务系统汇聚于此，点击即可直达。"
            />
            <div className="catalog-tools">
              <div className="catalog-search">
                <Icon name="search" size={18} />
                <Input
                  id="catalog-search"
                  aria-label="搜索应用目录"
                  placeholder="搜索应用名称、简介或标识"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />
              </div>
              <span className="catalog-count" role="status">
                {loaded ? `${filtered.length} 个已发布应用` : '正在加载…'}
              </span>
            </div>
            <div className="catalog-chips" aria-label="应用分类">
              {groups.map((g) => (
                <Button
                  variant={category === g ? 'secondary' : 'ghost'}
                  size="sm"
                  aria-pressed={category === g}
                  key={g}
                  onClick={() => setCategory(g)}
                >
                  {g}
                </Button>
              ))}
            </div>

            {error ? (
              <div className="catalog-empty" role="alert">
                <Icon name="box" size={28} />
                <h3>{error}</h3>
                <Button variant="outline" onClick={() => void load()}>
                  重新加载
                </Button>
              </div>
            ) : !loaded ? (
              <div className="catalog-loading" role="status">
                正在加载应用目录…
              </div>
            ) : filtered.length ? (
              <div className="catalog-grid">
                {filtered.map((a, i) => (
                  <Card className="catalog-card" key={a.id}>
                    <CardHeader>
                      <div className="catalog-card-top">
                        <AppBadge app={a} index={i} />
                        <span className="catalog-meta">
                          {a.category} · v{a.version}
                        </span>
                      </div>
                      <CardTitle>
                        <h3>{a.name}</h3>
                      </CardTitle>
                      <CardDescription>{a.description || '暂无应用介绍'}</CardDescription>
                    </CardHeader>
                    <CardContent>
                      <a
                        className="catalog-open"
                        href={safeAppUrl(a.url) || '#apps'}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        打开应用 <Icon name="external" size={17} />
                      </a>
                    </CardContent>
                  </Card>
                ))}
              </div>
            ) : (
              <div className="catalog-empty">
                <Icon name="grid" size={30} />
                <h3>{apps.length ? '暂无符合条件的应用' : '你的应用生态，从这里开始'}</h3>
                <p>
                  {apps.length
                    ? '试试其他关键词或切换分类。'
                    : '管理员在控制台上传插件包或登记外部应用并发布后，将自动展示在此。'}
                </p>
                {apps.length ? (
                  <Button
                    variant="outline"
                    onClick={() => {
                      setQuery('');
                      setCategory('全部');
                    }}
                  >
                    清除筛选
                  </Button>
                ) : (
                  <LinkButton variant="outline" href="/admin">
                    前往管理控制台 <Icon name="arrow" size={15} />
                  </LinkButton>
                )}
              </div>
            )}
          </section>

          <section className="home-section" id="features">
            <SectionHead
              title="核心能力"
              description="围绕插件极简交付、数据隔离与一站式运维，让团队只聚焦业务本身。"
            />
            <div className="feature-grid">
              {capabilities.map(([ic, title, desc, url]) => (
                <Card key={title} className="feature-card">
                  <CardHeader>
                    <Icon name={ic} size={25} />
                    <CardTitle>
                      <h3>{title}</h3>
                    </CardTitle>
                    <CardDescription>{desc}</CardDescription>
                  </CardHeader>
                  <CardContent>
                    <a href={url} aria-label={`了解${title}`} className="feature-more">
                      了解更多 <Icon name="arrow" size={16} />
                    </a>
                  </CardContent>
                </Card>
              ))}
            </div>
          </section>

          <section className="home-section" id="developers">
            <SectionHead
              title="标准插件开发流程"
              description="无需配置签名证书或手写 Dockerfile，本地开发完成后直接打包 .zip 上传上线。"
            />
            <div className="workflow-grid">
              {steps.map(([ic, title, desc], i) => (
                <div className="workflow-card" key={title}>
                  <span className="workflow-icon">
                    <Icon name={ic} size={22} />
                  </span>
                  <div>
                    <h3>{title}</h3>
                    <p>{desc}</p>
                  </div>
                  {i < steps.length - 1 && (
                    <span className="workflow-arrow">
                      <Icon name="arrow" size={16} />
                    </span>
                  )}
                </div>
              ))}
            </div>
            <div className="dev-links">
              <a href="/developer/guide.md" download>
                <Icon name="book" size={17} /> 插件开发规范 <Icon name="arrow" size={15} />
              </a>
              <a href="/developer/manifest.json" download>
                <Icon name="file" size={17} /> Manifest 模板 <Icon name="arrow" size={15} />
              </a>
              <a href="/developer/manifest.schema.json" download>
                <Icon name="code" size={17} /> JSON Schema <Icon name="arrow" size={15} />
              </a>
            </div>
          </section>

          <section id="deployment" className="home-section deploy-panel">
            <div>
              <span className="hero-kicker">SELF-HOSTED LITE</span>
              <h2>单机轻量自托管，一键在线升级</h2>
              <p>
                统一 Docker Compose 编排（Traefik + PostgreSQL + Core + Installer），支持从 GitHub Release
                来源证明验签后一键在线升级与自动回滚，小规格云主机即可稳定运行。
              </p>
              <span className="deploy-note">所有插件均在只读根文件系统与非特权容器沙箱内运行。</span>
            </div>
            <div className="deploy-specs">
              {[
                ['server', '2 核 2 GB+', '推荐运行环境'],
                ['database', '独立库 + /data', '按需自动隔离'],
                ['shield', 'SLSA 来源验签', '系统一键升级'],
              ].map(([ic, title, desc]) => (
                <div key={title}>
                  <Icon name={ic} size={23} />
                  <strong>{title}</strong>
                  <small>{desc}</small>
                </div>
              ))}
            </div>
          </section>
        </div>
      </main>

      <footer className="home-footer">
        <div className="home-container footer-grid">
          <div>
            <Brand />
            <p>面向自托管团队的 Next.js 插件与应用管理平台。</p>
            <small>CCVV AILAB V0.9.0 · Self-Hosted Lite</small>
          </div>
          <div>
            <h3>入口</h3>
            <a href="#apps">应用中心</a>
            <a href="#features">核心能力</a>
            <a href="/admin">管理控制台</a>
          </div>
          <div>
            <h3>开发者</h3>
            <a href="#developers">插件开发流程</a>
            <a href="/developer/guide.md" download>
              插件开发规范
            </a>
            <a href="/developer/manifest.json" download>
              Manifest 模板
            </a>
          </div>
          <div>
            <h3>平台</h3>
            <a href="#deployment">自托管架构</a>
            <a href="/api/health">健康状态接口</a>
            <a href="/legal/THIRD_PARTY_LICENSES.md">开源与版权</a>
            <a href="/legal/TRADEMARK.md">品牌说明</a>
          </div>
        </div>
        <div className="home-container footer-bottom">
          <span>CCVV AILAB</span>
          <span>Build independently. Run together.</span>
        </div>
      </footer>
    </div>
  );
}
