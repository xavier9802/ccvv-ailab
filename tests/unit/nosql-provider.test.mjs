import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID, createHash } from 'node:crypto';
import {
  CloudBaseNoSQLProvider,
  COLLECTIONS,
  PROVIDER_VERSION,
  deterministicJobId,
} from '../../packages/providers/cloudbase-nosql.mjs';

class FakeCollection {
  constructor(store, { inTransaction = false, query = {}, limit = 100 } = {}) {
    this._store = store;
    this._inTransaction = inTransaction;
    this._query = query;
    this._limit = limit;
  }
  where(query) {
    // CloudBase transactions do not support where(); surface any accidental use.
    if (this._inTransaction) throw new Error('WHERE_IN_TRANSACTION');
    return new FakeCollection(this._store, { query, limit: this._limit });
  }
  limit(n) {
    return new FakeCollection(this._store, { inTransaction: this._inTransaction, query: this._query, limit: n });
  }
  async get() {
    const data = this._store
      .filter((doc) => Object.entries(this._query).every(([k, v]) => doc[k] === v))
      .slice(0, this._limit)
      .map((doc) => structuredClone(doc));
    return { data };
  }
  async add(doc) {
    const stored = structuredClone(doc);
    if (this._store.some((d) => d._id === stored._id)) throw new Error('DUPLICATE_KEY');
    this._store.push(stored);
    return { id: stored._id ?? randomUUID() };
  }
  doc(id) {
    return {
      get: async () => {
        const found = this._store.find((d) => d._id === id);
        return { data: found ? structuredClone(found) : null };
      },
      update: async (patch) => {
        const found = this._store.find((d) => d._id === id);
        if (!found) throw new Error('DOC_NOT_FOUND');
        Object.assign(found, structuredClone(patch));
        return { updated: 1 };
      },
      set: async (doc) => {
        const index = this._store.findIndex((d) => d._id === id);
        const next = structuredClone({ ...doc, _id: id });
        if (index >= 0) this._store[index] = next;
        else this._store.push(next);
        return { updated: 1 };
      },
      remove: async () => {
        const index = this._store.findIndex((d) => d._id === id);
        if (index < 0) return { deleted: 0 };
        this._store.splice(index, 1);
        return { deleted: 1 };
      },
    };
  }
}

class FakeDB {
  constructor(store = {}, inTransaction = false) {
    this.store = store;
    this.inTransaction = inTransaction;
    this.createCollectionCalls = [];
    this._txQueue = Promise.resolve();
  }
  collection(name) {
    this.store[name] ??= [];
    return new FakeCollection(this.store[name], { inTransaction: this.inTransaction });
  }
  async runTransaction(cb) {
    // Emulate CloudBase serializable transactions: clone, run on the snapshot,
    // commit only when the callback succeeds.
    const run = this._txQueue.then(async () => {
      const working = structuredClone(this.store);
      const txdb = new FakeDB(working, true);
      const value = await cb(txdb);
      this.store = working;
      return { result: value, errMsg: 'runTransaction:ok' };
    });
    this._txQueue = run.catch(() => {});
    return run;
  }
  async createCollection(name) {
    this.createCollectionCalls.push(name);
    this.store[name] ??= [];
    return { status: 'OK' };
  }
}

function fixture() {
  const client = new FakeDB();
  const provider = new CloudBaseNoSQLProvider({ envId: 'wzlf-test-env-000', client, writeAuthToken: 'grant-token-123' });
  return { client, provider };
}

function jobInput(overrides = {}) {
  return {
    idempotencyKey: 'idem-001',
    appId: 'probe.app.test',
    instanceId: 'notes',
    operation: 'install',
    desiredStatus: 'ENABLED',
    payload: {
      image: 'registry.example/app@sha256:' + 'a'.repeat(64),
      resources: { cpu: 1, memory: '1Gi' },
    },
    actor: 'worker-1',
    ...overrides,
  };
}

function jobIdFor(key) {
  return deterministicJobId(key);
}

test('provider exposes version and stable collection set', () => {
  assert.equal(PROVIDER_VERSION, '0.2.0-alpha');
  assert.deepEqual(Object.keys(COLLECTIONS), ['jobs', 'instances', 'locks', 'auditLogs']);
});

test('NoSQL provider rejects non-np collections', async () => {
  const { provider } = fixture();
  await assert.rejects(provider.findOne('xavier_cms_projects', {}), /COLLECTION_NOT_ALLOWED/);
  await assert.rejects(provider.findOne('np_', {}), /COLLECTION_NOT_ALLOWED/);
  await assert.doesNotReject(provider.findOne(COLLECTIONS.jobs, {}));
});

