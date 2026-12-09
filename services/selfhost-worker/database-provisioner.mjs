// Optional first-install PostgreSQL profile. The privileged worker alone owns credentials.
// Never executes SQL supplied by a package. Supports explicit admin-approved reuse of
// retained databases on reinstall and explicit double-confirmed purge of orphan databases.
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { readFile, mkdir, writeFile, chown, chmod, rename, unlink } from 'node:fs/promises';
import { join } from 'node:path';

const fail = (c) => {
  throw Error(c);
};

export const DB_NETWORK = 'next-platform-appdata';

export function databaseIdentity(appId) {
  if (typeof appId !== 'string' || !/^[a-z][a-z0-9-]*(\.[a-z][a-z0-9-]*){2,}$/.test(appId) || appId.length > 100) {
    fail('DB_APP_ID_INVALID');
  }
  const suffix = createHash('sha256').update(appId).digest('hex').slice(0, 32);
  return { database: 'ailab_d_' + suffix, role: 'ailab_u_' + suffix };
}

export const secretPath = (s, root = '/installer') => join(root, 'db-secrets', databaseIdentity(s.appId).database + '.url');

export function databaseCommands(appId, password) {
  if (typeof password !== 'string' || !/^[a-f0-9]{64}$/.test(password)) fail('DB_PASSWORD_INVALID');
  const { role, database } = databaseIdentity(appId);
  return {
    role,
    database,
    commands: [
      `CREATE ROLE ${role} NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS CONNECTION LIMIT 2 PASSWORD '${password}'`,
      `CREATE DATABASE ${database} OWNER ${role} ALLOW_CONNECTIONS false`,
      `REVOKE CONNECT, TEMPORARY ON DATABASE ${database} FROM PUBLIC`,
      `GRANT CONNECT ON DATABASE ${database} TO ${role}`,
      `ALTER DATABASE ${database} ALLOW_CONNECTIONS true`,
      `ALTER ROLE ${role} LOGIN`,
    ],
  };
}

async function readAdminUrl(env) {
  const url = (await readFile(env.NP_DB_ADMIN_URL_FILE || '/run/ailab-db-admin/url', 'utf8')).trim();
  const u = new URL(url);
  if (
    !['postgres:', 'postgresql:'].includes(u.protocol) ||
    u.hostname !== 'db' ||
    u.port !== '5432' ||
    u.pathname !== '/postgres' ||
    u.username !== 'postgres' ||
    !u.password ||
    u.search ||
    u.hash
  ) {
    fail('DB_ADMIN_URL_INVALID');
  }
  return url;
}

async function writeSecretAtomic(path, content) {
  const tmp = `${path}.tmp-${randomUUID()}`;
  try {
    await writeFile(tmp, content, { flag: 'wx', mode: 0o400 });
    if (typeof process.getuid === 'function' && process.getuid() === 0) {
      await chown(tmp, 0, 1000);
    }
    await chmod(tmp, 0o440);
    await rename(tmp, path);
  } catch (e) {
    await unlink(tmp).catch(() => {});
    throw e;
  }
}

