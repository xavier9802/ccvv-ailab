'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { safeAppUrl } from '../../lib/public-directory.mjs';
import { formatAppVersion } from './data';
import type { PublicApp } from './types';

export interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
  apps: readonly PublicApp[];
  signedIn: boolean;
  adminHref?: string;
  onFocusAppSearch?: () => void;
}

interface JumpItem {
  id: string;
  label: string;
  sub: string;
  href: string;
  external?: boolean;
  download?: boolean;
  focusSearch?: boolean;
}

export function CommandPalette({
  open,
  onClose,
  apps,
  signedIn,
  adminHref = '/admin',
  onFocusAppSearch,
}: CommandPaletteProps) {
  const [query, setQuery] = useState<string>('');
  const [activeIndex, setActiveIndex] = useState<number>(0);
  const inputRef = useRef<HTMLInputElement>(null);

  const allItems = useMemo<readonly JumpItem[]>(() => {
    const appItems: JumpItem[] = apps.map((app) => {
      const safeHref = safeAppUrl(app.url) || '#apps';
      return {
        id: `app-${app.id}`,
        label: app.name,
        sub: `${app.url} · ${formatAppVersion(app.version)}`,
        href: safeHref,
        external: safeHref !== '#apps',
      };
    });

    const sectionItems: JumpItem[] = [
      {
        id: 'sec-apps-search',
        label: '在应用中心中搜索筛选',
        sub: '#apps · 聚焦搜索框',
        href: '#apps',
        focusSearch: true,
      },
      {
        id: 'sec-features',
        label: '核心能力矩阵',
        sub: '#features · ZIP 2.0 / 隔离存储 / SSO / 运维',
        href: '#features',
      },
      {
        id: 'sec-developers',
        label: '标准插件开发流程',
        sub: '#developers · 5 步 CLI 流水线',
        href: '#developers',
      },
      {
        id: 'sec-deployment',
        label: '自托管架构拓扑',
        sub: '#deployment · Docker Compose & SLSA',
        href: '#deployment',
      },
      {
        id: 'route-admin',
        label: signedIn ? '管理控制台' : '登录 / 管理控制台',
        sub: `${adminHref} · 应用发布与运维管理`,
        href: adminHref,
      },
      {
        id: 'doc-guide',
        label: '下载插件开发规范',
        sub: '/developer/guide.md',
        href: '/developer/guide.md',
        download: true,
      },
      {
        id: 'doc-manifest',
        label: '下载 Manifest 模板',
        sub: '/developer/manifest.json',
        href: '/developer/manifest.json',
        download: true,
      },
    ];

    return [...appItems, ...sectionItems];
  }, [apps, adminHref, signedIn]);

  const filteredItems = useMemo<readonly JumpItem[]>(() => {
    const normalized = query.trim().toLowerCase();
    if (!normalized) {
      return allItems;
    }
    return allItems.filter((item) =>
      `${item.label} ${item.sub}`.toLowerCase().includes(normalized),
    );
  }, [allItems, query]);

  useEffect(() => {
    if (!open) {
      return;
    }
    setQuery('');
    setActiveIndex(0);
    const frameId = window.requestAnimationFrame(() => {
      inputRef.current?.focus();
    });
    return () => window.cancelAnimationFrame(frameId);
  }, [open]);

  useEffect(() => {
    if (activeIndex >= filteredItems.length) {
      setActiveIndex(0);
    }
  }, [filteredItems.length, activeIndex]);

  function executeItem(item: JumpItem) {
    onClose();

    if (item.download) {
      const link = document.createElement('a');
      link.href = item.href;
      link.setAttribute('download', '');
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      return;
    }

    if (item.external) {
      window.open(item.href, '_blank', 'noopener,noreferrer');
      return;
    }

    if (item.href.startsWith('#')) {
      const target = document.getElementById(item.href.slice(1));
      if (target) {
        target.scrollIntoView({ behavior: 'smooth' });
      }
      if (item.focusSearch && onFocusAppSearch) {
        window.setTimeout(() => {
          onFocusAppSearch();
        }, 260);
      }
      return;
    }

    window.location.assign(item.href);
  }

  function handleInputKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'Escape') {
      event.preventDefault();
      onClose();
      return;
    }

    if (filteredItems.length === 0) {
      return;
    }

    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setActiveIndex((prev) => (prev + 1) % filteredItems.length);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActiveIndex(
        (prev) => (prev - 1 + filteredItems.length) % filteredItems.length,
      );
    } else if (event.key === 'Enter') {
      event.preventDefault();
      const selected = filteredItems[activeIndex];
      if (selected) {
        executeItem(selected);
      }
    }
  }

  if (!open) {
    return null;
  }

  return (
    <div
      className="cmd-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="ailab-cmd-input"
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <div className="cmd-dialog">
        <div className="cmd-input-wrap">
          <svg
            width="15"
            height="15"
            viewBox="0 0 16 16"
            fill="none"
            stroke="#64748B"
            strokeWidth="1.6"
            aria-hidden="true"
          >
            <circle cx="7" cy="7" r="4.8" />
            <path d="M10.7 10.7L14 14" />
          </svg>
          <input
            ref={inputRef}
            id="ailab-cmd-input"
            type="text"
            className="cmd-input"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setActiveIndex(0);
            }}
            onKeyDown={handleInputKeyDown}
            placeholder="快速跳转至应用、页面章节或开发者文档..."
            autoComplete="off"
          />
          <span className="kbd-badge">ESC</span>
        </div>

        <div className="cmd-list" role="listbox" aria-label="快捷跳转列表">
          {filteredItems.length === 0 ? (
            <div className="cmd-empty">未找到匹配入口</div>
          ) : (
            filteredItems.map((item, index) => {
              const isSelected = index === activeIndex;
              return (
                <a
                  key={item.id}
                  href={item.href}
                  download={item.download ? true : undefined}
                  target={item.external ? '_blank' : undefined}
                  rel={item.external ? 'noopener noreferrer' : undefined}
                  role="option"
                  aria-selected={isSelected}
                  className={`cmd-item${isSelected ? ' is-active' : ''}`}
                  onMouseEnter={() => setActiveIndex(index)}
                  onClick={(event) => {
                    if (item.focusSearch) {
                      onClose();
                      if (onFocusAppSearch) {
                        window.setTimeout(() => {
                          onFocusAppSearch();
                        }, 260);
                      }
                      return;
                    }
                    if (!item.external && !item.download && item.href.startsWith('#')) {
                      event.preventDefault();
                      executeItem(item);
                      return;
                    }
                    onClose();
                  }}
                >
                  <span>{item.label}</span>
                  <span className="cmd-item-sub">{item.sub}</span>
                </a>
              );
            })
          )}
        </div>

        <div className="cmd-footer">
          <span>QUICK JUMP // CCVV AILAB</span>
          <span>↑↓ 选择 · Enter 直达 · ESC 关闭</span>
        </div>
      </div>
    </div>
  );
}
