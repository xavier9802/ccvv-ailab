'use client';

import { useEffect, useState } from 'react';
import { safeAppUrl } from '../../lib/public-directory.mjs';
import {
  buildContainerLogLines,
  EXAMPLE_PREVIEW_APPS,
  extractAppSlug,
  formatAppVersion,
} from './data';
import type {
  ControlPlaneTab,
  PublicApp,
  TerminalLine,
  TerminalTokenTone,
} from './types';

export interface HeroControlPlaneProps {
  apps: readonly PublicApp[];
  loaded: boolean;
  error?: string;
  version?: string;
  adminHref?: string;
  domainLabel?: string;
}

const CONTROL_PLANE_TABS: readonly {
  id: ControlPlaneTab;
  num: string;
  label: string;
}[] = [
  { id: 'apps', num: '01', label: '应用目录' },
  { id: 'sso', num: '02', label: 'SSO' },
  { id: 'data', num: '03', label: '数据隔离' },
  { id: 'logs', num: '04', label: '实时日志' },
  { id: 'update', num: '05', label: '系统更新' },
];

function getToneClass(tone?: TerminalTokenTone): string | undefined {
  switch (tone) {
    case 'dim':
      return 't-dim';
    case 'ok':
      return 't-ok';
    case 'blue':
      return 't-blue';
    case 'amber':
      return 't-amber';
    case 'redact':
      return 't-redact';
    default:
      return undefined;
  }
}

