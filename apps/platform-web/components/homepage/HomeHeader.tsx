'use client';

import { useEffect, useState } from 'react';
import { BrandMark } from './BrandMark';

export interface HomeHeaderProps {
  version?: string;
  adminHref?: string;
  signedIn: boolean;
  onOpenCommandPalette: () => void;
}

export function HomeHeader({
  version = 'V0.9.0',
  adminHref = '/admin',
  signedIn,
  onOpenCommandPalette,
}: HomeHeaderProps) {
  const [drawerOpen, setDrawerOpen] = useState<boolean>(false);

  useEffect(() => {
    function handleResize() {
      if (window.innerWidth > 960) {
        setDrawerOpen(false);
      }
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        setDrawerOpen(false);
      }
    }

    window.addEventListener('resize', handleResize);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('resize', handleResize);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, []);

  function handleOpenCmd() {
    setDrawerOpen(false);
    onOpenCommandPalette();
  }

  function closeDrawer() {
    setDrawerOpen(false);
  }

  return (
    <>
      <header className="site-header">
        <div className="container header-inner">
          <a href="#top" className="brand-link" aria-label="CCVV AILAB 首页">
            <BrandMark />
            <span className="brand-text-wrap">
              <span className="brand-wordmark">CCVV AILAB</span>
              <span className="brand-ver">{version}</span>
            </span>
          </a>

          <nav className="main-nav" aria-label="主导航">
            <a className="nav-link" href="#apps">
              应用中心
            </a>
            <a className="nav-link" href="#features">
              核心能力
            </a>
            <a className="nav-link" href="#developers">
              插件开发
            </a>
            <a className="nav-link" href="#deployment">
              自托管架构
            </a>
            <a className="nav-link" href="/developer/guide.md" download>
              开发规范
              <svg
                className="nav-ext-icon"
                viewBox="0 0 12 12"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
                aria-hidden="true"
              >
                <path d="M6 2.2V8.2M3.5 5.8L6 8.3L8.5 5.8M2.5 10H9.5" />
              </svg>
            </a>
          </nav>

          <div className="header-actions">
            <button
              type="button"
              className="cmd-trigger"
              onClick={handleOpenCmd}
              aria-label="快捷检索与跳转"
            >
              <svg
                width="13"
                height="13"
                viewBox="0 0 16 16"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.6"
                aria-hidden="true"
              >
                <circle cx="7" cy="7" r="4.8" />
                <path d="M10.7 10.7L14 14" />
              </svg>
              <span>快捷检索</span>
              <span className="kbd-badge">⌘K</span>
            </button>
            <a className="btn btn-sm btn-secondary" href={adminHref}>
              {signedIn ? '控制台' : '登录'}
            </a>
            <a className="btn btn-sm btn-primary" href="#apps">
              应用中心
            </a>
            <button
              type="button"
              className="mobile-menu-btn"
              onClick={() => setDrawerOpen((prev) => !prev)}
              aria-label={drawerOpen ? '关闭导航菜单' : '展开导航菜单'}
              aria-expanded={drawerOpen}
              aria-controls="ailab-mobile-drawer"
            >
              <svg
                width="18"
                height="18"
                viewBox="0 0 18 18"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.6"
                aria-hidden="true"
              >
                {drawerOpen ? (
                  <path d="M4 4L14 14M14 4L4 14" />
                ) : (
                  <path d="M2.5 5H15.5M2.5 9H15.5M2.5 13H15.5" />
                )}
              </svg>
            </button>
          </div>
        </div>
      </header>

      <div
        id="ailab-mobile-drawer"
        className={`mobile-drawer${drawerOpen ? ' is-open' : ''}`}
        aria-hidden={!drawerOpen}
      >
        <nav className="mobile-drawer-inner" aria-label="移动导航">
          <a className="mobile-nav-link" href="#apps" onClick={closeDrawer}>
            <span>应用中心</span>
            <span
              className="mono"
              style={{ fontSize: '11px', color: 'var(--ink-faint)' }}
            >
              APP.01
            </span>
          </a>
          <a className="mobile-nav-link" href="#features" onClick={closeDrawer}>
            <span>核心能力</span>
            <span
              className="mono"
              style={{ fontSize: '11px', color: 'var(--ink-faint)' }}
            >
              CAP.02
            </span>
          </a>
          <a
            className="mobile-nav-link"
            href="#developers"
            onClick={closeDrawer}
          >
            <span>插件开发</span>
            <span
              className="mono"
              style={{ fontSize: '11px', color: 'var(--ink-faint)' }}
            >
              DEV.03
            </span>
          </a>
          <a
            className="mobile-nav-link"
            href="#deployment"
            onClick={closeDrawer}
          >
            <span>自托管架构</span>
            <span
              className="mono"
              style={{ fontSize: '11px', color: 'var(--ink-faint)' }}
            >
              ARCH.04
            </span>
          </a>
          <a
            className="mobile-nav-link"
            href="/developer/guide.md"
            download
            onClick={closeDrawer}
          >
            <span>下载开发规范</span>
            <span
              className="mono"
              style={{ fontSize: '11px', color: 'var(--cobalt)' }}
            >
              ↓
            </span>
          </a>
          <div className="mobile-drawer-actions">
            <a
              className="btn btn-sm btn-secondary"
              href={adminHref}
              onClick={closeDrawer}
            >
              {signedIn ? '管理控制台' : '登录控制台'}
            </a>
            <a
              className="btn btn-sm btn-primary"
              href="#apps"
              onClick={closeDrawer}
            >
              进入应用中心
            </a>
          </div>
        </nav>
      </div>
    </>
  );
}
