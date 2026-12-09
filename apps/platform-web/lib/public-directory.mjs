/** Canonical public hrefs; preserve same-domain paths from publicEntry. */
export function safeAppUrl(value) {
  if (typeof value !== 'string' || /[\x00-\x20\\]/.test(value)) return null;
  try {
    if (value.startsWith('/apps/')) {
      const u = new URL(value, 'https://platform.invalid');
      return u.origin === 'https://platform.invalid' && u.pathname.startsWith('/apps/')
        ? u.pathname + u.search + u.hash
        : null;
    }
    const u = new URL(value);
    return u.protocol === 'https:' && !u.username && !u.password ? u.href : null;
  } catch {
    return null;
  }
}

/** Validate safe public app icon token (named icon key, relative asset path, or short emoji/symbol). */
export function safeAppIcon(value) {
  if (typeof value !== 'string') return null;
  const v = value.trim();
  if (!v || v.length > 64 || /[\x00-\x1f<>"'`\\]/.test(v)) return null;
  if (/^[a-z][a-z0-9-]{1,23}$/.test(v)) return v;
  if (/^\/(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-]+\.(?:svg|png|webp|jpg|jpeg|ico)$/.test(v)) return v;
  const chars = [...v];
  if (chars.length >= 1 && chars.length <= 8 && !/[\s:/;?&#=]/.test(v)) return v;
  return null;
}

/** Only consume the public projection, never admin app objects. */
export function readPublicDirectory(data) {
  if (!data || typeof data !== 'object') throw Error('catalog');
  const list = data.publicApps ?? (data.user?.role === 'admin' ? [] : data.apps);
  if (!Array.isArray(list)) throw Error('catalog');
  return list.flatMap((a) => {
    if (!a || typeof a !== 'object' || !['id', 'name', 'category', 'description', 'version'].every((k) => typeof a[k] === 'string')) {
      return [];
    }
    const url = safeAppUrl(a.url);
    if (!url) return [];
    const icon = safeAppIcon(a.icon);
    return [
      {
        id: a.id,
        name: a.name,
        category: a.category,
        description: a.description,
        version: a.version,
        url,
        ...(icon ? { icon } : {}),
      },
    ];
  });
}
