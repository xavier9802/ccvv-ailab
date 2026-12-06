import { randomUUID, createHash } from 'node:crypto';

// CloudBase NoSQL Provider — DEV-000.3.
//
// Data-plane adapter only. It talks exclusively to a trusted server-side
// database client injected by the execution layer. No cloud resource API is
// called from here.
//
// Verified CloudBase transaction constraints:
// - inside a transaction only `doc()` is available (`where` is forbidden);
// - a transaction must stay well under 10 seconds;
// - only get/add/update/set/delete on single documents are allowed.
// Therefore every transaction path below resolves documents by deterministic
// `_id`, never by query.

export const PROVIDER_VERSION = '0.2.0-alpha';

export const COLLECTIONS = Object.freeze({
  jobs: 'np_jobs',
  instances: 'np_instances',
  locks: 'np_locks',
  auditLogs: 'np_audit_logs',
});

export const INTERNAL_COLLECTIONS = Object.freeze([...Object.values(COLLECTIONS), 'np_apps', 'np_releases', 'np_configs', 'np_grants', 'np_users', 'np_roles', 'np_migrations', 'np_catalog_v1', 'np_catalog_audit_v1','np_routes']);

const COLLECTION_RE = /^np_[a-z][a-z0-9_]{1,62}$/;
const ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9_.:-]{1,127}$/;
const TERMINAL_STATUSES = new Set(['SUCCEEDED', 'FAILED', 'NEEDS_ATTENTION', 'CANCELLED', 'CANCELED']);
const DESIRED_BY_OPERATION = Object.freeze({
  install: 'ENABLED',
  enable: 'ENABLED',
  disable: 'DISABLED',
  uninstall: 'UNINSTALLED',
});
const IMMUTABLE_JOB_KEYS = new Set([
  '_id', 'jobId', 'idempotencyKey', 'requestHash', 'appId', 'instanceId',
  'operation', 'createdAt', 'status', 'previousStatus',
]);
const JOB_STATE_KEYS = new Set([
  'status', 'previousStatus', 'result', 'error', 'updatedAt', 'fencingToken',
  'deployRefs', 'observedVersion', 'recoveryReason', 'attempt', 'state',
]);
const INSTANCE_STATE_KEYS = new Set([
  '_id', 'instanceId', 'observed', 'exists', 'access', 'dataset', 'serviceRef',
  'desired', 'status', 'previousStatus', 'result', 'error', 'updatedAt',
  'observedAt', 'fencingToken', 'deployRefs', 'observedVersion',
]);

const nowIso = () => new Date().toISOString();

function assertCollection(name) {
  if (typeof name !== 'string' || !COLLECTION_RE.test(name)) throw new Error('COLLECTION_NOT_ALLOWED');
  return name;
}

function assertId(value, label) {
  if (typeof value !== 'string' || !ID_RE.test(value)) throw new Error(`INVALID_${label}`);
  return value;
}

function assertKey(key) {
  if (typeof key !== 'string' || key.length < 1 || key.length > 512) throw new Error('INVALID_IDEMPOTENCY_KEY');
  return key;
}

function deterministicJobId(key) {
  return `idem-${createHash('sha256').update(String(key)).digest('hex')}`;
}

function tokenHash(token) {
  return createHash('sha256').update(String(token ?? '')).digest('hex');
}

function canonicalize(value) {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value && typeof value === 'object') {
    const out = {};
    for (const key of Object.keys(value).sort()) out[key] = canonicalize(value[key]);
    return out;
  }
  return value === undefined ? null : value;
}

/** Full normalized request digest. Includes instanceId, operation, desiredStatus
 * and the complete payload (therefore payload.image and payload.resources). */
function requestDigest({ appId, instanceId, operation, desiredStatus, payload } = {}) {
  const normalized = {
    appId: String(appId ?? ''),
    instanceId: String(instanceId ?? ''),
    operation: String(operation ?? ''),
    desiredStatus: String(desiredStatus ?? ''),
    payload: canonicalize(payload && typeof payload === 'object' && !Array.isArray(payload) ? payload : {}),
  };
  return createHash('sha256').update(JSON.stringify(normalized)).digest('hex');
}

function sanitizeActor(actor) {
  if (typeof actor === 'string' && actor.length > 0) return actor.slice(0, 100);
  return 'platform';
}