export function HeroControlPlane({
  apps,
  loaded,
  error = '',
  version = 'V0.9.0',
  adminHref = '/admin',
  domainLabel = '同域统一入口',
}: HeroControlPlaneProps) {
  const [activeTab, setActiveTab] = useState<ControlPlaneTab>('apps');

  const isLoading = !loaded && !error;
  const isLive = loaded && apps.length > 0;
  const isExample = !isLive && !isLoading;
  const previewApps: readonly PublicApp[] = isLive
    ? apps.slice(0, 5)
    : EXAMPLE_PREVIEW_APPS;
  const logTargets: readonly PublicApp[] = isLive
    ? apps.slice(0, 6)
    : EXAMPLE_PREVIEW_APPS;

  const [selectedLogId, setSelectedLogId] = useState<string>(
    logTargets[0]?.id ?? EXAMPLE_PREVIEW_APPS[0].id,
  );

  useEffect(() => {
    if (logTargets.length === 0) {
      return;
    }
    const exists = logTargets.some((app) => app.id === selectedLogId);
    if (!exists) {
      setSelectedLogId(logTargets[0].id);
    }
  }, [logTargets, selectedLogId]);

  const activeLogApp =
    logTargets.find((app) => app.id === selectedLogId) ?? logTargets[0];
  const activeLogLines: readonly TerminalLine[] = activeLogApp
    ? buildContainerLogLines(activeLogApp)
    : [];

  return (
    <section className="hero-section band-grid" aria-label="平台概览与控制平面">
      <div className="container">
        <div className="hero-coord-strip">
          <div className="kicker-left">
            <span className="kicker-code">SYS.00</span>
            <span className="kicker-sep">/</span>
            <span>NEXT.JS PLUGIN &amp; APPLICATION PLATFORM</span>
          </div>
          <div>{version} · SELF-HOSTED LITE</div>
        </div>

        <div className="hero-center">
          <div className="release-pill">
            <span className="release-sq" aria-hidden="true" />
            <span>CCVV AILAB {version} · 轻量自托管 AI 应用与插件平台</span>
          </div>

          <h1 className="hero-h1">
            让团队的每个工具，
            <br />
            打包即<span>独立应用</span>
          </h1>

          <p className="hero-lead">
            面向自托管团队的一体化 Next.js
            插件平台：统一域名入口、独立数据库与持久化存储、一键接入平台
            SSO、实时容器日志与一键系统更新。
          </p>

          <div className="hero-cta-row">
            <a className="btn btn-primary" href="#apps">
              进入应用中心
              <svg
                width="14"
                height="14"
                viewBox="0 0 16 16"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                aria-hidden="true"
              >
                <path d="M3 8H13M9 4L13 8L9 12" />
              </svg>
            </a>
            <a className="btn btn-secondary" href={adminHref}>
              管理控制台
            </a>
          </div>

          <div className="hero-ledger" aria-label="平台核心特性">
            <div className="ledger-item">
              <span className="ledger-idx">01</span>
              <span>Plugin ZIP 2.0 极简打包</span>
            </div>
            <div className="ledger-item">
              <span className="ledger-idx">02</span>
              <span>独立数据库 &amp; /data</span>
            </div>
            <div className="ledger-item">
              <span className="ledger-idx">03</span>
              <span>一键统一 SSO</span>
            </div>
          </div>
        </div>

        {/* Panoramic Engineering Control Plane Window */}
        <div
          className="panoramic-stage reticle-frame"
          aria-label="全景交互式控制平面窗口"
        >
          <span className="reticle-corner rc-tl" aria-hidden="true" />
          <span className="reticle-corner rc-tr" aria-hidden="true" />
          <span className="reticle-corner rc-bl" aria-hidden="true" />
          <span className="reticle-corner rc-br" aria-hidden="true" />

          <div className="cp-topbar">
            <div className="cp-topbar-left">
              <svg
                width="14"
                height="14"
                viewBox="0 0 16 16"
                fill="none"
                stroke="#0860E6"
                strokeWidth="1.6"
                aria-hidden="true"
              >
                <rect x="1.5" y="2.5" width="13" height="11" rx="1" />
                <path d="M1.5 6H14.5M5.5 6V13.5" />
              </svg>
              <span>CONTROL PLANE // RUNTIME INSPECTOR</span>
              <span className="cp-domain-chip">{domainLabel}</span>
            </div>

            {isLoading ? (
              <span className="status-pill is-muted">
                <span className="status-dot" aria-hidden="true" />
                正在加载
              </span>
            ) : isExample ? (
              <span className="status-pill is-muted">
                <span className="status-dot" aria-hidden="true" />
                界面示意
              </span>
            ) : (
              <span className="status-pill">
                <span className="status-dot" aria-hidden="true" />
                RUNNING · {apps.length}/{apps.length} ONLINE
              </span>
            )}
          </div>

          <div className="cp-layout">
            {/* Left Navigation Rail */}
            <aside className="cp-rail" aria-label="控制平面模块导航">
              <div>
                <div className="cp-rail-head">INSPECTOR MODULES</div>
                <div
                  className="cp-rail-tabs"
                  role="tablist"
                  aria-label="控制平面视图切换"
                >
                  {CONTROL_PLANE_TABS.map((tab) => {
                    const isSelected = activeTab === tab.id;
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        className="cp-tab"
                        role="tab"
                        aria-selected={isSelected}
                        onClick={() => setActiveTab(tab.id)}
                      >
                        <span className="cp-tab-label">
                          <span className="cp-tab-num">{tab.num}</span>
                          {tab.label}
                        </span>
                        <span className="cp-tab-arrow" aria-hidden="true">
                          →
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="cp-rail-foot">
                <div>
                  STACK: <strong>DOCKER COMPOSE</strong>
                </div>
                <div>
                  SANDBOX: <strong>RO-ROOTFS</strong>
                </div>
              </div>
            </aside>

            {/* Wide Right Workspace */}
            <div className="cp-workspace">
              <div className="cp-kpis">
                <div className="kpi-cell">
                  <div className="kpi-label">已发布应用</div>
                  <div className="kpi-value accent">
                    {loaded ? String(apps.length) : '—'}
                  </div>
                </div>
                <div className="kpi-cell">
                  <div className="kpi-label">打包格式</div>
                  <div className="kpi-value">ZIP 2.0</div>
                </div>
                <div className="kpi-cell">
                  <div className="kpi-label">访问方式</div>
                  <div className="kpi-value">统一域名</div>
                </div>
                <div className="kpi-cell">
                  <div className="kpi-label">同域分发路径</div>
                  <div className="kpi-value accent path-val">
                    /apps/your-plugin
                  </div>
                </div>
              </div>

              <div className="cp-panes">
                {/* Pane 01: 应用目录 */}
                {activeTab === 'apps' && (
                  <div className="cp-pane" role="tabpanel">
                    <div className="rt-list">
                      {isLoading ? (
                        <div className="rt-loading" role="status">
                          正在同步已发布应用目录…
                        </div>
                      ) : (
                        <>
                          {previewApps.map((app) => {
                            const safeHref = safeAppUrl(app.url) || '#apps';
                            const isSameDomain = app.url.startsWith('/apps/');
                            return (
                              <div className="rt-row" key={app.id}>
                                <div className="rt-main">
                                  <div className="rt-title-line">
                                    <span className="rt-name">{app.name}</span>
                                    <span className="mono-tag">
                                      {isExample
                                        ? '—'
                                        : formatAppVersion(app.version)}
                                    </span>
                                    <span
                                      className={`status-pill${
                                        isExample ? ' is-muted' : ''
                                      }`}
                                    >
                                      <span
                                        className="status-dot"
                                        aria-hidden="true"
                                      />
                                      {isExample ? '示例' : '运行中'}
                                    </span>
                                  </div>
                                  <div className="rt-meta-line">
                                    <span className="rt-route">{app.url}</span>
                                    <span>·</span>
                                    <span>{app.category}</span>
                                    <span>·</span>
                                    <span>
                                      {isSameDomain ? 'RO-ROOTFS' : 'HTTPS 入口'}
                                    </span>
                                  </div>
                                </div>
                                <div className="rt-actions">
                                  {isExample ? (
                                    <a className="rt-open" href={adminHref}>
                                      前往发布 ↗
                                    </a>
                                  ) : (
                                    <a
                                      className="rt-open"
                                      href={safeHref}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                    >
                                      打开应用 ↗
                                    </a>
                                  )}
                                </div>
                              </div>
                            );
                          })}
                          {isLive && apps.length > previewApps.length && (
                            <div className="rt-more-row">
                              <span>
                                当前展示前 {previewApps.length} 个已发布应用，共{' '}
                                {apps.length} 个
                              </span>
                              <a className="rt-more-link" href="#apps">
                                查看全部应用 ↓
                              </a>
                            </div>
                          )}
                        </>
                      )}
                    </div>

                    <div className="cp-foot-note">
                      <span>
                        EDGE ROUTER: TRAEFIK // 同域子路径自动注册与健康探活
                      </span>
                      <span
                        style={{ color: 'var(--emerald)', fontWeight: 600 }}
                      >
                        SANDBOX: NON-ROOT · RO-ROOTFS
                      </span>
                    </div>
                  </div>
                )}

                {/* Pane 02: SSO */}
                {activeTab === 'sso' && (
                  <div className="cp-pane" role="tabpanel">
                    <div className="kv-grid">
                      <div className="kv-box">
                        <div className="kv-k">AUTH PROTOCOL</div>
                        <div
                          className="kv-v"
                          style={{ color: 'var(--cobalt)' }}
                        >
                          OAuth2 + PKCE (S256)
                        </div>
                      </div>
                      <div className="kv-box">
                        <div className="kv-k">CREDENTIAL POLICY</div>
                        <div className="kv-v">自动注入 · 插件免配密钥</div>
                      </div>
                    </div>

                    <div className="table-scroll">
                      <table className="spec-table">
                        <thead>
                          <tr>
                            <th>PLUGIN SLUG</th>
                            <th>CAPABILITY</th>
                            <th>CALLBACK ROUTE</th>
                            <th>MODE</th>
                          </tr>
                        </thead>
                        <tbody>
                          {previewApps.map((app) => {
                            const slug = extractAppSlug(app);
                            const normalizedRoute = app.url.startsWith('/apps/')
                              ? app.url.replace(/\/+$/, '')
                              : `/apps/${slug}`;
                            return (
                              <tr key={app.id}>
                                <td
                                  className="mono"
                                  style={{
                                    fontWeight: 600,
                                    color: 'var(--ink)',
                                  }}
                                >
                                  {slug}
                                </td>
                                <td className="mono">capabilities.auth</td>
                                <td
                                  className="mono"
                                  style={{ color: 'var(--cobalt)' }}
                                >
                                  {normalizedRoute}/api/auth
                                </td>
                                <td>
                                  <span
                                    className={`status-pill${
                                      isLive ? '' : ' is-muted'
                                    }`}
                                  >
                                    <span
                                      className="status-dot"
                                      aria-hidden="true"
                                    />
                                    {isLive ? 'SSO READY' : '示例'}
                                  </span>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>

                    <div className="cp-foot-note">
                      <span>
                        ENV INJECTED: AILAB_ISSUER_URL, AILAB_OAUTH_CLIENT_ID
                      </span>
                      <span style={{ color: 'var(--cobalt)', fontWeight: 600 }}>
                        ZERO CLIENT SECRET
                      </span>
                    </div>
                  </div>
                )}

                {/* Pane 03: 数据隔离 */}
                {activeTab === 'data' && (
                  <div className="cp-pane" role="tabpanel">
                    <div className="table-scroll">
                      <table className="spec-table">
                        <thead>
                          <tr>
                            <th>APP SLUG</th>
                            <th>POSTGRESQL ISOLATED DB</th>
                            <th>PERSISTENT VOLUME</th>
                            <th>UNINSTALL POLICY</th>
                          </tr>
                        </thead>
                        <tbody>
                          {previewApps.map((app) => {
                            const slug = extractAppSlug(app);
                            const dbName = `db_${slug.replace(/-/g, '_')}`;
                            const volumePath = `/data/${slug}`;
                            return (
                              <tr key={app.id}>
                                <td
                                  className="mono"
                                  style={{
                                    fontWeight: 600,
                                    color: 'var(--ink)',
                                  }}
                                >
                                  {slug}
                                </td>
                                <td
                                  className="mono"
                                  style={{ color: 'var(--cobalt)' }}
                                >
                                  {dbName}
                                </td>
                                <td className="mono">{volumePath}</td>
                                <td>
                                  <span className="mono-tag">
                                    保留 / 复用 / 销毁
                                  </span>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>

                    <div className="cp-foot-note">
                      <span>
                        ISOLATION: 每插件独立 PostgreSQL 账号与专属 /data 持久卷
                      </span>
                      <span>自动分配 · 按需清理</span>
                    </div>
                  </div>
                )}

                {/* Pane 04: 实时日志 */}
                {activeTab === 'logs' && (
                  <div className="cp-pane" role="tabpanel">
                    <div className="log-toolbar">
                      <div
                        className="log-switch"
                        role="group"
                        aria-label="切换日志容器"
                      >
                        {logTargets.map((app) => {
                          const slug = extractAppSlug(app);
                          return (
                            <button
                              key={app.id}
                              type="button"
                              className={`log-switch-btn${
                                activeLogApp?.id === app.id ? ' is-active' : ''
                              }`}
                              onClick={() => setSelectedLogId(app.id)}
                            >
                              {slug}
                            </button>
                          );
                        })}
                      </div>
                      <span
                        className="mono"
                        style={{
                          fontSize: '11px',
                          color: 'var(--ink-muted)',
                        }}
                      >
                        READ-ONLY · SANITIZED PREVIEW
                      </span>
                    </div>

                    <div className="terminal-well" aria-live="polite">
                      {activeLogLines.map((line, lineIdx) => (
                        <div key={lineIdx}>
                          {line.map((token, tokenIdx) => {
                            const cls = getToneClass(token.tone);
                            return cls ? (
                              <span key={tokenIdx} className={cls}>
                                {token.text}
                              </span>
                            ) : (
                              <span key={tokenIdx}>{token.text}</span>
                            );
                          })}
                        </div>
                      ))}
                    </div>

                    <div className="cp-foot-note">
                      <span>
                        示例脱敏日志视图 · 真实容器日志请在管理控制台运维抽屉查看
                      </span>
                      <a
                        href={adminHref}
                        style={{ color: 'var(--cobalt)', fontWeight: 600 }}
                      >
                        前往运维抽屉 ↗
                      </a>
                    </div>
                  </div>
                )}

                {/* Pane 05: 系统更新 */}
                {activeTab === 'update' && (
                  <div className="cp-pane" role="tabpanel">
                    <div className="kv-grid">
                      <div className="kv-box">
                        <div className="kv-k">CURRENT RELEASE</div>
                        <div
                          className="kv-v"
                          style={{ color: 'var(--cobalt)' }}
                        >
                          {version} · Self-Hosted Lite
                        </div>
                      </div>
                      <div className="kv-box">
                        <div className="kv-k">PROVENANCE ATTESTATION</div>
                        <div
                          className="kv-v"
                          style={{ color: 'var(--emerald)' }}
                        >
                          SLSA 来源证明验签
                        </div>
                      </div>
                    </div>

                    <div className="table-scroll">
                      <table className="spec-table">
                        <thead>
                          <tr>
                            <th>STACK SERVICE</th>
                            <th>ORCHESTRATION</th>
                            <th>ROLLBACK GUARD</th>
                          </tr>
                        </thead>
                        <tbody>
                          <tr>
                            <td
                              className="mono"
                              style={{
                                fontWeight: 600,
                                color: 'var(--ink)',
                              }}
                            >
                              traefik + postgres + core
                            </td>
                            <td>Docker Compose 统一编排</td>
                            <td>
                              <span className="status-pill">
                                <span
                                  className="status-dot"
                                  aria-hidden="true"
                                />
                                READY
                              </span>
                            </td>
                          </tr>
                          <tr>
                            <td
                              className="mono"
                              style={{
                                fontWeight: 600,
                                color: 'var(--ink)',
                              }}
                            >
                              ailab-installer
                            </td>
                            <td>GitHub Release 验签升级</td>
                            <td>
                              <span className="status-pill">
                                <span
                                  className="status-dot"
                                  aria-hidden="true"
                                />
                                自动回滚
                              </span>
                            </td>
                          </tr>
                        </tbody>
                      </table>
                    </div>

                    <div className="cp-foot-note">
                      <span>SOURCE: GITHUB RELEASE SLSA PROVENANCE</span>
                      <span>一键在线升级 · 故障自动回滚</span>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