test('createJob is idempotent with deterministic job id and writes job + audit atomically', async () => {
  const { provider, client } = fixture();
  const first = await provider.createJob(jobInput());
  assert.equal(first.created, true);
  assert.equal(first.job._id, jobIdFor('idem-001'));
  assert.equal(first.job.jobId, first.job._id);
  assert.match(first.job.requestHash, /^[a-f0-9]{64}$/);

  const second = await provider.createJob(jobInput());
  assert.equal(second.created, false);
  assert.equal(second.job.jobId, first.job.jobId);
  assert.equal(client.store.np_jobs.length, 1);
  assert.equal(client.store.np_audit_logs.length, 1);

  const byKey = await provider.findJobByIdempotencyKey('idem-001');
  assert.equal(byKey._id, first.job._id);
});

test('full normalized request hash conflicts when payload image or resources change', async () => {
  const { provider } = fixture();
  const base = jobInput();
  await provider.createJob(base);
  await assert.rejects(
    provider.createJob(jobInput({ payload: { ...base.payload, image: 'registry.example/app@sha256:' + 'b'.repeat(64) } })),
    /IDEMPOTENCY_CONFLICT/,
  );
  await assert.rejects(
    provider.createJob(jobInput({ payload: { ...base.payload, resources: { cpu: 2, memory: '1Gi' } } })),
    /IDEMPOTENCY_CONFLICT/,
  );
  await assert.rejects(provider.createJob(jobInput({ operation: 'disable' })), /IDEMPOTENCY_CONFLICT/);
  await assert.doesNotReject(provider.createJob(jobInput()));
});

test('parallel createJob on the same instance has exactly one winner', async () => {
  const { provider, client } = fixture();
  const results = await Promise.allSettled([
    provider.createJob(jobInput({ idempotencyKey: 'key-A' })),
    provider.createJob(jobInput({ idempotencyKey: 'key-B' })),
  ]);
  const fulfilled = results.filter((r) => r.status === 'fulfilled');
  const rejected = results.filter((r) => r.status === 'rejected');
  assert.equal(fulfilled.length, 1);
  assert.equal(rejected.length, 1);
  assert.match(rejected[0].reason.message, /INSTANCE_BUSY|DUPLICATE|IDEMPOTENCY_CONFLICT/);
  assert.equal(client.store.np_jobs.length, 1);
});

test('parallel createJob with the same key creates only one job', async () => {
  const { provider, client } = fixture();
  const results = await Promise.all([
    provider.createJob(jobInput({ idempotencyKey: 'same-key' })),
    provider.createJob(jobInput({ idempotencyKey: 'same-key' })),
  ]);
  assert.deepEqual(results.map((r) => r.created).sort(), [false, true]);
  assert.equal(client.store.np_jobs.length, 1);
  assert.equal(results[0].job.jobId, results[1].job.jobId);
});

test('transactions never call where()', async () => {
  const { provider, client } = fixture();
  await assert.rejects(
    client.runTransaction(async (txdb) => txdb.collection(COLLECTIONS.jobs).where({ status: 'QUEUED' }).get()),
    /WHERE_IN_TRANSACTION/,
  );
  // Provider transaction paths resolve documents by doc(_id) only.
  const { job } = await provider.createJob(jobInput());
  const lease = await provider.acquireLease({
    resourceId: `job:${job.jobId}`, owner: 'worker-1', token: 'tok-1', ttlMs: 1000, now: 1000,
  });
  await provider.transitionJob(job.jobId, ['QUEUED'], 'RUNNING', {
    leaseOwner: 'worker-1', leaseToken: 'tok-1', leaseExpiresAt: lease.expiresAt,
  }, 'worker-1', { lease, now: 1000 });
  await provider.completeJob(job.jobId, null, { actor: 'worker-1', lease, now: 1000 });
});

test('job transition rejects unexpected status and stale lease', async () => {
  const { provider } = fixture();
  const { job } = await provider.createJob(jobInput());
  await assert.rejects(provider.transitionJob(job.jobId, ['RUNNING'], 'SUCCEEDED'), /JOB_STATUS_CONFLICT/);
  const lease = await provider.acquireLease({
    resourceId: `job:${job.jobId}`, owner: 'worker-1', token: 'tok-1', ttlMs: 1000, now: 1000,
  });
  const updated = await provider.transitionJob(job.jobId, ['QUEUED'], 'RUNNING', {
    leaseOwner: 'worker-1', leaseToken: 'tok-1', leaseExpiresAt: lease.expiresAt,
  }, 'worker-1', { lease, now: 1000 });
  assert.equal(updated.status, 'RUNNING');
  assert.equal(updated.previousStatus, 'QUEUED');
  await assert.rejects(
    provider.transitionJob(job.jobId, ['RUNNING'], 'NEEDS_ATTENTION', {}, 'worker-1', {
      lease: { ...lease, token: 'wrong-token' }, now: 1000,
    }),
    /STALE_LEASE/,
  );
});