function sanitizeResult(result) {
  if (result === null || result === undefined) return null;
  if (typeof result !== 'object' || Array.isArray(result)) return null;
  return canonicalize(result);
}

function isTerminal(status) {
  return TERMINAL_STATUSES.has(status);
}

/** Whitelist for job state fields; prevents arbitrary field overwrites. */
function allowedJobPatch(patch) {
  const out = {};
  for (const [key, value] of Object.entries(patch ?? {})) {
    if (JOB_STATE_KEYS.has(key) || key.startsWith('lease')) out[key] = value;
  }
  return out;
}

function sanitizeTransitionPatch(patch) {
  const out = {};
  for (const [key, value] of Object.entries(patch ?? {})) {
    if (!IMMUTABLE_JOB_KEYS.has(key)) out[key] = value;
  }
  return out;
}

function sanitizeInstanceDoc(instance) {
  const out = {};
  for (const [key, value] of Object.entries(instance)) {
    if (INSTANCE_STATE_KEYS.has(key) || key.startsWith('lease')) out[key] = value;
  }
  return out;
}

/**
 * Dynamically create a trusted server-side database client.
 * Credentials are supplied by the execution layer, never read from source.
 */
export async function createCloudBaseNoSQLClient({ envId, credentials } = {}) {
  if (typeof envId !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9-]{2,127}$/.test(envId)) {
    throw new Error('INVALID_ENV_ID');
  }
  const mod = await import('@cloudbase/node-sdk');
  const tcb = mod.default ?? mod;
  const initOptions = { env: envId };
  if (credentials && typeof credentials === 'object' && Object.keys(credentials).length > 0) {
    Object.assign(initOptions, credentials);
  }
  const app = tcb.init(initOptions);
  return app.database();
}

/**
 * Thin wrapper around a transaction or a normal database client.
 * In transaction mode `where()` is never called; queries are served by doc(_id).
 */
class DataAccess {
  constructor(db, { inTransaction = false } = {}) {
    this._db = db;
    this._inTransaction = inTransaction;
  }

  collection(name) {
    assertCollection(name);
    return this._db.collection(name);
  }

  async findOne(collection, query = {}) {
    if (this._inTransaction) {
      if (typeof query?._id !== 'string') throw new Error('WHERE_IN_TRANSACTION');
      const doc = await this.findById(collection, query._id);
      return doc && Object.entries(query).every(([key, value]) => doc[key] === value) ? doc : null;
    }
    const res = await this.collection(collection).where(query).limit(1).get();
    return Array.isArray(res?.data) ? (res.data[0] ?? null) : null;
  }

  async findMany(collection, query = {}, limit = 100) {
    const cap = Math.min(Math.max(Number(limit) || 100, 1), 1000);
    if (this._inTransaction) {
      if (typeof query?._id !== 'string') throw new Error('WHERE_IN_TRANSACTION');
      const doc = await this.findById(collection, query._id);
      return doc && Object.entries(query).every(([key, value]) => doc[key] === value) ? [doc] : [];
    }
    const res = await this.collection(collection).where(query).limit(cap).get();
    return Array.isArray(res?.data) ? res.data : [];
  }

  async findById(collection, id) {
    assertCollection(collection);
    assertId(id, 'DOC_ID');
    const res = await this.collection(collection).doc(id).get();
    return res?.data ?? null;
  }

  async insert(collection, doc) {
    assertCollection(collection);
    if (!doc || typeof doc !== 'object' || Array.isArray(doc)) throw new Error('INVALID_DOCUMENT');
    return this.collection(collection).add({ ...doc });
  }

  async update(collection, id, patch) {
    assertCollection(collection);
    assertId(id, 'DOC_ID');
    if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw new Error('INVALID_PATCH');
    return this.collection(collection).doc(id).update({ ...patch });
  }

  async set(collection, id, doc) {
    assertCollection(collection);
    assertId(id, 'DOC_ID');
    if (!doc || typeof doc !== 'object' || Array.isArray(doc)) throw new Error('INVALID_DOCUMENT');
    return this.collection(collection).doc(id).set({ ...doc, _id: id });
  }

  async delete(collection, id) {
    assertCollection(collection);
    assertId(id, 'DOC_ID');
    const ref = this.collection(collection).doc(id);
    if (typeof ref.remove === 'function') return ref.remove();
    if (typeof ref.delete === 'function') return ref.delete();
    throw new Error('DELETE_NOT_SUPPORTED');
  }
}

