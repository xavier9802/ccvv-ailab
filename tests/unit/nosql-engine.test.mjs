import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { CloudBaseNoSQLProvider, COLLECTIONS } from '../../packages/providers/cloudbase-nosql.mjs';
import { NoSQLDeploymentEngine, ENGINE_VERSION } from '../../services/deployment-worker/nosql-engine.mjs';

class FakeCollection {
  constructor(store, query = {}, limit = 100) {
    this._store = store;
    this._query = query;
    this._limit = limit;
  }
  where(query) { return new FakeCollection(this._store, query, this._limit); }
  limit(n) { return new FakeCollection(this._store, this._query, n); }
  async get() {
    return {
      data: this._store
        .filter((doc) => Object.entries(this._query).every(([k, v]) => doc[k] === v))
        .slice(0, this._limit)
        .map((doc) => structuredClone(doc)),
    };
  }
  async add(doc) {
    const stored = structuredClone(doc);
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
    };
  }
}

class FakeDB {
  constructor(store = {}) {
    this.store = store;
    this.txDepth = 0;
  }
  collection(name) {
    this.store[name] ??= [];
    return new FakeCollection(this.store[name]);
  }
  async runTransaction(cb) {
    this.txDepth += 1;
    const working = structuredClone(this.store);
    try {
      const txdb = new FakeDB(working);
      const value = await cb(txdb);
      this.store = working;
      return { result: value };
    } finally {
      this.txDepth -= 1;
    }
  }
}

// Every method is async and goes through the transaction guard. Delays,
// failures and results are controllable so async completion can be exercised.
function effectProvider(client) {
  const state = {
    calls: [],
    delays: {},
    failures: {},
    submitResult: null,
    statusResult: null,
    healthResult: { ok: true, status: 200 },
    resource: null,
  };
  const guard = () => assert.equal(client.txDepth, 0, 'cloud effect must run outside DB transaction');
  const wait = async (name) => {
    const ms = state.delays[name] ?? 0;
    if (ms > 0) await new Promise((resolve) => setTimeout(resolve, ms));
  };
  const fail = (name) => {
    const reason = state.failures[name];
    if (reason) throw new Error(typeof reason === 'string' ? reason : 'EFFECT_FAILED');
  };
  return {
    state,
    async inspect(id) {
      guard();
      state.calls.push(['inspect', id]);
      await wait('inspect');
      fail('inspect');
      return state.resource;
    },
    async ensure(id, operation, context) {
      guard();
      state.calls.push(['ensure', id, operation]);
      await wait('ensure');
      fail('ensure');
      if (operation === 'uninstall') {
        state.resource = null;
        return null;
      }
      // Late completion: this assignment happens even after a deadline timeout.
      state.resource = {
        exists: true,
        access: operation !== 'disable',
        dataset: 'dataset-1',
        ref: `service-${id}`,
        version: 'v2',
      };
      return state.resource;
    },
    async submit(id, operation, context) {
      guard();
      state.calls.push(['submit', id, operation]);
      await wait('submit');
      fail('submit');
      return state.submitResult;
    },
    async status(id, operation, context) {
      guard();
      state.calls.push(['status', id, operation]);
      await wait('status');
      fail('status');
      return state.statusResult;
    },
    async health(id, context) {
      guard();
      state.calls.push(['health', id]);
      await wait('health');
      fail('health');
      return state.healthResult;
    },
  };
}

function fixture() {
  const client = new FakeDB();
  const provider = new CloudBaseNoSQLProvider({ envId: 'wzlf-test-env-000', client });
  const effects = effectProvider(client);
  const engine = new NoSQLDeploymentEngine({ provider, effectProvider: effects, leaseOwner: 'worker-1' });
  return { client, provider, effects, engine };
}

const submit = (engine, key = 'key-1', operation = 'install', payload = {}) =>
  engine.submit({ instanceId: 'notes', operation, key, payload });

test('engine exports the expected version', () => {
  assert.equal(ENGINE_VERSION, '0.2.0-alpha');
});

test('NoSQL engine submit is idempotent and blocks duplicate operations', async () => {
  const { engine, client } = fixture();
  const a = await submit(engine);
  const b = await submit(engine);
  assert.equal(a.id ?? a.jobId, b.id ?? b.jobId);
  assert.equal(a.status, 'QUEUED');
  assert.equal(client.store.np_jobs.length, 1);
  await assert.rejects(submit(engine, 'key-1', 'disable'), /IDEMPOTENCY_CONFLICT/);
});

test('NoSQL engine blocks a second job while one is active', async () => {
  const { engine } = fixture();
  await submit(engine, 'key-1');
  await assert.rejects(submit(engine, 'key-2'), /INSTANCE_BUSY/);
});

