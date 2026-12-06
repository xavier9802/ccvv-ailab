import {validateRouting} from './routing.mjs';
// Semantic checks complement the canonical JSON Schema; run schema validation first.
const RESERVED_COLLECTIONS = new Set(['np_jobs', 'np_instances', 'np_locks', 'np_audit_logs', 'np_apps', 'np_releases', 'np_configs', 'np_grants', 'np_users', 'np_roles', 'np_migrations', 'np_catalog_v1', 'np_catalog_audit_v1','np_routes']);
const COLLECTION_RE = /^np_[a-z][a-z0-9_]{1,62}$/;

export function semanticErrors(m) {
  const errors = [];
  if (m.deployment.scaling.minInstances > m.deployment.scaling.maxInstances) errors.push('SCALING_RANGE');
  if (m.capabilities.database === 'none' && (m.lifecycle.migrationPath || m.lifecycle.migrationCompatibility !== 'none')) errors.push('DATABASE_REQUIRED');
  if (m.lifecycle.migrationCompatibility === 'none' && m.lifecycle.migrationPath) errors.push('MIGRATION_CONFLICT');
  if (m.lifecycle.migrationCompatibility !== 'none' && !m.lifecycle.migrationPath) errors.push('MIGRATION_PATH_REQUIRED');

  const db = m.database;
  if (m.capabilities.database === 'required' && !db) errors.push('DATABASE_DECLARATION_REQUIRED');
  if (m.capabilities.database === 'none' && db) errors.push('DATABASE_DECLARATION_CONFLICT');
  if (db) {
    if (db.provider === 'postgresql') { if (db.isolation !== 'database' || db.collections) errors.push('DATABASE_ISOLATION_REQUIRED'); } else if (db.provider !== 'cloudbase-nosql') errors.push('DATABASE_PROVIDER_UNSUPPORTED');
    if (db.provider==='postgresql') { /* validated above */ } else if (!Array.isArray(db.collections) || db.collections.length === 0) errors.push('DATABASE_COLLECTION_REQUIRED');
    else {
      const names = new Set();
      for (const c of db.collections) {
        if (typeof c?.name !== 'string' || !COLLECTION_RE.test(c.name)) errors.push('DATABASE_COLLECTION_NAME');
        if (RESERVED_COLLECTIONS.has(c.name)) errors.push('DATABASE_RESERVED_COLLECTION');
        if (names.has(c.name)) errors.push('DATABASE_DUPLICATE_COLLECTION');
        names.add(c.name);
        if (!Array.isArray(c.indexes) || c.indexes.length === 0) errors.push('DATABASE_INDEX_REQUIRED');
      }
    }
  }
  if(m.routing){try{validateRouting(m.routing);}catch{errors.push('ROUTING_INVALID');}}
  return errors;
}
export function artifactErrors(m, approvedRegistries = []) {
  const errors = [];
  const image = m.artifact.image;
  const host = image.split('/')[0];
  if (!approvedRegistries.includes(host)) errors.push('REGISTRY_NOT_APPROVED');
  if (host.endsWith('.invalid') || /@sha256:0{64}$/.test(image)) errors.push('PLACEHOLDER_IMAGE');
  return errors;
}
