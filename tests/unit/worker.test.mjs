import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import {
  createDeploymentWorker,
  createCloudBaseEffectAdapter,
  runOnce,
  runLoop,
  WORKER_VERSION,
} from '../../services/deployment-worker/index.mjs';
import {
  createTcbrSdkTransport,
  defaultTcbrClientFactory,
  TCBR_SDK_VERSION,
} from '../../services/deployment-worker/sdk-transport.mjs';
import { COLLECTIONS } from '../../packages/providers/cloudbase-nosql.mjs';
import { PLATFORM_VERSION } from '../../packages/contracts/version.mjs';

const ENV = 'wzlf-test-env-000';
const SERVER = 'notes-svc';
const IMAGE = `ccr.ccs.tencentyun.com/ns/app@sha256:${'a'.repeat(64)}`;
const FUTURE = '2099-01-01T00:00:00.000Z';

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
  }
  collection(name) {
    this.store[name] ??= [];
    return new FakeCollection(this.store[name]);
  }
  async runTransaction(cb) {
    const working = structuredClone(this.store);
    const txdb = new FakeDB(working);
    const value = await cb(txdb);
    this.store = working;
    return { result: value };
  }
}

function fakeEnv() {
  return {
    CLOUDBASE_ENV_ID: ENV,
    CLOUDBASE_REGION: 'ap-shanghai',
    CLOUDBASE_SECRET_ID: 'FAKE_SECRET_ID',
    CLOUDBASE_SECRET_KEY: 'FAKE_SECRET_KEY',
    DEPLOYMENT_WRITE_AUTH_TOKEN: 'GRANT-TOKEN-WORKER-123456',
    DEPLOYMENT_WORKER_ID: 'worker-1',
    DEPLOYMENT_LEASE_TTL_MS: '60000',
  };
}

function fakeDeploymentTransport() {
  const state = { exists: false, taskStatus: 'creating', calls: [] };
  const transport = async (action, params) => {
    state.calls.push({ action, params });
    if (action === 'DescribeCloudRunServerDetail') {
      if (!state.exists) {
        return { Response: { Error: { Code: 'ResourceNotFound.ServerNotFound', Message: 'missing' }, RequestId: 'r-missing' } };
      }
      return {
        Response: {
          BaseInfo: { ServerName: SERVER, Status: 'normal', DefaultDomainName: 'https://notes.example.test' },
          ServerConfig: { Cpu: 0.25, Mem: 0.5, MinNum: 0, MaxNum: 1, Port: 3000, EnvParams: '' },
          OnlineVersionInfos: [{ VersionName: 'notes-svc-001', ImageUrl: IMAGE, FlowRatio: '100' }],
          RequestId: 'r-detail',
        },
      };
    }
    if (action === 'CreateCloudRunServer') {
      state.exists = true;
      state.taskStatus = 'finished';
      return { Response: { TaskId: 4242, RequestId: 'r-create' } };
    }
    if (action === 'UpdateCloudRunServer') {
      state.exists = true;
      state.taskStatus = 'finished';
      return { Response: { TaskId: 4243, RequestId: 'r-update' } };
    }
    if (action === 'DescribeServerManageTask') {
      return {
        Response: {
          IsExist: true,
          Task: { Id: params.TaskId, ServerName: SERVER, Status: state.taskStatus, VersionName: 'notes-svc-001' },
          RequestId: 'r-task',
        },
      };
    }
    if (action === 'DeleteCloudRunServer') return { Response: { RequestId: 'r-delete' } };
    return { Response: { RequestId: 'r-generic' } };
  };
  return { transport, state };
}

function grantForWrite() {
  return {
    token: fakeEnv().DEPLOYMENT_WRITE_AUTH_TOKEN,
    reason: 'DEV-000.3 local worker integration test',
    envId: ENV,
    serverName: SERVER,
    operation: ['CreateCloudRunServer', 'UpdateCloudRunServer', 'DeleteCloudRunServer'],
    taskId: null,
    imageUrl: IMAGE,
    resources: [`env/${ENV}/server/${SERVER}`],
    expiresAt: FUTURE,
  };
}

