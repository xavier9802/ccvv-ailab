'use client';

import { useEffect, useState } from 'react';
import { Icon, ICON_NAMES } from '../ui/icon';
import { CATEGORY_DEFAULT_ICON } from './data';
import type { PublicApp } from './types';

export interface AppEmblemProps {
  app: PublicApp;
  size?: 'card' | 'list';
}

export function resolveAppIconSrc(app: PublicApp): string | null {
  const icon = app.icon?.trim();
  if (!icon || !icon.startsWith('/')) return null;
  if (app.url.startsWith('/apps/')) {
    const base = app.url.replace(/\/+$/, '');
    return base + icon;
  }
  try {
    const u = new URL(app.url);
    return u.origin + icon;
  } catch {
    return null;
  }
}

function getFallbackIconName(app: PublicApp): string {
  const idLower = `${app.id} ${app.url}`.toLowerCase();
  if (idLower.includes('nav') || idLower.includes('portal')) {
    return 'grid';
  }
  if (idLower.includes('kb') || idLower.includes('med') || idLower.includes('doc')) {
    return 'book';
  }
  return CATEGORY_DEFAULT_ICON[app.category] || 'box';
}

/**
 * Resolves relative app icon paths against `/apps/<slug>` or `app.url` origin,
 * supports named UI icons and short emoji/symbol tokens, and falls back to a
 * crisp geometric SVG vector icon on image load error (e.g. 404).
 */
export function AppEmblem({ app, size = 'card' }: AppEmblemProps) {
  const icon = app.icon?.trim();
  const imgSrc = resolveAppIconSrc(app);
  const [imgFailed, setImgFailed] = useState<boolean>(false);

  useEffect(() => {
    setImgFailed(false);
  }, [imgSrc]);

  const wrapperClass = size === 'list' ? 'list-emblem' : 'app-emblem';
  const imgClass = size === 'list' ? 'list-emblem-img' : 'app-emblem-img';
  const svgSize = size === 'list' ? 18 : 24;

  if (imgSrc && !imgFailed) {
    return (
      <div className={wrapperClass} aria-hidden="true">
        <img
          src={imgSrc}
          alt=""
          className={imgClass}
          loading="lazy"
          decoding="async"
          onError={() => setImgFailed(true)}
        />
      </div>
    );
  }

  if (icon && ICON_NAMES.has(icon)) {
    return (
      <div className={wrapperClass} aria-hidden="true">
        <Icon name={icon} size={svgSize} />
      </div>
    );
  }

  if (icon && !icon.startsWith('/')) {
    return (
      <div
        className={wrapperClass}
        style={{ fontSize: size === 'list' ? 17 : 22, lineHeight: 1 }}
        aria-hidden="true"
      >
        {icon}
      </div>
    );
  }

  return (
    <div className={wrapperClass} aria-hidden="true">
      <Icon name={getFallbackIconName(app)} size={svgSize} />
    </div>
  );
}
