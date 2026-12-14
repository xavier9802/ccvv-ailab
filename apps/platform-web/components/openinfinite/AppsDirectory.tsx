'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { readPublicDirectory, safeAppUrl } from '../../lib/public-directory.mjs';
import {
  ADMIN_HREF,
  OpenInfiniteFooter,
  OpenInfiniteHeader,
  VERSION_LABEL,
  copyToClipboard,
} from './shared';

type PublicApp = {
  id: string;
  name: string;
  category: string;
  description: string;
  version: string;
  url: string;
  icon?: string;
};

const BASE_CATEGORIES = ['全部', '办公效率', '知识管理', '内容运营', '开发工具', '其他'] as const;

const CATEGORY_ICON_MAP: Record<string, string> = {
  办公效率: 'compass',
  知识管理: 'book',
  内容运营: 'sparkles',
  开发工具: 'bot',
  其他: 'box',
};

const ICON_SVG: Record<string, ReactNode> = {
  compass: (
    <>
      <circle cx="16" cy="16" r="12" />
      <path d="m21 11-3 7-7 3 3-7z" />
    </>
  ),
  book: (
    <path d="M16 8c-4-3-8-4-13-2v20c5-2 9-1 13 2 4-3 8-4 13-2V6c-5-2-9-1-13 2zm0 0v20" />
  ),
  bot: (
    <>
      <rect x="5" y="10" width="22" height="18" rx="4" />
      <path d="M16 10V5m-3 0h6M1 18h4m22 0h4M10 22h12" />
      <circle cx="11" cy="16" r="1" />
      <circle cx="21" cy="16" r="1" />
    </>
  ),
  sparkles: (
    <path d="M16 2l3 10 10 4-10 3-3 11-4-11-10-3 10-4z" />
  ),
  box: (
    <path d="m16 3 12 7v13l-12 7-12-7V10zm-12 7 12 7 12-7m-12 7v13" />
  ),
  code: (
    <path d="m11 10-6 6 6 6m10-12 6 6-6 6m-3-16-4 20" />
  ),
  database: (
    <path d="M7 9c0 2.8 4 5 9 5s9-2.2 9-5-4-5-9-5-9 2.2-9 5Zm0 0v14c0 2.8 4 5 9 5s9-2.2 9-5V9M7 16c0 2.8 4 5 9 5s9-2.2 9-5" />
  ),
  shield: (
    <path d="M16 4 6 8v7c0 6.5 4.2 11.2 10 13 5.8-1.8 10-6.5 10-13V8L16 4Zm-4 12 3 3 6-7" />
  ),
  terminal: (
    <>
      <rect x="4" y="6" width="24" height="20" rx="3" />
      <path d="m9 13 4 3-4 3m6 0h7" />
    </>
  ),
  grid: (
    <>
      <rect x="5" y="5" width="9" height="9" rx="1.5" />
      <rect x="18" y="5" width="9" height="9" rx="1.5" />
      <rect x="5" y="18" width="9" height="9" rx="1.5" />
      <rect x="18" y="18" width="9" height="9" rx="1.5" />
    </>
  ),
};

const RELATIVE_IMAGE_ICON_RE =
  /^\/(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-]+\.(?:svg|png|webp|jpg|jpeg|ico)$/;