export async function provisionDatabase(
  s,
  {
    env = process.env,
    root = '/installer',
    progress = async () => {},
    connect,
    random = () => randomBytes(32).toString('hex'),
    reuseExisting = false,
  } = {}
) {
  if (s.database !== 'postgresql' || env.NP_DATABASE_PROVISIONING !== 'true') fail('DB_PROVISIONING_DISABLED');
  const url = await readAdminUrl(env);
  if (!connect) {
    const { default: postgres } = await import('postgres');
    connect = (x) =>
      postgres(x, {
        max: 1,
        prepare: false,
        connect_timeout: 5,
        connection: { statement_timeout: 15000, lock_timeout: 5000 },
      });
  }
  const sql = connect(url);
  let started = false;
  try {
    const { database, role, commands } = databaseCommands(s.appId, random());
    // Every connectable database must be explicitly permissioned. No silent privilege changes to existing databases.
    const publicDb =
      await sql`SELECT datname FROM pg_database d CROSS JOIN LATERAL aclexplode(COALESCE(d.datacl,acldefault('d',d.datdba))) a WHERE d.datallowconn AND a.grantee=0 AND a.privilege_type='CONNECT'`;
    if (publicDb.length) fail('DB_PUBLIC_CONNECT_REQUIRES_REVIEW');

    const existing =
      await sql`SELECT 1 FROM pg_database WHERE datname=${database} UNION ALL SELECT 1 FROM pg_roles WHERE rolname=${role}`;

    await mkdir(join(root, 'db-secrets'), { recursive: true, mode: 0o700 });
    const password = commands[0].match(/PASSWORD '([a-f0-9]{64})'/)[1];
    const path = secretPath(s, root);

    if (existing.length) {
      if (!reuseExisting) fail('DB_RESOURCE_EXISTS_REQUIRES_REVIEW');
      // Reuse requires both the exact app database and role to exist with matching ownership.
      const owned =
        await sql`SELECT 1 FROM pg_database d JOIN pg_roles r ON d.datdba=r.oid WHERE d.datname=${database} AND r.rolname=${role}`;
      if (owned.length !== 1) fail('DB_RESOURCE_EXISTS_REQUIRES_REVIEW');
      await progress('REUSE_DATABASE');
      started = true;
      await writeSecretAtomic(path, `postgresql://${role}:${password}@db:5432/${database}\n`);
      await sql.unsafe(`ALTER ROLE ${role} WITH LOGIN PASSWORD '${password}'`);
      await sql.unsafe(`REVOKE CONNECT, TEMPORARY ON DATABASE ${database} FROM PUBLIC`);
      await sql.unsafe(`GRANT CONNECT ON DATABASE ${database} TO ${role}`);
      await sql.unsafe(`ALTER DATABASE ${database} ALLOW_CONNECTIONS true`);
      return { database, role, reused: true };
    }

    await progress('PROVISION_DATABASE');
    started = true;
    // Write the credential to a root-controlled file before enabling the role. Never log SQL or URL.
    await writeSecretAtomic(path, `postgresql://${role}:${password}@db:5432/${database}\n`);
    for (const cmd of commands) await sql.unsafe(cmd);
    return { database, role, reused: false };
  } catch (e) {
    if (started) fail('DB_PROVISIONING_RECONCILIATION_REQUIRED');
    if (/^[A-Z_]{3,80}$/.test(e.message)) throw e;
    fail('DB_PROVISIONING_PREFLIGHT_FAILED');
  } finally {
    await sql.end({ timeout: 5 }).catch(() => {});
  }
}

// Explicit admin-confirmed destruction of a retained orphan app database & role.
// Recomputes exact deterministic databaseIdentity(appId) and never accepts raw SQL identifiers.
export async function purgeDatabase(appId, { env = process.env, root = '/installer', connect } = {}) {
  if (env.NP_DATABASE_PROVISIONING !== 'true') fail('DB_PROVISIONING_DISABLED');
  const { database, role } = databaseIdentity(appId);
  const url = await readAdminUrl(env);
  if (!connect) {
    const { default: postgres } = await import('postgres');
    connect = (x) =>
      postgres(x, {
        max: 1,
        prepare: false,
        connect_timeout: 5,
        connection: { statement_timeout: 15000, lock_timeout: 5000 },
      });
  }
  const sql = connect(url);
  try {
    await sql`SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname=${database} AND pid <> pg_backend_pid()`;
    await sql.unsafe(`DROP DATABASE IF EXISTS ${database}`);
    await sql.unsafe(`DROP ROLE IF EXISTS ${role}`);
    await unlink(secretPath({ appId }, root)).catch((e) => {
      if (e.code !== 'ENOENT') throw e;
    });
    return { database, role, purged: true };
  } catch (e) {
    if (/^[A-Z_]{3,80}$/.test(e.message)) throw e;
    fail('DB_PURGE_FAILED');
  } finally {
    await sql.end({ timeout: 5 }).catch(() => {});
  }
}