export class CloudBaseNoSQLProvider {
  /**
   * @param {object} opts
   * @param {string} opts.envId                目标环境 ID
   * @param {object} opts.client              可信服务端数据库客户端（app.database()）
   * @param {string} [opts.writeAuthToken]    管理端写授权令牌；仅用于 schema 管理操作
   */
  constructor({ envId, client, writeAuthToken } = {}) {
    if (typeof envId !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9-]{2,127}$/.test(envId)) throw new Error('INVALID_ENV_ID');
    if (!client || typeof client !== 'object') throw new Error('CLIENT_REQUIRED');
    this.mode = 'CLOUD_NOSQL';
    this.envId = envId;
    Object.defineProperty(this, '_client', { value: client, enumerable: false });
    Object.defineProperty(this, '_writeAuthToken', { value: writeAuthToken ?? null, enumerable: false });
    Object.defineProperty(this, '_opLocks', { value: new Map(), enumerable: false });
    this._authorizedWrites = new Set();
  }

  /** Short in-process serialization; the cloud unique index is the final guard. */
  _withLock(key, work) {
    const previous = this._opLocks.get(key) ?? Promise.resolve();
    const current = previous.then(work, work);
    const settled = current.then(() => {}, () => {});
    this._opLocks.set(key, settled);
    settled.then(() => {
      if (this._opLocks.get(key) === settled) this._opLocks.delete(key);
    });
    return current;
  }

  _assertSchemaWriteAuth() {
    if (!this._writeAuthToken) throw new Error('AUTHORIZATION_REQUIRED');
    if (!this._authorizedWrites.has(this._writeAuthToken)) throw new Error('AUTHORIZATION_REQUIRED');
  }

  authorizeSchemaWrites(token, grantReason) {
    if (token !== this._writeAuthToken) throw new Error('AUTHORIZATION_TOKEN_MISMATCH');
    if (typeof grantReason !== 'string' || grantReason.length < 8) throw new Error('GRANT_REASON_REQUIRED');
    this._authorizedWrites.add(token);
    return { authorized: true, at: nowIso() };
  }

  _db(transaction) {
    return new DataAccess(transaction ?? this._client, { inTransaction: Boolean(transaction) });
  }

  async runTransaction(work) {
    if (typeof this._client.runTransaction !== 'function') throw new Error('TRANSACTION_NOT_SUPPORTED');
    if (typeof work !== 'function') throw new Error('WORK_REQUIRED');
    const result = await this._client.runTransaction(async (transaction) => {
      return work(new DataAccess(transaction, { inTransaction: true }));
    });
    return result?.result ?? result;
  }

  // ---------------- generic data access (namespace guarded) ----------------

  findOne(collection, query, transaction) {
    return this._db(transaction).findOne(collection, query ?? {});
  }

  findMany(collection, query, limit, transaction) {
    return this._db(transaction).findMany(collection, query ?? {}, limit);
  }

  findById(collection, id, transaction) {
    return this._db(transaction).findById(collection, id);
  }

  insert(collection, doc, transaction) {
    return this._db(transaction).insert(collection, doc);
  }

  update(collection, id, patch, transaction) {
    return this._db(transaction).update(collection, id, patch);
  }

  set(collection, id, doc, transaction) {
    return this._db(transaction).set(collection, id, doc);
  }

  delete(collection, id, transaction) {
    return this._db(transaction).delete(collection, id);
  }

  async appendAudit(event, transaction) {
    if (!event || typeof event !== 'object') throw new Error('INVALID_AUDIT_EVENT');
    const db = this._db(transaction);
    const eventId = assertId(event.eventId ?? randomUUID(), 'EVENT_ID');
    const doc = {
      _id: eventId,
      eventId,
      type: typeof event.type === 'string' ? event.type.slice(0, 120) : 'unknown',
      appId: typeof event.appId === 'string' ? event.appId.slice(0, 100) : null,
      jobId: typeof event.jobId === 'string' ? event.jobId.slice(0, 128) : null,
      actor: typeof event.actor === 'string' ? event.actor.slice(0, 100) : 'system',
      decision: event.decision ?? null,
      reason: typeof event.reason === 'string' ? event.reason.slice(0, 200) : null,
      createdAt: event.createdAt ?? nowIso(),
    };
    await db.insert(COLLECTIONS.auditLogs, doc);
    return doc;
  }

  async _paginate(collection, query, limit, offset) {
    const cap = Math.min(Math.max(Number(limit) || 100, 1), 1000);
    const skip = Math.max(0, Math.floor(Number(offset) || 0));
    const rows = await this.findMany(collection, query, Math.min(skip + cap, 1000));
    return rows.slice(skip, skip + cap);
  }

  async listJobs({ status, instanceId, limit = 100, offset = 0 } = {}) {
    const query = {};
    if (typeof status === 'string' && status) query.status = status;
    if (typeof instanceId === 'string' && instanceId) query.instanceId = instanceId;
    return this._paginate(COLLECTIONS.jobs, query, limit, offset);
  }

  async listAudit({ limit = 100, offset = 0, jobId } = {}) {
    const query = typeof jobId === 'string' && jobId ? { jobId } : {};
    return this._paginate(COLLECTIONS.auditLogs, query, limit, offset);
  }

  // ---------------- deployment job model ----------------

  /** Deterministic doc lookup — no `where` inside transactions. */
  async findJobByIdempotencyKey(key, transaction) {
    const id = deterministicJobId(assertKey(key));
    const job = await this._db(transaction).findById(COLLECTIONS.jobs, id);
    return job && (job.idempotencyKey === key || !job.idempotencyKey) ? job : null;
  }

  async getJob(jobId) {
    assertId(jobId, 'JOB_ID');
    return this._db().findById(COLLECTIONS.jobs, jobId);
  }

  /**
   * Idempotent job creation in ONE short transaction. The deterministic job _id
   * and the unique index are the final race guards; the per-instance active
   * pointer prevents overlapping work for the same instance.
   */
  async createJob(input = {}) {
    const idempotencyKey = assertKey(input.idempotencyKey);
    const jobId = deterministicJobId(idempotencyKey);
    const appId = assertId(input.appId, 'APP_ID');
    const instanceId = assertId(input.instanceId ?? appId, 'INSTANCE_ID');
    const operation = input.operation;
    if (!['install', 'enable', 'disable', 'uninstall'].includes(operation)) throw new Error('INVALID_OPERATION');
    const desiredStatus = input.desiredStatus ?? DESIRED_BY_OPERATION[operation] ?? 'ENABLED';
    const payload = input.payload && typeof input.payload === 'object' && !Array.isArray(input.payload)
      ? canonicalize(input.payload)
      : {};
    const requestHash = requestDigest({ appId, instanceId, operation, desiredStatus, payload });
    const actor = sanitizeActor(input.actor);
    const at = input.createdAt ?? nowIso();

    try {
      return await this._withLock(`create:${jobId}`, () => this.runTransaction(async (tx) => {
        const existing = await this.findJobByIdempotencyKey(idempotencyKey, tx);
        if (existing) {
          const same = existing.requestHash === requestHash
            && existing.instanceId === instanceId
            && existing.operation === operation
            && existing.desiredStatus === desiredStatus
            && existing.appId === appId;
          if (!same) throw new Error('IDEMPOTENCY_CONFLICT');
          return { created: false, job: existing };
        }

        const pointerId = `instance:${instanceId}`;
        const pointer = await tx.findById(COLLECTIONS.locks, pointerId);
        const activeJobId = pointer?.activeJobId;
        if (typeof activeJobId === 'string' && activeJobId.length > 0) {
          const activeJob = ID_RE.test(activeJobId) ? await tx.findById(COLLECTIONS.jobs, activeJobId) : null;
          if (!isTerminal(activeJob?.status ?? pointer?.state)) throw new Error('INSTANCE_BUSY');
        }
        const pointerDoc = {
          _id: pointerId,
          resourceId: pointerId,
          activeJobId: jobId,
          appId,
          instanceId,
          owner: actor,
          token: typeof input.token === 'string' ? input.token.slice(0, 128) : null,
          fencingToken: Number(pointer?.fencingToken ?? -1) + 1,
          expiresAt: Number(input.pointerExpiresAt ?? 0) || 0,
          state: 'QUEUED',
          updatedAt: at,
        };
        await tx.set(COLLECTIONS.locks, pointerId, pointerDoc);

        const job = {
          _id: jobId,
          jobId,
          idempotencyKey,
          requestHash,
          appId,
          instanceId,
          operation,
          desiredStatus,
          status: 'QUEUED',
          attempt: 1,
          payload,
          createdAt: at,
          updatedAt: at,
        };
        await tx.insert(COLLECTIONS.jobs, job);
        await this.appendAudit({
          type: 'job.created',
          appId,
          jobId,
          actor,
          decision: 'CREATED',
          createdAt: at,
        }, tx);
        return { created: true, job };
      }));
    } catch (error) {
      if (/DUPLICATE|EXISTS|E11000|UNIQUE/i.test(String(error?.message ?? ''))) {
        const existing = await this.findJobByIdempotencyKey(idempotencyKey);
        if (existing) {
          if (existing.requestHash !== requestHash) throw new Error('IDEMPOTENCY_CONFLICT');
          return { created: false, job: existing };
        }
      }
      throw error;
    }
  }

  async _assertLease(access, lease, now) {
    const resourceId = assertId(lease?.resourceId ?? lease?.leaseResourceId, 'RESOURCE_ID');
    const owner = assertId(lease?.owner ?? lease?.leaseOwner, 'OWNER');
    const token = assertId(lease?.token ?? lease?.leaseToken, 'TOKEN');
    const lock = await access.findById(COLLECTIONS.locks, resourceId);
    if (!lock || lock.owner !== owner || lock.token !== token) throw new Error('STALE_LEASE');
    if (lease.fencingToken !== undefined && Number(lock.fencingToken) !== Number(lease.fencingToken)) {
      throw new Error('STALE_LEASE');
    }
    if (typeof lock.expiresAt !== 'number' || lock.expiresAt <= Number(now)) throw new Error('STALE_LEASE');
    return lock;
  }

  /** Public lease assertion for the engine; throws STALE_LEASE on any mismatch. */
  async assertLease({ resourceId, owner, token, fencingToken, now = Date.now() } = {}) {
    const lock = await this._assertLease(this._db(), { resourceId, owner, token, fencingToken }, now);
    return {
      valid: true,
      resourceId,
      owner,
      token,
      fencingToken: Number(lock.fencingToken ?? -1),
      expiresAt: lock.expiresAt,
    };
  }

  /** Atomically transition a job only when it is in an expected status. */
  async transitionJob(jobId, expectedStatuses, nextStatus, patch = {}, actor = 'worker', options = {}) {
    assertId(jobId, 'JOB_ID');
    const allowed = Array.isArray(expectedStatuses) ? expectedStatuses : [expectedStatuses];
    if (!allowed.length || typeof nextStatus !== 'string') throw new Error('INVALID_TRANSITION');

    return this.runTransaction(async (tx) => {
      const job = await tx.findById(COLLECTIONS.jobs, jobId);
      if (!job) throw new Error('JOB_NOT_FOUND');
      if (!allowed.includes(job.status)) throw new Error('JOB_STATUS_CONFLICT');
      if (options.lease) await this._assertLease(tx, options.lease, options.now ?? Date.now());
      const jobPatch = {
        ...sanitizeTransitionPatch(patch),
        status: nextStatus,
        previousStatus: job.status,
        updatedAt: nowIso(),
      };
      await tx.update(COLLECTIONS.jobs, jobId, jobPatch);
      await this.appendAudit({
        type: 'job.transitioned',
        appId: job.appId,
        jobId,
        actor,
        decision: `${job.status}->${nextStatus}`,
      }, tx);
      return { ...job, ...jobPatch };
    });
  }

  async _clearActivePointer(access, instanceId, jobId) {
    if (typeof instanceId !== 'string' || !instanceId) return;
    const pointerId = `instance:${instanceId}`;
    const pointer = await access.findById(COLLECTIONS.locks, pointerId);
    if (pointer?.activeJobId === jobId) {
      await access.update(COLLECTIONS.locks, pointerId, {
        activeJobId: null,
        state: 'IDLE',
        owner: '',
        token: '',
        expiresAt: 0,
        updatedAt: nowIso(),
      });
    }
  }

  /**
   * Finish a RUNNING job and the observed instance state in ONE transaction.
   * When a lease is supplied its ownership and expiry are re-checked inside the
   * transaction. Only whitelisted state fields can be written.
   */
  async completeJob(jobId, instance, { actor = 'worker', result = null, lease = null, now = Date.now() } = {}) {
    assertId(jobId, 'JOB_ID');
    const resourceId = lease?.resourceId ?? lease?.leaseResourceId ?? `job:${jobId}`;
    return this._withLock(`lease:${resourceId}`, () => this.runTransaction(async (tx) => {
      const job = await tx.findById(COLLECTIONS.jobs, jobId);
      if (!job) throw new Error('JOB_NOT_FOUND');
      if (job.status !== 'RUNNING') throw new Error('JOB_STATUS_CONFLICT');
      if (lease) await this._assertLease(tx, lease, now);

      if (instance && typeof instance === 'object' && !Array.isArray(instance)) {
        const instanceId = assertId(instance._id ?? instance.instanceId ?? job.instanceId, 'INSTANCE_ID');
        await tx.set(COLLECTIONS.instances, instanceId, {
          ...sanitizeInstanceDoc(instance),
          _id: instanceId,
          updatedAt: nowIso(),
        });
      }

      const jobPatch = allowedJobPatch({
        status: 'SUCCEEDED',
        previousStatus: 'RUNNING',
        result: sanitizeResult(result),
        updatedAt: nowIso(),
      });
      await tx.update(COLLECTIONS.jobs, jobId, jobPatch);
      await this._clearActivePointer(tx, job.instanceId, jobId);
      await this.appendAudit({
        type: 'job.succeeded',
        appId: job.appId,
        jobId,
        actor,
        decision: 'SUCCEEDED',
      }, tx);
      return { ...job, ...jobPatch };
    }));
  }

  /**
   * Lease acquisition in one transaction. A different owner gets LOCK_HELD; the
   * same owner with a different execution token is denied with
   * LEASE_TOKEN_CONFLICT. Every successful acquisition increments fencingToken.
   */
  async acquireLease({ resourceId, owner, token, ttlMs = 60000, now = Date.now(), expectedFencingToken } = {}) {
    assertId(resourceId, 'RESOURCE_ID');
    assertId(owner, 'OWNER');
    assertId(token, 'TOKEN');
    if (!Number.isFinite(Number(ttlMs)) || Number(ttlMs) <= 0) throw new Error('INVALID_TTL');

    return this._withLock(`lease:${resourceId}`, () => this.runTransaction(async (tx) => {
      const lock = await tx.findById(COLLECTIONS.locks, resourceId);
      const fencing = Number(lock?.fencingToken);
      const currentFencing = Number.isFinite(fencing) ? fencing : -1;
      if (expectedFencingToken !== undefined && Number(expectedFencingToken) !== currentFencing) {
        return { acquired: false, reason: 'FENCING_TOKEN_CONFLICT', resourceId, fencingToken: currentFencing };
      }
      const expiresAt = typeof lock?.expiresAt === 'number' ? lock.expiresAt : 0;
      const active = expiresAt > Number(now);
      if (active && lock.owner !== owner) {
        return { acquired: false, reason: 'LOCK_HELD', owner: lock.owner, fencingToken: currentFencing };
      }
      if (active && lock.owner === owner && lock.token !== token) {
        return { acquired: false, reason: 'LEASE_TOKEN_CONFLICT', fencingToken: currentFencing };
      }
      const fencingToken = currentFencing + 1;
      const next = {
        _id: resourceId,
        resourceId,
        owner,
        token,
        fencingToken,
        expiresAt: Number(now) + Number(ttlMs),
        updatedAt: nowIso(),
      };
      await tx.set(COLLECTIONS.locks, resourceId, next);
      await this.appendAudit({
        type: 'lease.acquired',
        appId: resourceId,
        actor: owner,
        decision: 'ALLOW',
      }, tx);
      return { acquired: true, resourceId, owner, token, fencingToken, expiresAt: next.expiresAt };
    }));
  }

  /** Renew only when owner/token match and the lease is still live. */
  async renewLease({ resourceId, owner, token, ttlMs = 60000, now = Date.now() } = {}) {
    assertId(resourceId, 'RESOURCE_ID');
    assertId(owner, 'OWNER');
    assertId(token, 'TOKEN');
    if (!Number.isFinite(Number(ttlMs)) || Number(ttlMs) <= 0) throw new Error('INVALID_TTL');

    return this._withLock(`lease:${resourceId}`, () => this.runTransaction(async (tx) => {
      const lock = await tx.findById(COLLECTIONS.locks, resourceId);
      if (!lock || lock.owner !== owner || lock.token !== token) throw new Error('STALE_LEASE');
      const fencingToken = Number(lock.fencingToken ?? -1);
      if (typeof lock.expiresAt !== 'number' || lock.expiresAt <= Number(now)) {
        return { renewed: false, reason: 'LEASE_EXPIRED', fencingToken, expiresAt: lock.expiresAt };
      }
      const expiresAt = Number(now) + Number(ttlMs);
      await tx.update(COLLECTIONS.locks, resourceId, { expiresAt, updatedAt: nowIso() });
      await this.appendAudit({ type: 'lease.renewed', appId: resourceId, actor: owner, decision: 'ALLOW' }, tx);
      return { renewed: true, fencingToken, expiresAt };
    }));
  }

  async releaseLease({ resourceId, owner, token, fencingToken } = {}) {
    assertId(resourceId, 'RESOURCE_ID');
    assertId(owner, 'OWNER');
    return this._withLock(`lease:${resourceId}`, () => this.runTransaction(async (tx) => {
      const lock = await tx.findById(COLLECTIONS.locks, resourceId);
      const currentFencing = Number(lock?.fencingToken);
      if (!lock || lock.owner !== owner
        || (token !== undefined && token !== null && lock.token !== token)
        || (fencingToken !== undefined && (Number.isFinite(currentFencing) ? currentFencing : -1) !== Number(fencingToken))) {
        return { released: false, reason: 'NOT_OWNER' };
      }
      await tx.update(COLLECTIONS.locks, resourceId, {
        owner: '',
        token: '',
        expiresAt: 0,
        updatedAt: nowIso(),
      });
      await this.appendAudit({ type: 'lease.released', appId: resourceId, actor: owner, decision: 'ALLOW' }, tx);
      return { released: true };
    }));
  }

  /**
   * Recover expired RUNNING leases. Resolutions are advisory only: a confirmed
   * accessible cloud resource leads to CLOUD_STATE_CONFLICT, never to SUCCEEDED.
   */
  async recoverExpiredLeases({ now = Date.now(), actor = 'reconciler', resolutions = {} } = {}) {
    const running = await this.findMany(COLLECTIONS.jobs, { status: 'RUNNING' }, 1000);
    const stuck = [];
    for (const job of running) {
      let expiresAt = job.leaseExpiresAt;
      if (typeof expiresAt !== 'number') {
        const lock = await this.findById(COLLECTIONS.locks, `job:${job.jobId ?? job._id}`);
        expiresAt = lock?.expiresAt;
      }
      if (typeof expiresAt === 'number' && expiresAt <= Number(now)) stuck.push(job);
    }

    const recovered = [];
    for (const job of stuck) {
      const resolution = resolutions?.[job.jobId] ?? resolutions?.[job._id] ?? {};
      const cloudConflict = resolution.existsConfirmed === true
        && resolution.exists === true
        && resolution.access === true;
      const reason = cloudConflict ? 'CLOUD_STATE_CONFLICT' : 'LEASE_EXPIRED';
      const jobId = await this.runTransaction(async (tx) => {
        const current = await tx.findById(COLLECTIONS.jobs, job._id);
        if (!current || current.status !== 'RUNNING') return null;
        await tx.update(COLLECTIONS.jobs, job._id, allowedJobPatch({
          status: 'NEEDS_ATTENTION',
          previousStatus: 'RUNNING',
          recoveryReason: reason,
          leaseOwner: null,
          leaseToken: null,
          leaseExpiresAt: 0,
          updatedAt: nowIso(),
        }));
        await this._clearActivePointer(tx, current.instanceId, current._id);
        await this.appendAudit({
          type: 'job.recovered',
          appId: current.appId,
          jobId: current.jobId,
          actor,
          decision: reason,
        }, tx);
        return current.jobId ?? current._id;
      });
      if (jobId) recovered.push(jobId);
    }
    return { recovered };
  }

  // ---------------- declared schema helpers (management-plane, auth-gated) ----------------

  async ensureCollections(names = Object.values(COLLECTIONS)) {
    this._assertSchemaWriteAuth();
    if (!this._client.createCollection) throw new Error('SCHEMA_MANAGEMENT_NOT_SUPPORTED');
    const created = [];
    for (const name of names) {
      assertCollection(name);
      const result = await this._client.createCollection(name);
      created.push({ name, result: result?.status ?? 'OK' });
    }
    return { created };
  }
}

export { assertCollection, assertId, assertKey, tokenHash, deterministicJobId, requestDigest, DataAccess };
