import { connectPostgres, postgresStore } from './postgres-store.mjs';
import { mkdir, readFile, writeFile, rename } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { initial } from './catalog.mjs';

const C = 'np_catalog_v1';
const A = 'np_catalog_audit_v1';
const ID = 'platform';
let chain = Promise.resolve();
const clone = (x) => structuredClone(x);

function filterAuditList(list, opts = {}) {
  const limit = Math.min(Math.max(Number.parseInt(String(opts.limit ?? 50), 10) || 50, 1), 200);
  const offset = Math.max(Number.parseInt(String(opts.offset ?? 0), 10) || 0, 0);
  const q = typeof opts.q === 'string' ? opts.q.trim().toLowerCase().slice(0, 120) : '';
  const action = typeof opts.action === 'string' ? opts.action.trim().slice(0, 80) : '';
  const filtered = list.filter((e) => {
    if (action && e?.action !== action) return false;
    if (q) {
      const hay = `${e?.actor ?? ''} ${e?.action ?? ''} ${e?.target ?? ''}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
  return {
    items: filtered.slice(offset, offset + limit),
    total: filtered.length,
    limit,
    offset,
  };
}

export function localStore(file) {
  const load = async () => {
    try {
      return JSON.parse(await readFile(file, 'utf8'));
    } catch (e) {
      if (e.code === 'ENOENT') return { state: initial(), audit: [] };
      throw e;
    }
  };
  return {
    read: async () => clone((await load()).state),
    audit: async () => clone((await load()).audit.slice(-100).reverse()),
    auditPage: async (opts = {}) => {
      const reversed = [...(await load()).audit].reverse();
      return clone(filterAuditList(reversed, opts));
    },
    transact(fn) {
      const result = chain.then(async () => {
        const d = await load();
        const out = await fn(d.state);
        if (out.audit) d.audit.push(out.audit);
        await mkdir(dirname(file), { recursive: true, mode: 0o700 });
        const tmp = file + '.' + randomUUID();
        await writeFile(tmp, JSON.stringify(d), { mode: 0o600 });
        await rename(tmp, file);
        return out.value;
      });
      chain = result.catch(() => {});
      return result;
    },
  };
}

function row(r) {
  return Array.isArray(r?.data) ? r.data[0] : r?.data;
}

export function cloudStore(db) {
  const get = async (client) => {
    const r = await client.collection(C).doc(ID).get();
    const d = row(r);
    if (!d || !d.catalog) throw Error('CATALOG_NOT_INITIALIZED');
    return d.catalog;
  };
  return {
    read: () => get(db),
    audit: async () => {
      const r = await db.collection(A).orderBy('createdAt', 'desc').limit(100).get();
      return r.data ?? [];
    },
    auditPage: async (opts = {}) => {
      const r = await db.collection(A).orderBy('createdAt', 'desc').limit(200).get();
      return filterAuditList(r.data ?? [], opts);
    },
    transact: async (fn) => {
      const r = await db.runTransaction(async (tx) => {
        const state = await get(tx);
        const out = await fn(state);
        await tx.collection(C).doc(ID).set({ catalog: state });
        if (out.audit) await tx.collection(A).doc(out.audit.id).set({ ...out.audit });
        return { value: out.value };
      });
      return r?.result?.value ?? r?.value;
    },
  };
}

let store;
export function getStore(env = process.env) {
  if (store) return store;
  if (env.NP_STORAGE === 'local' && env.NODE_ENV !== 'production') {
    store = localStore(resolve(/* turbopackIgnore: true */ env.NP_LOCAL_FILE || '.local-state/catalog.json'));
    return store;
  }
  if (env.NP_STORAGE === 'postgres') {
    const lazy = connectPostgres(env).then(postgresStore);
    store = {
      read: async () => (await lazy).read(),
      audit: async () => (await lazy).audit(),
      auditPage: async (opts) => (await lazy).auditPage(opts),
      transact: async (fn) => (await lazy).transact(fn),
    };
    return store;
  }
  if (env.NP_STORAGE === 'cloudbase') throw Error('CLOUDBASE_STORAGE_DISABLED_IN_SELFHOST');
  throw Error('STORAGE_NOT_CONFIGURED');
}
