'use client';

import type { RefObject } from 'react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { safeAppUrl } from '../../lib/public-directory.mjs';
import { AppEmblem } from './AppEmblem';
import { copyToClipboard } from './clipboard';
import { APP_CATEGORIES, formatAppVersion } from './data';
import type { AppCategory, AppViewMode, PublicApp } from './types';

export interface AppCenterSectionProps {
  apps: readonly PublicApp[];
  loaded: boolean;
  error: string;
  query: string;
  category: AppCategory;
  onQueryChange: (value: string) => void;
  onCategoryChange: (value: AppCategory) => void;
  onRetry: () => void;
  adminHref?: string;
  searchInputRef?: RefObject<HTMLInputElement | null>;
}

function getRuntimeTags(app: PublicApp): readonly string[] {
  if (app.url.startsWith('/apps/')) {
    return ['同域沙箱', 'RO-ROOTFS'];
  }
  return ['HTTPS 入口', '外部登记'];
}

export function AppCenterSection({
  apps,
  loaded,
  error,
  query,
  category,
  onQueryChange,
  onCategoryChange,
  onRetry,
  adminHref = '/admin',
  searchInputRef,
}: AppCenterSectionProps) {
  const [viewMode, setViewMode] = useState<AppViewMode>('grid');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const filteredApps = useMemo<readonly PublicApp[]>(() => {
    const normalized = query.trim().toLowerCase();
    return apps.filter((app) => {
      const matchCategory = category === '全部' || app.category === category;
      if (!matchCategory) {
        return false;
      }
      if (!normalized) {
        return true;
      }
      return [app.name, app.description, app.id, app.url, app.category, app.version].some(
        (field) => field.toLowerCase().includes(normalized),
      );
    });
  }, [apps, category, query]);

  async function handleCopyRoute(copyKey: string, routePath: string) {
    const ok = await copyToClipboard(routePath);
    if (!ok) {
      return;
    }
    setCopiedKey(copyKey);
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
    }
    copyTimerRef.current = window.setTimeout(() => {
      setCopiedKey(null);
      copyTimerRef.current = null;
    }, 1600);
  }

  function handleResetFilters() {
    onCategoryChange('全部');
    onQueryChange('');
  }

  function handleClearSearch() {
    onQueryChange('');
    searchInputRef?.current?.focus();
  }

  return (
    <section
      className="band-porcelain section-pad"
      id="apps"
      aria-labelledby="apps-heading"
    >
      <div className="container">
        <div className="section-kicker-bar">
          <div className="kicker-left">
            <span className="kicker-code">APP.01</span>
            <span className="kicker-sep">/</span>
            <span>PUBLISHED APPLICATION DIRECTORY</span>
          </div>
          <div>ROUTING PREFIX // /APPS/*</div>
        </div>

        <div className="section-header-row">
          <div>
            <h2 className="section-title" id="apps-heading">
              应用中心
            </h2>
            <p className="section-subtitle">
              所有已发布插件与业务系统汇聚于此，点击即可直达。
            </p>
          </div>

          <div className="apps-header-controls">
            <div className="apps-count-pill" role="status">
              {loaded ? `${filteredApps.length} 个已发布应用` : '正在加载…'}
            </div>
            <div
              className="view-toggle"
              role="group"
              aria-label="应用中心展示视图切换"
            >
              <button
                type="button"
                className="view-toggle-btn"
                aria-pressed={viewMode === 'grid'}
                onClick={() => setViewMode('grid')}
              >
                <svg
                  width="13"
                  height="13"
                  viewBox="0 0 14 14"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.4"
                  aria-hidden="true"
                >
                  <rect x="1.5" y="1.5" width="4.5" height="4.5" rx="0.6" />
                  <rect x="8" y="1.5" width="4.5" height="4.5" rx="0.6" />
                  <rect x="1.5" y="8" width="4.5" height="4.5" rx="0.6" />
                  <rect x="8" y="8" width="4.5" height="4.5" rx="0.6" />
                </svg>
                <span>卡片视图</span>
              </button>
              <button
                type="button"
                className="view-toggle-btn"
                aria-pressed={viewMode === 'list'}
                onClick={() => setViewMode('list')}
              >
                <svg
                  width="13"
                  height="13"
                  viewBox="0 0 14 14"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.4"
                  aria-hidden="true"
                >
                  <path d="M1.5 3.5H12.5M1.5 7H12.5M1.5 10.5H12.5" />
                </svg>
                <span>列表视图</span>
              </button>
            </div>
          </div>
        </div>

        <div className="apps-toolbar">
          <div className="search-box">
            <svg
              className="search-icon"
              viewBox="0 0 16 16"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
              aria-hidden="true"
            >
              <circle cx="7" cy="7" r="4.8" />
              <path d="M10.7 10.7L14 14" />
            </svg>
            <input
              ref={searchInputRef}
              id="catalog-search"
              type="text"
              className="search-input"
              value={query}
              onChange={(event) => onQueryChange(event.target.value)}
              placeholder="搜索应用名称、简介或标识"
              aria-label="搜索应用目录"
              autoComplete="off"
            />
            {query.trim().length > 0 && (
              <button
                type="button"
                className="search-clear"
                onClick={handleClearSearch}
                aria-label="清除搜索条件"
              >
                ×
              </button>
            )}
          </div>

          <div
            className="filter-tabs"
            role="group"
            aria-label="应用分类"
          >
            {APP_CATEGORIES.map((cat) => {
              const isActive = category === cat;
              return (
                <button
                  key={cat}
                  type="button"
                  aria-pressed={isActive}
                  className={`filter-tab${isActive ? ' is-active' : ''}`}
                  onClick={() => onCategoryChange(cat)}
                >
                  {cat}
                </button>
              );
            })}
          </div>
        </div>

        {error ? (
          <div className="apps-error" role="alert">
            <span className="apps-state-badge">CATALOG ERROR</span>
            <h3 className="apps-empty-title">{error}</h3>
            <p className="apps-empty-sub">
              请检查平台服务运行状态或网络连通性后重试。
            </p>
            <button
              type="button"
              className="btn btn-sm btn-secondary"
              onClick={onRetry}
            >
              重新加载
            </button>
          </div>
        ) : !loaded ? (
          <div className="apps-loading" role="status">
            <span className="apps-state-badge">SYNCING DIRECTORY</span>
            <div className="apps-empty-title">正在加载应用目录…</div>
            <p className="apps-empty-sub">
              正在从平台服务获取已发布插件与应用清单。
            </p>
          </div>
        ) : filteredApps.length > 0 ? (
          viewMode === 'grid' ? (
            <div className="apps-grid">
              {filteredApps.map((app) => {
                const copyKey = `card-${app.id}`;
                const isCopied = copiedKey === copyKey;
                const safeHref = safeAppUrl(app.url) || '#apps';
                const runtimeTags = getRuntimeTags(app);
                return (
                  <article key={app.id} className="app-card reticle-frame">
                    <span className="reticle-corner rc-tl" aria-hidden="true" />
                    <span className="reticle-corner rc-tr" aria-hidden="true" />
                    <span className="reticle-corner rc-bl" aria-hidden="true" />
                    <span className="reticle-corner rc-br" aria-hidden="true" />

                    <div>
                      <div className="app-card-top">
                        <AppEmblem app={app} size="card" />
                        <div>
                          <h3 className="app-name">{app.name}</h3>
                          <div className="app-meta-row">
                            <span className="mono-tag">{app.category}</span>
                            <span className="mono-tag">
                              {formatAppVersion(app.version)}
                            </span>
                            <span className="status-pill">
                              <span className="status-dot" aria-hidden="true" />
                              运行中
                            </span>
                          </div>
                        </div>
                      </div>

                      <div className="app-route-bar">
                        <span className="app-route-path" title={app.url}>
                          {app.url}
                        </span>
                        <button
                          type="button"
                          className={`mini-copy-btn${isCopied ? ' copied' : ''}`}
                          onClick={() => handleCopyRoute(copyKey, app.url)}
                        >
                          {isCopied ? '已复制' : '复制路径'}
                        </button>
                      </div>

                      <p className="app-desc">
                        {app.description || '暂无应用介绍'}
                      </p>
                    </div>

                    <div className="app-card-foot">
                      <div className="app-tech-tags">
                        {runtimeTags.map((tag) => (
                          <span key={tag} className="app-tech-chip">
                            {tag}
                          </span>
                        ))}
                      </div>
                      <a
                        className="btn btn-sm btn-primary"
                        href={safeHref}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        打开应用 ↗
                      </a>
                    </div>
                  </article>
                );
              })}
            </div>
          ) : (
            <div className="apps-list-wrap" aria-label="已发布应用列表视图">
              <table className="apps-table">
                <thead>
                  <tr>
                    <th>应用名称与简介</th>
                    <th>分类 / 版本</th>
                    <th>状态</th>
                    <th>访问入口路径</th>
                    <th>运行模式</th>
                    <th style={{ textAlign: 'right' }}>操作</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredApps.map((app) => {
                    const copyKey = `list-${app.id}`;
                    const isCopied = copiedKey === copyKey;
                    const safeHref = safeAppUrl(app.url) || '#apps';
                    const runtimeTags = getRuntimeTags(app);
                    return (
                      <tr key={app.id}>
                        <td>
                          <div className="list-app-cell">
                            <AppEmblem app={app} size="list" />
                            <div>
                              <div className="list-app-title">{app.name}</div>
                              <div className="list-app-desc">
                                {app.description || '暂无应用介绍'}
                              </div>
                            </div>
                          </div>
                        </td>
                        <td>
                          <div
                            style={{
                              display: 'flex',
                              alignItems: 'center',
                              gap: '6px',
                              flexWrap: 'nowrap',
                            }}
                          >
                            <span className="mono-tag">{app.category}</span>
                            <span className="mono-tag">
                              {formatAppVersion(app.version)}
                            </span>
                          </div>
                        </td>
                        <td>
                          <span className="status-pill">
                            <span className="status-dot" aria-hidden="true" />
                            运行中
                          </span>
                        </td>
                        <td>
                          <div className="list-route-wrap">
                            <span className="list-route-code" title={app.url}>
                              {app.url}
                            </span>
                            <button
                              type="button"
                              className={`mini-copy-btn${
                                isCopied ? ' copied' : ''
                              }`}
                              onClick={() => handleCopyRoute(copyKey, app.url)}
                            >
                              {isCopied ? '已复制' : '复制'}
                            </button>
                          </div>
                        </td>
                        <td>
                          <div className="app-tech-tags">
                            {runtimeTags.map((tag) => (
                              <span key={tag} className="app-tech-chip">
                                {tag}
                              </span>
                            ))}
                          </div>
                        </td>
                        <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                          <a
                            className="btn btn-sm btn-primary"
                            href={safeHref}
                            target="_blank"
                            rel="noopener noreferrer"
                          >
                            打开应用 ↗
                          </a>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )
        ) : apps.length > 0 ? (
          <div className="apps-empty">
            <span className="apps-state-badge">NO MATCHES</span>
            <h3 className="apps-empty-title">暂无符合条件的应用</h3>
            <p className="apps-empty-sub">试试其他关键词或切换分类。</p>
            <button
              type="button"
              className="btn btn-sm btn-secondary"
              onClick={handleResetFilters}
            >
              清除筛选
            </button>
          </div>
        ) : (
          <div className="apps-empty">
            <span className="apps-state-badge">EMPTY CATALOG</span>
            <h3 className="apps-empty-title">你的应用生态，从这里开始</h3>
            <p className="apps-empty-sub">
              管理员在控制台上传插件包或登记外部应用并发布后，将自动展示在此。
            </p>
            <a className="btn btn-sm btn-secondary" href={adminHref}>
              前往管理控制台 →
            </a>
          </div>
        )}

        <div className="publish-banner reticle-frame">
          <span className="reticle-corner rc-tl" aria-hidden="true" />
          <span className="reticle-corner rc-tr" aria-hidden="true" />
          <span className="reticle-corner rc-bl" aria-hidden="true" />
          <span className="reticle-corner rc-br" aria-hidden="true" />

          <div className="publish-left">
            <span className="publish-badge">DEPLOY // ZIP 2.0</span>
            <div>
              <div className="publish-title">
                部署新插件 — 上传 Plugin ZIP 2.0 秒级上线
              </div>
              <div className="publish-sub">
                本地执行 <span className="mono">ailab pack .</span>{' '}
                生成标准插件包，在管理控制台上传即可自动分配同域路由与隔离资源。
              </div>
            </div>
          </div>
          <div className="publish-actions">
            <a className="btn btn-sm btn-secondary" href="#developers">
              查看插件开发流程
            </a>
            <a className="btn btn-sm btn-primary" href={adminHref}>
              前往控制台上传
            </a>
          </div>
        </div>
      </div>
    </section>
  );
}