test('lease renewal, token conflict, expiry and monotonic fencingToken', async () => {
  const { provider } = fixture();
  const first = await provider.acquireLease({ resourceId: 'lease-1', owner: 'worker-a', token: 'token-a', ttlMs: 100, now: 1000 });
  assert.equal(first.acquired, true);
  assert.equal(first.fencingToken, 0);

  const renewed = await provider.renewLease({ resourceId: 'lease-1', owner: 'worker-a', token: 'token-a', ttlMs: 100, now: 1050 });
  assert.deepEqual(
    { renewed: renewed.renewed, fencingToken: renewed.fencingToken, expiresAt: renewed.expiresAt },
    { renewed: true, fencingToken: 0, expiresAt: 1150 },
  );

  const conflict = await provider.acquireLease({ resourceId: 'lease-1', owner: 'worker-a', token: 'token-b', ttlMs: 100, now: 1060 });
  assert.deepEqual(
    { acquired: conflict.acquired, reason: conflict.reason },
    { acquired: false, reason: 'LEASE_TOKEN_CONFLICT' },
  );

  const held = await provider.acquireLease({ resourceId: 'lease-1', owner: 'worker-b', token: 'token-c', ttlMs: 100, now: 1060 });
  assert.deepEqual({ acquired: held.acquired, reason: held.reason }, { acquired: false, reason: 'LOCK_HELD' });

  const expired = await provider.renewLease({ resourceId: 'lease-1', owner: 'worker-a', token: 'token-a', ttlMs: 100, now: 2000 });
  assert.deepEqual({ renewed: expired.renewed, reason: expired.reason }, { renewed: false, reason: 'LEASE_EXPIRED' });

  const second = await provider.acquireLease({ resourceId: 'lease-1', owner: 'worker-a', token: 'token-d', ttlMs: 100, now: 2000 });
  assert.equal(second.fencingToken, 1);
  assert.equal(await provider.assertLease({ resourceId: 'lease-1', owner: 'worker-a', token: 'token-d', fencingToken: 1, now: 2000 }).then((r) => r.valid), true);

  const wrongFencing = await provider.releaseLease({ resourceId: 'lease-1', owner: 'worker-a', token: 'token-d', fencingToken: 99 });
  assert.deepEqual(wrongFencing, { released: false, reason: 'NOT_OWNER' });
  const released = await provider.releaseLease({ resourceId: 'lease-1', owner: 'worker-a', token: 'token-d', fencingToken: 1 });
  assert.equal(released.released, true);
  const third = await provider.acquireLease({ resourceId: 'lease-1', owner: 'worker-a', token: 'token-e', ttlMs: 100, now: 2100 });
  assert.equal(third.fencingToken, 2);
});

test('expired or mismatched lease cannot completeJob', async () => {
  const { provider } = fixture();
  const { job } = await provider.createJob(jobInput());
  const lease = await provider.acquireLease({
    resourceId: `job:${job.jobId}`, owner: 'worker-1', token: 'tok-1', ttlMs: 100, now: 1000,
  });
  await provider.transitionJob(job.jobId, ['QUEUED'], 'RUNNING', {
    leaseOwner: 'worker-1', leaseToken: 'tok-1', leaseExpiresAt: lease.expiresAt,
  }, 'worker-1', { lease, now: 1000 });

  await assert.rejects(
    provider.completeJob(job.jobId, null, { actor: 'worker-1', result: { ok: true }, lease, now: 5000 }),
    /STALE_LEASE/,
  );
  assert.equal((await provider.getJob(job.jobId)).status, 'RUNNING');
  await assert.rejects(
    provider.completeJob(job.jobId, null, {
      actor: 'worker-1', result: { ok: true }, lease: { ...lease, token: 'wrong' }, now: 1000,
    }),
    /STALE_LEASE/,
  );

  const done = await provider.completeJob(job.jobId, null, { actor: 'worker-1', result: { ok: true }, lease, now: 1000 });
  assert.equal(done.status, 'SUCCEEDED');
  assert.equal(done.result.ok, true);
});

