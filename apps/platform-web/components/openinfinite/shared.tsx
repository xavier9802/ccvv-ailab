'use client';

import Link from 'next/link';
import { PLATFORM_VERSION } from '../../../../packages/contracts/version.mjs';

export const REPO_URL = 'https://github.com/xavier9802/ccvv-ailab';
export const VERSION_NUM = PLATFORM_VERSION;
export const VERSION_TAG = `v${PLATFORM_VERSION}`;
export const VERSION_LABEL = `V${PLATFORM_VERSION}`;
export const RELEASE_URL = `${REPO_URL}/releases/tag/${VERSION_TAG}`;
export const DEPLOY_MANUAL_URL = `${REPO_URL}/blob/${VERSION_TAG}/infra/selfhost/README.md`;
export const APPS_HREF = '/applications';
export const ADMIN_HREF = '/admin';

export async function copyToClipboard(text: string): Promise<boolean> {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return false;
  }
  if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fallback to execCommand below for HTTP or restricted contexts
    }
  }
  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.setAttribute('readonly', 'true');
  textarea.style.position = 'fixed';
  textarea.style.opacity = '0';
  textarea.style.pointerEvents = 'none';
  document.body.appendChild(textarea);
  textarea.select();
  let ok = false;
  try {
    ok = document.execCommand('copy');
  } catch {
    ok = false;
  } finally {
    document.body.removeChild(textarea);
  }
  return ok;
}

export function OpenInfiniteHeader({
  active,
  signedIn,
}: {
  active: 'home' | 'applications';
  signedIn: boolean;
}) {
  const isApps = active === 'applications';
  return (
    <header className="oi-header">
      <nav className="oi-wrap oi-nav" aria-label="主导航">
        <Link href="/" className="oi-brand" aria-label="OpenInfinite 首页">
          <img
            className="oi-ccvv-mark"
            src="/brand/ccvv-horizontal.svg"
            alt="CCVV"
            width={108}
            height={24}
          />
          <span className="oi-brand-divider" aria-hidden="true" />
          <span>OpenInfinite</span>
        </Link>

        <div className="oi-links">
          {isApps && <Link href="/">首页</Link>}
          <Link href={APPS_HREF} aria-current={isApps ? 'page' : undefined}>
            应用中心
          </Link>
          {!isApps && <a href="#platform">平台能力</a>}
          <a href={isApps ? '/#workflow' : '#workflow'}>开发者</a>
          {!isApps && <a href="#architecture">架构</a>}
          <a href={RELEASE_URL} target="_blank" rel="noopener noreferrer">
            发行记录 ↗
          </a>
        </div>

        <div className="oi-mobile-links">
          <Link className="oi-mobile-link" href={isApps ? '/' : APPS_HREF}>
            {isApps ? '返回首页 ↗' : '应用中心 ↗'}
          </Link>
          <a className="oi-mobile-link" href={ADMIN_HREF}>
            {signedIn ? '控制台' : '登录'}
          </a>
        </div>

        <div className="oi-nav-actions">
          <a className="oi-btn oi-btn-light oi-navadmin" href={ADMIN_HREF}>
            {signedIn ? '控制台' : '登录'}
          </a>
          <a className="oi-btn oi-navcta" href={isApps ? '/#install' : '#install'}>
            开始部署 ↗
          </a>
        </div>
      </nav>
    </header>
  );
}

export function OpenInfiniteFooter({ active }: { active: 'home' | 'applications' }) {
  const isApps = active === 'applications';
  return (
    <footer className="oi-footer">
      <div className="oi-wrap">
        <div>
          <b>OpenInfinite</b>
          <div className="oi-mono oi-muted">
            A CCVV PRODUCT · {VERSION_LABEL} · SELF-HOSTED
          </div>
        </div>
        <div className="oi-footlinks">
          {isApps ? (
            <Link href="/">返回官网 ↗</Link>
          ) : (
            <Link href={APPS_HREF}>应用中心 ↗</Link>
          )}
          <a href={ADMIN_HREF}>管理控制台</a>
          <a href={REPO_URL} target="_blank" rel="noopener noreferrer">
            GitHub ↗
          </a>
          <a href={RELEASE_URL} target="_blank" rel="noopener noreferrer">
            {VERSION_LABEL} ↗
          </a>
          <a href="/legal/THIRD_PARTY_LICENSES.md">开源与版权</a>
          {!isApps && <a href="#top">回到顶部 ↑</a>}
        </div>
      </div>
    </footer>
  );
}