function resolveSameDomainIcon(app: PublicApp): string | null {
  if (!app.icon || !app.url.startsWith('/apps/')) return null;
  if (!RELATIVE_IMAGE_ICON_RE.test(app.icon)) return null;
  const match = app.url.match(/^\/apps\/[^/?#]+/);
  return match ? `${match[0]}${app.icon}` : null;
}

function AppEmblem({ app }: { app: PublicApp }) {
  const [imgFailed, setImgFailed] = useState(false);
  const imgSrc = resolveSameDomainIcon(app);

  if (imgSrc && !imgFailed) {
    return (
      <div className="oi-emblem">
        <img src={imgSrc} alt="" onError={() => setImgFailed(true)} />
      </div>
    );
  }

  const key = app.icon?.trim();
  if (key && ICON_SVG[key]) {
    return (
      <div className="oi-emblem">
        <svg viewBox="0 0 32 32" aria-hidden="true">
          {ICON_SVG[key]}
        </svg>
      </div>
    );
  }

  if (key && !key.startsWith('/') && !/^[a-z][a-z0-9-]{1,23}$/.test(key)) {
    return (
      <div className="oi-emblem" aria-hidden="true">
        <span className="oi-emblem-emoji">{key}</span>
      </div>
    );
  }

  const fallbackKey = CATEGORY_ICON_MAP[app.category] || 'box';
  return (
    <div className="oi-emblem">
      <svg viewBox="0 0 32 32" aria-hidden="true">
        {ICON_SVG[fallbackKey] || ICON_SVG.box}
      </svg>
    </div>
  );
}

export default function AppsDirectory() {
  const [apps, setApps] = useState<PublicApp[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [signedIn, setSignedIn] = useState(false);
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<string>('全部');
  const [view, setView] = useState<'grid' | 'list'>('grid');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const searchRef = useRef<HTMLInputElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const loadDirectory = useCallback(async (externalSignal?: AbortSignal) => {
    if (!externalSignal) {
      abortRef.current?.abort();
    }
    const localController = externalSignal ? null : new AbortController();
    if (localController) {
      abortRef.current = localController;
    }
    const signal = externalSignal ?? localController?.signal;

    setLoading(true);
    setError('');
    try {
      const res = await fetch('/api/platform', {
        cache: 'no-store',
        credentials: 'same-origin',
        signal,
      });
      if (!res.ok) throw new Error('目录请求失败');
      const data = (await res.json()) as { user?: unknown; apps?: unknown; publicApps?: unknown };
      const list = readPublicDirectory(data) as PublicApp[];
      setApps(list);
      setSignedIn(Boolean(data.user));
    } catch (err: unknown) {
      if (err instanceof Error && err.name === 'AbortError') return;
      setApps([]);
      setError('暂时无法获取应用目录，请稍后重试。');
    } finally {
      if (!signal?.aborted) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void loadDirectory(controller.signal);
    return () => {
      controller.abort();
      abortRef.current?.abort();
    };
  }, [loadDirectory]);

  const categories = [
    ...BASE_CATEGORIES,
    ...Array.from(
      new Set(
        apps
          .map((a) => a.category)
          .filter((c) => !(BASE_CATEGORIES as readonly string[]).includes(c))
      )
    ),
  ];

  const trimmedQuery = query.trim().toLowerCase();
  const filtered = apps.filter(
    (a) =>
      (category === '全部' || a.category === category) &&
      (!trimmedQuery ||
        [a.name, a.description, a.id, a.url, a.category, a.version].some((field) =>
          field.toLowerCase().includes(trimmedQuery)
        ))
  );

  async function handleCopyPath(id: string, url: string) {
    const ok = await copyToClipboard(url);
    if (!ok) return;
    setCopiedId(id);
    window.setTimeout(() => {
      setCopiedId((prev) => (prev === id ? null : prev));
    }, 1200);
  }

  const sourceClass = error
    ? 'oi-source oi-source-error'
    : !loading
      ? 'oi-source oi-source-live'
      : 'oi-source';

  const sourceLabel = loading
    ? '正在加载平台目录…'
    : error
      ? '平台目录未连接'
      : '平台公开应用目录';

  return (
    <div className="oi-site" id="top">
      <a className="oi-skip-link" href="#main">
        跳到主要内容
      </a>

      <OpenInfiniteHeader active="applications" signedIn={signedIn} />

      <main id="main" className="oi-apps-main">
        <section className="oi-wrap oi-app-intro">
          <div className="oi-meta oi-mono">
            <span>CCVV / APPLICATION DIRECTORY</span>
            <span>{VERSION_LABEL} · SELF-HOSTED</span>
          </div>

          <div className="oi-intro-grid">
            <div>
              <div className="oi-mono oi-muted">01 / EXPLORE APPLICATIONS</div>
              <h1>
                Applications.
                <span>应用中心</span>
              </h1>
              <p>一个入口，连接你的应用生态。发现并访问当前实例已发布的应用与业务系统。</p>
            </div>
            <aside className="oi-intro-aside">
              <div className="oi-mono oi-muted">INDEPENDENT APPS · ONE PORTAL</div>
              <b>应用独立，体验统一。</b>
              <p>
                统一目录与访问入口，应用按平台授权独立运行。实际可见范围由平台账号及发布权限决定。
              </p>
            </aside>
          </div>
        </section>

        <section className="oi-wrap oi-directory" aria-label="应用目录">
          <div className="oi-directory-top">
            <div className={sourceClass}>
              <i aria-hidden="true" />
              <span>{sourceLabel}</span>
            </div>
            <div className="oi-mode-actions">
              <button
                type="button"
                className="oi-textbtn"
                disabled={loading}
                onClick={() => void loadDirectory()}
              >
                刷新目录
              </button>
              <a className="oi-textbtn" href={ADMIN_HREF}>
                {signedIn ? '管理控制台' : '管理员登录'}
              </a>
            </div>
          </div>

          <div className="oi-toolbar">
            <div className="oi-search">
              <svg viewBox="0 0 24 24" stroke="currentColor" fill="none" strokeWidth="1.6" aria-hidden="true">
                <circle cx="10.5" cy="10.5" r="6.5" />
                <path d="m16 16 5 5" />
              </svg>
              <input
                ref={searchRef}
                type="search"
                placeholder="搜索应用名称、简介或标识"
                aria-label="搜索应用目录"
                autoComplete="off"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
              {query && (
                <button
                  type="button"
                  className="oi-search-clear"
                  aria-label="清除搜索"
                  onClick={() => {
                    setQuery('');
                    searchRef.current?.focus();
                  }}
                >
                  ×
                </button>
              )}
            </div>

            <div className="oi-switch" role="group" aria-label="视图">
              <button
                type="button"
                aria-pressed={view === 'grid'}
                onClick={() => setView('grid')}
              >
                <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" aria-hidden="true">
                  <rect x="1" y="1" width="6" height="6" />
                  <rect x="9" y="1" width="6" height="6" />
                  <rect x="1" y="9" width="6" height="6" />
                  <rect x="9" y="9" width="6" height="6" />
                </svg>
                卡片视图
              </button>
              <button
                type="button"
                aria-pressed={view === 'list'}
                onClick={() => setView('list')}
              >
                <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" aria-hidden="true">
                  <path d="M2 3h12M2 8h12M2 13h12" />
                </svg>
                列表视图
              </button>
            </div>
          </div>

          <div className="oi-filters" role="group" aria-label="应用分类">
            {categories.map((c) => (
              <button
                key={c}
                type="button"
                className="oi-filter"
                aria-pressed={category === c}
                onClick={() => setCategory(c)}
              >
                {c}
              </button>
            ))}
          </div>

          <div className="oi-result-head">
            <b role="status">
              {loading ? '正在同步…' : error ? '目录不可用' : `${filtered.length} 个已发布应用`}
            </b>
            <span className="oi-mono">DIRECTORY / APPS</span>
          </div>

          <div className={view === 'list' ? 'oi-cards oi-list' : 'oi-cards'}>
            {loading ? (
              <div className="oi-empty" role="status">
                <div className="oi-mono oi-muted">SYNCING DIRECTORY</div>
                <h3>正在加载应用目录</h3>
                <p>正在请求平台公开目录接口。</p>
              </div>
            ) : error ? (
              <div className="oi-empty" role="alert">
                <div className="oi-mono oi-muted">CATALOG UNAVAILABLE</div>
                <h3>暂时无法获取应用目录</h3>
                <p>{error}</p>
                <div className="oi-empty-actions">
                  <button
                    type="button"
                    className="oi-textbtn"
                    onClick={() => void loadDirectory()}
                  >
                    重新加载
                  </button>
                </div>
              </div>
            ) : filtered.length === 0 ? (
              <div className="oi-empty">
                <div className="oi-mono oi-muted">NO RESULTS</div>
                <h3>{trimmedQuery || category !== '全部' ? '未找到匹配应用' : '暂无已发布应用'}</h3>
                <p>
                  {trimmedQuery || category !== '全部'
                    ? '调整关键词或清除筛选条件。'
                    : '应用经管理员在管理控制台发布后会显示在这里。'}
                </p>
                <div className="oi-empty-actions">
                  {trimmedQuery || category !== '全部' ? (
                    <button
                      type="button"
                      className="oi-textbtn"
                      onClick={() => {
                        setCategory('全部');
                        setQuery('');
                      }}
                    >
                      清除筛选
                    </button>
                  ) : (
                    <>
                      <button
                        type="button"
                        className="oi-textbtn"
                        onClick={() => void loadDirectory()}
                      >
                        刷新目录
                      </button>
                      <a className="oi-textbtn" href={ADMIN_HREF}>
                        前往管理控制台 ↗
                      </a>
                    </>
                  )}
                </div>
              </div>
            ) : (
              filtered.map((app) => {
                const href = safeAppUrl(app.url) || '#';
                const versionText = /^v/i.test(app.version) ? app.version : `v${app.version}`;
                return (
                  <article className="oi-app-card" key={app.id}>
                    <div className="oi-card-top">
                      <AppEmblem app={app} />
                      <div className="oi-card-heading">
                        <h3 className="oi-app-title">{app.name}</h3>
                        <div className="oi-app-meta">{`${app.category} · ${versionText}`}</div>
                      </div>
                    </div>

                    <p className="oi-desc">{app.description || '暂无应用介绍'}</p>

                    <div className="oi-route">
                      <code title={app.url}>{app.url}</code>
                      <button
                        type="button"
                        onClick={() => void handleCopyPath(app.id, app.url)}
                      >
                        {copiedId === app.id ? '已复制' : '复制路径'}
                      </button>
                    </div>

                    <div className="oi-card-foot">
                      <span className="oi-route-kind">
                        {app.url.startsWith('/apps/') ? '同域应用' : '外部 HTTPS 入口'}
                      </span>
                      <a
                        className="oi-open"
                        href={href}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        打开应用 ↗
                      </a>
                    </div>
                  </article>
                );
              })
            )}
          </div>

          <div className="oi-bottom-note">
            <div>
              <h3>构建你自己的应用生态。</h3>
              <p>使用 App Builder Skill 与 Plugin ZIP 2.0 开发应用，由管理员审核发布后进入目录。</p>
            </div>
            <Link className="oi-btn oi-btn-light" href="/#workflow">
              开发者指南 ↗
            </Link>
          </div>
        </section>
      </main>

      <OpenInfiniteFooter active="applications" />
    </div>
  );
}