test('active instance pointer is released after job completion', async () => {
  const { provider } = fixture();
  const { job } = await provider.createJob(jobInput());
  const pointerId = `instance:${job.instanceId}`;
  let pointer = await provider.findById(COLLECTIONS.locks, pointerId);
  assert.equal(pointer.activeJobId, job.jobId);
  assert.equal(pointer.owner, 'worker-1');
  assert.equal(pointer.fencingToken, 0);

  const lease = await provider.acquireLease({
    resourceId: `job:${job.jobId}`, owner: 'worker-1', token: 'tok-1', ttlMs: 1000, now: 1000,
  });
  await provider.transitionJob(job.jobId, ['QUEUED'], 'RUNNING', {
    leaseOwner: 'worker-1', leaseToken: 'tok-1', leaseExpiresAt: lease.expiresAt,
  }, 'worker-1', { lease, now: 1000 });
  const instance = { _id: job.instanceId, instanceId: job.instanceId, observed: 'READY', exists: true, access: true };
  await provider.completeJob(job.jobId, instance, { actor: 'worker-1', result: { ok: true }, lease, now: 1000 });

  pointer = await provider.findById(COLLECTIONS.locks, pointerId);
  assert.equal(pointer.activeJobId, null);
  assert.equal(pointer.state, 'IDLE');
  const next = await provider.createJob(jobInput({ idempotencyKey: 'key-2' }));
  assert.equal(next.created, true);
  assert.equal(next.job._id, jobIdFor('key-2'));
});

test('recoverExpiredLeases uses resolution for cloud conflict and never marks SUCCEEDED', async () => {
  const { provider, client } = fixture();
  const { job } = await provider.createJob(jobInput());
  await provider.transitionJob(job.jobId, ['QUEUED'], 'RUNNING', { leaseExpiresAt: 100 });
  const result = await provider.recoverExpiredLeases({
    now: 200,
    actor: 'reconciler',
    resolutions: { [job.jobId]: { exists: true, access: true, existsConfirmed: true } },
  });
  assert.deepEqual(result.recovered, [job.jobId]);
  const recovered = await provider.getJob(job.jobId);
  assert.equal(recovered.status, 'NEEDS_ATTENTION');
  assert.equal(recovered.recoveryReason, 'CLOUD_STATE_CONFLICT');
  assert.equal(client.store.np_jobs.some((j) => j.status === 'SUCCEEDED'), false);
  const pointer = await provider.findById(COLLECTIONS.locks, `instance:${job.instanceId}`);
  assert.equal(pointer.activeJobId, null);
});

test('recoverExpiredLeases moves stuck jobs to NEEDS_ATTENTION with audit', async () => {
  const { provider, client } = fixture();
  const { job } = await provider.createJob(jobInput());
  await provider.transitionJob(job.jobId, ['QUEUED'], 'RUNNING', { leaseExpiresAt: 100 });
  const result = await provider.recoverExpiredLeases({ now: 200, actor: 'reconciler' });
  assert.deepEqual(result.recovered, [job.jobId]);
  const recovered = await provider.getJob(job.jobId);
  assert.equal(recovered.status, 'NEEDS_ATTENTION');
  assert.equal(recovered.recoveryReason, 'LEASE_EXPIRED');
  assert.ok(client.store.np_audit_logs.some((event) => event.type === 'job.recovered'));
});

test('listJobs and listAudit support filtering and pagination', async () => {
  const { provider } = fixture();
  await provider.createJob(jobInput({ idempotencyKey: 'k1', instanceId: 'notes' }));
  await provider.createJob(jobInput({ idempotencyKey: 'k2', instanceId: 'photos' }));
  assert.equal((await provider.listJobs({ limit: 10 })).length, 2);
  assert.equal((await provider.listJobs({ instanceId: 'notes' })).length, 1);
  assert.equal((await provider.listJobs({ status: 'QUEUED' })).length, 2);
  assert.equal((await provider.listJobs({ limit: 1, offset: 1 })).length, 1);
  assert.equal((await provider.listAudit({ limit: 10 })).length, 2);
  const jobId = (await provider.listJobs({ instanceId: 'notes' }))[0].jobId;
  assert.equal((await provider.listAudit({ jobId })).length, 1);
});

test('schema management writes require explicit authorization', async () => {
  const { provider } = fixture();
  await assert.rejects(provider.ensureCollections(), /AUTHORIZATION_REQUIRED/);
  provider.authorizeSchemaWrites('grant-token-123', 'DEV-000.2 explicit schema grant');
  const result = await provider.ensureCollections([COLLECTIONS.jobs, COLLECTIONS.locks]);
  assert.deepEqual(result.created.map((c) => c.name), [COLLECTIONS.jobs, COLLECTIONS.locks]);
});
