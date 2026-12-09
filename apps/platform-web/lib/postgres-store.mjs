// Same bounded catalog model as v0.2. Serializes mutations with a row lock.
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