test('worker version and SDK transport are wired to the official tcbr SDK', async () => {
  assert.equal(WORKER_VERSION, PLATFORM_VERSION);
  assert.equal(TCBR_SDK_VERSION, '4.1.353');

  class FakeClient {
    constructor(config) {
      this.config = config;
    }
    async DescribeCloudRunServers(params) {
      return { Response: { EnvId: params.EnvId, RequestId: 'r-sdk' } };
    }
  }
  const transport = await createTcbrSdkTransport({
    credentials: { secretId: 'FAKE_ID', secretKey: 'FAKE_KEY', token: 'FAKE_TOKEN' },
    region: 'ap-shanghai',
    clientFactory: async () => FakeClient,
  });
  const out = await transport('DescribeCloudRunServers', { EnvId: ENV });
  assert.equal(out.Response.RequestId, 'r-sdk');
  assert.ok(!JSON.stringify(out).includes('FAKE_TOKEN'));

  // Real package initialization must not fail at module load time (no network call).
  const realTransport = await createTcbrSdkTransport({
    credentials: { secretId: 'FAKE_ID', secretKey: 'FAKE_KEY' },
    region: 'ap-shanghai',
    clientFactory: defaultTcbrClientFactory,
  });
  assert.equal(typeof realTransport, 'function');
});

test('worker refuses to start without runtime credentials', async () => {
  await assert.rejects(
    () => createDeploymentWorker({ env: { CLOUDBASE_ENV_ID: ENV }, deps: {} }),
    /CLOUDBASE_CREDENTIALS_REQUIRED/,
  );
});

test('independent worker calls the CloudBase Provider directly and completes a phased deploy', async () => {
  const { transport, state } = fakeDeploymentTransport();
  const databaseClient = new FakeDB();
  const worker = await createDeploymentWorker({
    env: fakeEnv(),
    deps: { deploymentTransport: transport, databaseClient, fetchImpl: async () => ({ status: 200 }) },
  });
  worker.deploymentProvider.authorizeWrites(grantForWrite());

  const job = await worker.engine.submit({
    instanceId: 'notes',
    operation: 'install',
    key: 'worker-key-1',
    payload: {
      imageUrl: IMAGE,
      envId: ENV,
      serverName: SERVER,
      resources: { cpu: 0.25, mem: 0.5 },
      version: 'notes-svc-001',
      expectedVersion: 'notes-svc-001',
      healthUrl: 'https://notes.example.test/api/health',
    },
  });
  assert.equal(job.status, 'QUEUED');

  const done = await worker.engine.run(job.jobId, { now: Date.now() });
  assert.equal(done.status, 'SUCCEEDED');
  assert.equal(done.phase, 'DONE');

  const actions = state.calls.map((call) => call.action);
  assert.ok(actions.includes('CreateCloudRunServer'), 'worker must call the real Provider write action');
  assert.ok(actions.includes('DescribeServerManageTask'), 'worker must poll the real cloud task');
  assert.ok(actions.includes('DescribeCloudRunServerDetail'), 'worker must verify the real version');

  const instance = await worker.nosqlProvider.findById(COLLECTIONS.instances, 'notes');
  assert.equal(instance.observed, 'READY');
  assert.equal(instance.serviceRef, 'https://notes.example.test');
});

test('runOnce processes queued jobs through the worker engine', async () => {
  const { transport } = fakeDeploymentTransport();
  const worker = await createDeploymentWorker({
    env: fakeEnv(),
    deps: {
      deploymentTransport: transport,
      databaseClient: new FakeDB(),
      fetchImpl: async () => ({ status: 200 }),
    },
  });
  worker.deploymentProvider.authorizeWrites(grantForWrite());
  await worker.engine.submit({
    instanceId: 'notes',
    operation: 'install',
    key: 'worker-key-2',
    payload: {
      imageUrl: IMAGE,
      serverName: SERVER,
      version: 'notes-svc-001',
      healthUrl: 'https://notes.example.test/api/health',
    },
  });
  const first = await runOnce(worker);
  assert.equal(first.length, 1);
  await runLoop(worker, { intervalMs: 0, maxCycles: 8 });
  const job = await worker.nosqlProvider.getJob(first[0].jobId);
  assert.equal(job.status, 'SUCCEEDED');
});

test('effect adapter never treats ResourceNotFound as an existing service', async () => {
  const { transport } = fakeDeploymentTransport();
  const worker = await createDeploymentWorker({
    env: fakeEnv(),
    deps: { deploymentTransport: transport, databaseClient: new FakeDB() },
  });
  const adapter = createCloudBaseEffectAdapter(worker.deploymentProvider);
  const observed = await adapter.inspect(SERVER);
  assert.deepEqual({ exists: observed.exists, access: observed.access }, { exists: false, access: false });
});