test('submit normalizes payload and hands a requestHash to createJob', async () => {
  const { engine, provider } = fixture();
  let createInput = null;
  const originalCreateJob = provider.createJob.bind(provider);
  provider.createJob = async (input) => {
    createInput = input;
    return originalCreateJob(input);
  };
  const job = await submit(engine, 'key-1', 'install', {
    image: 'image:v2',
    envId: 'wzlf-test-env-000',
    serverName: 'notes-svc',
    resources: { cpu: 1, memory: 512 },
    version: 'v2',
  });
  assert.ok(createInput, 'createJob must be called');
  assert.equal(createInput.payload.imageUrl, 'image:v2');
  assert.equal(createInput.payload.envId, 'wzlf-test-env-000');
  assert.equal(createInput.payload.serverName, 'notes-svc');
  assert.deepEqual(createInput.payload.resources, { cpu: 1, memory: 512 });
  assert.equal(createInput.payload.expectedVersion, 'v2');
  assert.match(createInput.requestHash, /^[a-f0-9]{64}$/);
  const stored = await provider.getJob(job.jobId);
  assert.equal(stored.status, 'QUEUED');
});

test('P0-009: delayed async ensure completes as SUCCEEDED with READY instance', async () => {
  const { engine, provider, effects } = fixture();
  effects.state.delays.ensure = 20;
  const job = await submit(engine);
  const done = await engine.run(job.jobId, { now: 1000 });
  assert.equal(done.status, 'SUCCEEDED');
  assert.ok(effects.state.calls.some((c) => c[0] === 'ensure'), 'ensure must be called');
  const instance = await provider.findById(COLLECTIONS.instances, 'notes');
  assert.equal(instance.observed, 'READY');
  assert.notEqual(instance.observed, 'DISABLED');
  assert.equal(instance.dataset, 'dataset-1');
});

test('async ensure rejection lands in NEEDS_ATTENTION', async () => {
  const { engine, effects } = fixture();
  effects.state.failures.ensure = 'EFFECT_ASYNC_FAILED';
  const job = await submit(engine);
  const failed = await engine.run(job.jobId);
  assert.equal(failed.status, 'NEEDS_ATTENTION');
  assert.equal(failed.error, 'EFFECT_ASYNC_FAILED');
});

test('ensure deadline timeout lands in NEEDS_ATTENTION and late result is ignored', async () => {
  const { engine, provider, effects } = fixture();
  effects.state.delays.ensure = 100;
  const job = await submit(engine);
  const failed = await engine.run(job.jobId, { now: 1000, deadlineMs: 1010 });
  assert.equal(failed.status, 'NEEDS_ATTENTION');
  assert.match(failed.error, /TIMEOUT/);
  // Let the delayed ensure finish in the background. It must not be persisted.
  await new Promise((resolve) => setTimeout(resolve, 130));
  const latest = await provider.getJob(job.jobId);
  assert.equal(latest.status, 'NEEDS_ATTENTION');
  const instance = await provider.findById(COLLECTIONS.instances, 'notes');
  assert.equal(instance, null);
});

test('phased: ACCEPTED waits for cloud status, version and health before success', async () => {
  const { engine, provider, effects } = fixture();
  const job = await submit(engine, 'key-1', 'install', {
    imageUrl: 'image:v2',
    envId: 'wzlf-test-env-000',
    serverName: 'notes-svc',
    resources: { cpu: 1 },
    version: 'v2',
    expectedVersion: 'v2',
  });
  effects.state.submitResult = { status: 'ACCEPTED', operationId: 'op-1', taskId: 'task-1' };
  const accepted = await engine.tick(job.jobId, { now: 1000 });
  assert.equal(accepted.status, 'RUNNING');
  assert.equal(accepted.phase, 'WAITING_CLOUD');
  assert.notEqual(accepted.status, 'SUCCEEDED');

  effects.state.statusResult = {
    status: 'finished',
    EnvId: 'env-1',
    ServerName: 'notes-svc',
    TaskId: 'task-1',
    RequestId: 'req-1',
    version: 'v2',
  };
  const done = await engine.run(job.jobId, { now: 1001 });
  assert.equal(done.status, 'SUCCEEDED');
  assert.ok(effects.state.calls.some((c) => c[0] === 'status'), 'status must be polled');
  assert.ok(effects.state.calls.some((c) => c[0] === 'health'), 'health must be checked');
  const instance = await provider.findById(COLLECTIONS.instances, 'notes');
  assert.equal(instance.observed, 'READY');
});

