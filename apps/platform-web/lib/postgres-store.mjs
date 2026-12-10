// Same bounded catalog model as v0.2. Serializes mutations with a row lock.
function clampAuditQuery(opts = {}) {
  const limit = Math.min(Math.max(Number.parseInt(String(opts.limit ?? 50), 10) || 50, 1), 200);
  const offset = Math.max(Number.parseInt(String(opts.offset ?? 0), 10) || 0, 0);
  const q = typeof opts.q === 'string' ? opts.q.trim().slice(0, 120) : '';
  const action = typeof opts.action === 'string' ? opts.action.trim().slice(0, 80) : '';
  return { limit, offset, q, action };
}

export function postgresStore(sql) {
  const get = async (client, locked = false) => {
    const rows = locked
      ? await client`SELECT catalog FROM np_catalog WHERE id=1 FOR UPDATE`
      : await client`SELECT catalog FROM np_catalog WHERE id=1`;
    if (rows.length !== 1) throw Error('CATALOG_NOT_INITIALIZED');
    return rows[0].catalog;
  };

  return {
    read: () => get(sql),
    audit: async () =>
      (await sql`SELECT event FROM np_catalog_audit ORDER BY created_at DESC, id DESC LIMIT 100`).map((x) => x.event),
    auditPage: async (opts = {}) => {
      const { limit, offset, q, action } = clampAuditQuery(opts);
      const pattern = q ? `%${q.replace(/[%_\\]/g, '\\$&')}%` : '';
      let countRows;
      let rows;
      if (action && pattern) {
        countRows = await sql`
          SELECT COUNT(*)::int AS total FROM np_catalog_audit
          WHERE event->>'action' = ${action}
            AND (event->>'actor' ILIKE ${pattern} OR event->>'target' ILIKE ${pattern} OR event->>'action' ILIKE ${pattern})
        `;
        rows = await sql`
          SELECT event FROM np_catalog_audit
          WHERE event->>'action' = ${action}
            AND (event->>'actor' ILIKE ${pattern} OR event->>'target' ILIKE ${pattern} OR event->>'action' ILIKE ${pattern})
          ORDER BY created_at DESC, id DESC
          LIMIT ${limit} OFFSET ${offset}
        `;
      } else if (action) {
        countRows = await sql`SELECT COUNT(*)::int AS total FROM np_catalog_audit WHERE event->>'action' = ${action}`;
        rows = await sql`
          SELECT event FROM np_catalog_audit
          WHERE event->>'action' = ${action}
          ORDER BY created_at DESC, id DESC
          LIMIT ${limit} OFFSET ${offset}
        `;
      } else if (pattern) {
        countRows = await sql`
          SELECT COUNT(*)::int AS total FROM np_catalog_audit
          WHERE event->>'actor' ILIKE ${pattern} OR event->>'target' ILIKE ${pattern} OR event->>'action' ILIKE ${pattern}
        `;
        rows = await sql`
          SELECT event FROM np_catalog_audit
          WHERE event->>'actor' ILIKE ${pattern} OR event->>'target' ILIKE ${pattern} OR event->>'action' ILIKE ${pattern}
          ORDER BY created_at DESC, id DESC
          LIMIT ${limit} OFFSET ${offset}
        `;
      } else {
        countRows = await sql`SELECT COUNT(*)::int AS total FROM np_catalog_audit`;
        rows = await sql`
          SELECT event FROM np_catalog_audit
          ORDER BY created_at DESC, id DESC
          LIMIT ${limit} OFFSET ${offset}
        `;
      }
      return {
        items: rows.map((x) => x.event),
        total: Number(countRows[0]?.total ?? 0),
        limit,
        offset,
      };
    },
    transact: (fn) =>
      sql.begin(async (tx) => {
        const state = await get(tx, true);
        const out = await fn(state);
        await tx`UPDATE np_catalog SET catalog=${tx.json(state)}, updated_at=now() WHERE id=1`;
        if (out.audit) {
          await tx`INSERT INTO np_catalog_audit (id,created_at,event) VALUES (${out.audit.id},${out.audit.createdAt},${tx.json(out.audit)})`;
        }
        return out.value;
      }),
  };
}

export async function connectPostgres(env = process.env) {
  if (!env.DATABASE_URL) throw Error('DATABASE_URL_REQUIRED');
  const { default: postgres } = await import('postgres');
  return postgres(env.DATABASE_URL, {
    max: 2,
    idle_timeout: 20,
    connect_timeout: 8,
    prepare: false,
    connection: { statement_timeout: 15000, lock_timeout: 10000 },
  });
}