test('unknown cloud status is never treated as success', async () => {
  const { engine, effects } = fixture();
  const job = await submit(engine);
  effects.state.submitResult = { status: 'ACCEPTED', operationId: 'op-1', taskId: 'task-1' };
  effects.state.statusResult = { status: 'UNKNOWN' };
  const failed = await engine.run(job.jobId);
  assert.equal(failed.status, 'NEEDS_ATTENTION');
  assert.ok(effects.state.calls.some((c) => c[0] === 'status'));
});

test('version mismatch lands in NEEDS_ATTENTION', async () => {
  const { engine, effects } = fixture();
  const job = await submit(engine, 'key-1', 'install', { version: 'v2', expectedVersion: 'v2' });
  effects.state.submitResult = { status: 'ACCEPTED', operationId: 'op-1', taskId: 'task-1' };
  effects.state.statusResult = { status: 'finished', TaskId: 'task-1', version: 'v3' };
  const failed = await engine.run(job.jobId);
  assert.equal(failed.status, 'NEEDS_ATTENTION');
  assert.equal(failed.error, 'VERSION_MISMATCH');
});

test('health failure prevents completion', async () => {
  const { engine, effects } = fixture();
  const job = await submit(engine);
  effects.state.healthResult = { ok: false, status: 500 };
  const failed = await engine.run(job.jobId);
  assert.equal(failed.status, 'NEEDS_ATTENTION');
  assert.equal(failed.error, 'HEALTH_CHECK_FAILED');
});

test('lease is instance-scoped and a stale token cannot complete the job', async () => {
  const { engine, provider, client } = fixture();
  const job = await submit(engine);
  const running = await engine.tick(job.jobId, { now: 1000 });
  assert.equal(running.status, 'RUNNING');
  assert.ok(client.store.np_locks.some((lock) => lock._id === 'instance:notes'));
  assert.ok(!client.store.np_locks.some((lock) => lock._id === `job:${job.jobId}`));

  const instanceDoc = {
    _id: 'notes', instanceId: 'notes', observed: 'READY', exists: true, access: true,
  };
  await assert.rejects(() => provider.completeJob(job.jobId, instanceDoc, {
    actor: 'worker-1',
    lease: { resourceId: 'instance:notes', owner: 'worker-1', token: 'stale-token', fencingToken: -1 },
  }));
});

test('crashAfterEffect keeps the job RUNNING with its lease retained', async () => {
  const { engine, provider } = fixture();
  const job = await submit(engine);
  await assert.rejects(
    () => engine.tick(job.jobId, { crashAfterEffect: true, now: 1000 }),
    /SIMULATED_PROCESS_INTERRUPTION/,
  );
  const stuck = await provider.getJob(job.jobId);
  assert.equal(stuck.status, 'RUNNING');
  const lock = await provider.findById(COLLECTIONS.locks, 'instance:notes');
  assert.equal(lock.owner, 'worker-1');
  assert.ok(lock.expiresAt > 1000);
});

test('recover inspects real cloud state before calling provider recovery', async () => {
  const { engine, provider, effects } = fixture();
  const job = await submit(engine);
  await provider.transitionJob(job.jobId, ['QUEUED'], 'RUNNING', {
    leaseOwner: 'worker-dead',
    leaseExpiresAt: 100,
  });
  let inspectCallsBeforeRecovery = -1;
  const originalRecover = provider.recoverExpiredLeases.bind(provider);
  provider.recoverExpiredLeases = async (args) => {
    inspectCallsBeforeRecovery = effects.state.calls.filter((call) => call[0] === 'inspect').length;
    return originalRecover(args);
  };
  const result = await engine.recover({ now: 200 });
  assert.ok(inspectCallsBeforeRecovery >= 1, 'inspect must run before recoverExpiredLeases');
  assert.deepEqual(result.recovered, [job.jobId]);
  const recovered = await provider.getJob(job.jobId);
  assert.equal(recovered.status, 'NEEDS_ATTENTION');
  assert.equal(recovered.recoveryReason, 'LEASE_EXPIRED');
});

test('NoSQL engine records provider failure as NEEDS_ATTENTION', async () => {
  const { engine, effects } = fixture();
  effects.state.failures.ensure = 'EFFECT_FAILED';
  const job = await submit(engine);
  const failed = await engine.run(job.jobId);
  assert.equal(failed.status, 'NEEDS_ATTENTION');
  assert.equal(failed.error, 'EFFECT_FAILED');
});

test('Engine rejects reused key with changed version and health endpoint',async()=>{const {engine}=fixture();await submit(engine,'key-conflict','install',{version:'1.0.0',healthUrl:'https://example.com/a'});await assert.rejects(submit(engine,'key-conflict','install',{version:'2.0.0',healthUrl:'https://example.com/b'}),/IDEMPOTENCY_CONFLICT/);});
