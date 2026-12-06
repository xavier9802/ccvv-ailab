import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CloudBaseDeploymentProvider,
  API_HOST,
  API_VERSION,
  PROVIDER_VERSION,
  WRITE_ACTIONS,
  buildConfigItems,
} from '../../packages/providers/cloudbase-deployment.mjs';

const ENV = 'wzlf-d7g4e7sjb5570d346';
const fakeCreds = { secretId: 'FAKE_ID', secretKey: 'FAKE_KEY' };
const SERVER = 'poc-app';
const WRITE_TOKEN = 'GRANT-TOKEN-DEV0003-ABCDEFGH';
const DIGEST = 'a'.repeat(64);
const IMAGE = `ccr.ccs.tencentyun.com/ns/app@sha256:${DIGEST}`;
const FUTURE = '2099-01-01T00:00:00.000Z';

// 注入式 transport：记录调用，返回受控响应。不访问真实云 API。
function harness(overrides = {}) {
  const calls = [];
  const transport = async (action, params, opts) => {
    calls.push({ action, params, opts });
    if (typeof overrides.response === 'function') return overrides.response(action, params);
    if (overrides[action] !== undefined) return overrides[action];
    return { Response: { RequestId: 'req-test-001' } };
  };
  const provider = new CloudBaseDeploymentProvider({
    envId: ENV,
    region: 'ap-shanghai',
    credentials: fakeCreds,
    transport,
    ...overrides.provider,
  });
  return { provider, calls };
}

function restrictedGrant(overrides = {}) {
  return {
    token: WRITE_TOKEN,
    reason: 'approved DEV-000.3 restricted write',
    envId: ENV,
    serverName: SERVER,
    operation: 'CreateCloudRunServer',
    taskId: null,
    imageUrl: IMAGE,
    resources: [`env/${ENV}/server/${SERVER}`],
    expiresAt: FUTURE,
    ...overrides,
  };
}

test('TCBR contract constants and provider version are pinned', () => {
  assert.equal(API_HOST, 'tcbr.tencentcloudapi.com');
  assert.equal(API_VERSION, '2022-02-17');
  assert.equal(PROVIDER_VERSION, '0.2.0-alpha');
  assert.equal(WRITE_ACTIONS.size, 4);
});

test('constructor requires credentials and rejects invalid env/region', () => {
  assert.throws(
    () => new CloudBaseDeploymentProvider({ envId: ENV, region: 'ap-shanghai', credentials: null, transport: async () => ({}) }),
    /CREDENTIALS_REQUIRED/,
  );
  assert.throws(
    () => new CloudBaseDeploymentProvider({ envId: 'x!', region: 'ap-shanghai', credentials: fakeCreds, transport: async () => ({}) }),
    /INVALID_ENV_ID/,
  );
});

test('credentials and token never appear in enumerable instance DTO', () => {
  const { provider } = harness();
  const withToken = new CloudBaseDeploymentProvider({
    envId: ENV,
    region: 'ap-shanghai',
    credentials: { ...fakeCreds, token: 'TEMP_TOKEN_123' },
    transport: async () => ({}),
  });
  const json = JSON.stringify(provider) + JSON.stringify(withToken);
  assert.ok(!json.includes('FAKE_ID'));
  assert.ok(!json.includes('FAKE_KEY'));
  assert.ok(!json.includes('TEMP_TOKEN_123'));
});

test('WRITE methods denied without explicit grant (default deny, zero calls)', async () => {
  const { provider, calls } = harness();
  await assert.rejects(() => provider.createService({ serverName: SERVER, imageUrl: IMAGE }), /AUTHORIZATION_REQUIRED/);
  await assert.rejects(() => provider.deploy({ serverName: SERVER, imageUrl: IMAGE }), /AUTHORIZATION_REQUIRED/);
  await assert.rejects(() => provider.rollback({ serverName: SERVER, taskId: 1 }), /AUTHORIZATION_REQUIRED/);
  await assert.rejects(() => provider.deleteService({ serverName: SERVER, confirm: 'yes' }), /AUTHORIZATION_REQUIRED/);
  assert.equal(calls.length, 0, 'no cloud API call may occur without authorization');
});

test('legacy wildcard authorization is rejected', () => {
  const {provider}=harness({provider:{writeAuthToken:'GRANT-123'}});
  assert.throws(()=>provider.authorizeWrites('GRANT-123','user approved DEV-000.1 test deploy'), /LEGACY_WILDCARD_AUTHORIZATION_DISABLED/);
});

test('restricted grant authorizes an in-scope createService', async () => {
  const { provider, calls } = harness({
    provider: { writeAuthToken: WRITE_TOKEN },
    CreateCloudRunServer: { Response: { TaskId: 7, RequestId: 'req-create' } },
  });
  const r = provider.authorizeWrites(restrictedGrant());
  assert.equal(r.authorized, true);
  assert.equal(r.scope.envId, ENV);
  assert.ok(!JSON.stringify(r).includes(WRITE_TOKEN));
  const out = await provider.createService({ serverName: SERVER, imageUrl: IMAGE, port: 3000, minInstances: 0, maxInstances: 1, cpu: 0.25, mem: 0.5 });
  assert.equal(out.status, 'ACCEPTED');
  assert.equal(out.operationId, '7');
  assert.equal(out.requestId, 'req-create');
  assert.equal(calls[0].action, 'CreateCloudRunServer');
  assert.equal(calls[0].params.EnvId, ENV);
  assert.equal(calls[0].params.DeployInfo.DeployType, 'image');
  assert.equal(calls[0].params.DeployInfo.ImageUrl, IMAGE);
  assert.ok(Array.isArray(calls[0].params.Items));
});

test('restricted grant rejects wrong envId at authorization time', () => {
  const { provider } = harness({ provider: { writeAuthToken: WRITE_TOKEN } });
  assert.throws(
    () => provider.authorizeWrites(restrictedGrant({ envId: 'other-env-000' })),
    (e) => e.code === 'GRANT_SCOPE_MISMATCH' && e.dimension === 'envId',
  );
});

test('restricted grant rejects expired grant at authorization time', () => {
  const { provider } = harness({ provider: { writeAuthToken: WRITE_TOKEN } });
  assert.throws(
    () => provider.authorizeWrites(restrictedGrant({ expiresAt: '2000-01-01T00:00:00.000Z' })),
    /GRANT_EXPIRED/,
  );
});

test('restricted grant rejects wrong server, action, image, taskId and resources at call time', async () => {
  const otherImage = `ccr.ccs.tencentyun.com/ns/other@sha256:${'b'.repeat(64)}`;
  const cases = [
    {
      name: 'serverName',
      grant: restrictedGrant(),
      input: { serverName: 'other-app', imageUrl: IMAGE },
    },
    {
      name: 'operation',
      grant: restrictedGrant({ operation: 'DeleteCloudRunServer' }),
      input: { serverName: SERVER, imageUrl: IMAGE },
    },
    {
      name: 'imageUrl',
      grant: restrictedGrant(),
      input: { serverName: SERVER, imageUrl: otherImage },
    },
    {
      name: 'resources',
      grant: restrictedGrant({ resources: [`env/${ENV}/server/other-app`] }),
      input: { serverName: SERVER, imageUrl: IMAGE },
    },
  ];
  for (const c of cases) {
    const { provider, calls } = harness({ provider: { writeAuthToken: WRITE_TOKEN } });
    provider.authorizeWrites(c.grant);
    await assert.rejects(
      () => provider.createService(c.input),
      (e) => e.code === 'GRANT_SCOPE_MISMATCH' && e.dimension === c.name,
      c.name,
    );
    assert.equal(calls.length, 0, `${c.name} mismatch must not call cloud API`);
  }
  const { provider, calls } = harness({ provider: { writeAuthToken: WRITE_TOKEN } });
  provider.authorizeWrites(restrictedGrant({ operation: 'SubmitServerRollback', taskId: 7 }));
  await assert.rejects(
    () => provider.rollback({ serverName: SERVER, taskId: 8 }),
    (e) => e.code === 'GRANT_SCOPE_MISMATCH' && e.dimension === 'taskId',
  );
  assert.equal(calls.length, 0, 'taskId mismatch must not call cloud API');
});

test('rollback never forwards caller-supplied extra parameters', async () => {
  const { provider, calls } = harness({
    provider: { writeAuthToken: WRITE_TOKEN },
    SubmitServerRollback: { Response: { RequestId: 'r-rollback' } },
  });
  provider.authorizeWrites(restrictedGrant({ operation: 'SubmitServerRollback', taskId: 7, imageUrl: null }));
  const out = await provider.rollback({
    serverName: SERVER,
    taskId: 7,
    extra: { EnvId: 'evil-env', ServerName: 'evil-app', TaskId: 999, Foo: 'bar' },
  });
  assert.equal(out.status, 'ACCEPTED');
  assert.deepEqual(calls[0].params, { EnvId: ENV, ServerName: SERVER, TaskId: 7 });
  assert.ok(!JSON.stringify(calls).includes('evil-env'));
});

test('createService rejects mutable image tags (no latest / no digest)', async () => {
  const { provider, calls } = harness({ provider: { writeAuthToken: WRITE_TOKEN } });
  provider.authorizeWrites(restrictedGrant({ imageUrl: 'nginx:latest' }));
  await assert.rejects(
    () => provider.createService({ serverName: SERVER, imageUrl: 'nginx:latest' }),
    /IMMUTABLE_IMAGE_REQUIRED/,
  );
  assert.equal(calls.length, 0);
});

test('createService enforces registry whitelist and trusted releaseDigest', async () => {
  const evilImage = `evil.example.com/ns/app@sha256:${DIGEST}`;
  const { provider: p1, calls: c1 } = harness({
    provider: { writeAuthToken: WRITE_TOKEN },
    CreateCloudRunServer: { Response: { TaskId: 9, RequestId: 'r-ok' } },
  });
  p1.authorizeWrites(restrictedGrant({ imageUrl: evilImage }));
  await assert.rejects(
    () => p1.createService({ serverName: SERVER, imageUrl: evilImage }),
    /REGISTRY_NOT_ALLOWED/,
  );
  assert.equal(c1.length, 0);

  const { provider: p2, calls: c2 } = harness({
    provider: { writeAuthToken: WRITE_TOKEN },
    CreateCloudRunServer: { Response: { TaskId: 10, RequestId: 'r-ok' } },
  });
  p2.authorizeWrites(restrictedGrant());
  await assert.rejects(
    () => p2.createService({ serverName: SERVER, imageUrl: IMAGE, releaseDigest: 'b'.repeat(64) }),
    /RELEASE_DIGEST_MISMATCH/,
  );
  assert.equal(c2.length, 0);

  const out = await p2.createService({ serverName: SERVER, imageUrl: IMAGE, releaseDigest: DIGEST });
  assert.equal(out.status, 'ACCEPTED');
  assert.equal(c2.length, 1);
});

test('read discovery methods map to verified actions and return redacted DTOs', async () => {
  const { provider, calls } = harness({
    DescribeEnvBaseInfo: { Response: { EnvBaseInfo: { EnvId: ENV, Status: 'normal', Region: 'ap-shanghai', PackageType: 'Trial' }, RequestId: 'r1' } },
    DescribeCloudRunServers: { Response: { ServerList: [{ ServerName: 'xavier-lab-v3', Status: 'normal', ServerType: 'container' }], RequestId: 'r2' } },
  });
  const d = await provider.discover();
  assert.equal(d.status, 'DISCOVERED');
  assert.equal(d.envId, ENV);
  assert.equal(d.requestId, 'r1');
  const s = await provider.listServices();
  assert.equal(s.services[0].name, 'xavier-lab-v3');
  assert.deepEqual(calls.map((c) => c.action), ['DescribeEnvBaseInfo', 'DescribeCloudRunServers']);
});

test('getStatus parses top-level BaseInfo / ServerConfig / OnlineVersionInfos', async () => {
  const { provider, calls } = harness({
    DescribeCloudRunServerDetail: {
      Response: {
        RequestId: 'r-status',
        BaseInfo: { ServerName: SERVER, Status: 'normal', DefaultDomainName: 'https://poc.example.com', AccessTypes: ['PUBLIC'] },
        ServerConfig: {
          Cpu: 0.25, Mem: 0.5, MinNum: 0, MaxNum: 1, Port: 3000,
          EnvParams: [{ Name: 'API_TOKEN', Value: 'SUPER_SECRET_VALUE' }],
        },
        OnlineVersionInfos: [{ VersionName: 'poc-002', ImageUrl: IMAGE, FlowRatio: 100 }],
      },
    },
  });
  const s = await provider.getStatus(SERVER);
  assert.deepEqual(calls[0].params, { EnvId: ENV, ServerName: SERVER });
  assert.equal(s.serverName, SERVER);
  assert.equal(s.serviceStatus, 'normal');
  assert.equal(s.defaultDomain, 'https://poc.example.com');
  assert.equal(s.config.cpu, 0.25);
  assert.equal(s.config.mem, 0.5);
  assert.equal(s.config.min, 0);
  assert.equal(s.config.max, 1);
  assert.equal(s.config.port, 3000);
  assert.deepEqual(s.config.envParams, { configured: true, count: 1 });
  assert.ok(!JSON.stringify(s).includes('SUPER_SECRET_VALUE'));
  assert.deepEqual(s.onlineVersions, [{ name: 'poc-002', imageUrl: IMAGE, flowRatio: 100 }]);
  assert.equal(s.requestId, 'r-status');
});

// Regression from a REAL cloud response (2026-12-04): tcbr returns FlowRatio
// as a decimal string "100", not a number. Numeric-only checks dropped it to null.
test('getStatus parses string FlowRatio from real tcbr response', async () => {
  const { provider } = harness({
    DescribeCloudRunServerDetail: {
      Response: {
        RequestId: 'r-real',
        BaseInfo: { ServerName: SERVER, Status: 'normal', DefaultDomainName: 'https://poc.example.com' },
        ServerConfig: { Cpu: 0.25, Mem: 0.5, MinNum: 0, MaxNum: 1, Port: 3000, EnvParams: '{}' },
        OnlineVersionInfos: [{ VersionName: 'poc-001', ImageUrl: IMAGE, FlowRatio: '100' }],
      },
    },
  });
  const s = await provider.getStatus(SERVER);
  assert.equal(s.onlineVersions[0].flowRatio, 100);
  assert.equal(typeof s.onlineVersions[0].flowRatio, 'number');
});

test('getOperationStatus sends ServerName and parses Task / IsExist / Steps', async () => {
  const { provider, calls } = harness({
    DescribeServerManageTask: {
      Response: {
        RequestId: 'r-task',
        IsExist: true,
        Task: {
          Id: 42, ServerName: SERVER, Status: 'deploying', VersionName: 'poc-003',
          Steps: [{ Name: 'build', Status: 'success' }, { Step: 'release', Status: 'running' }],
        },
      },
    },
  });
  const out = await provider.getOperationStatus(42, SERVER);
  assert.deepEqual(calls[0].params, { EnvId: ENV, ServerName: SERVER, TaskId: 42 });
  assert.equal(out.state, 'deploying');
  assert.equal(out.serverName, SERVER);
  assert.equal(out.taskId, 42);
  assert.equal(out.isExist, true);
  assert.equal(out.versionName, 'poc-003');
  assert.deepEqual(out.steps, [
    { name: 'build', status: 'success' },
    { name: 'release', status: 'running' },
  ]);
  assert.equal(out.requestId, 'r-task');

  const missing = harness();
  await assert.rejects(() => missing.provider.getOperationStatus(42), /SERVER_NAME_REQUIRED/);
  assert.equal(missing.calls.length, 0);
});

test('getLogs uses only EnvId + RunId, parses string array and redacts entries', async () => {
  const { provider, calls } = harness({
    DescribeCloudRunProcessLog: {
      Response: {
        RequestId: 'r-log',
        Logs: ['first token=SECRET_TOKEN_XYZ end', 'x'.repeat(2500), 'plain line'],
      },
    },
  });
  const out = await provider.getLogs(SERVER, { runId: 'run-123' });
  assert.deepEqual(calls[0].params, { EnvId: ENV, RunId: 'run-123' });
  assert.equal(calls[0].action, 'DescribeCloudRunProcessLog');
  assert.equal(out.kind, 'process');
  assert.ok(Array.isArray(out.entries));
  assert.equal(out.entries.length, 3);
  assert.equal(typeof out.entries[0], 'string');
  assert.ok(out.entries[0].includes('[REDACTED]'));
  assert.ok(!JSON.stringify(out).includes('SECRET_TOKEN_XYZ'));
  assert.equal(out.entries[1].length, 2000);
  assert.equal(out.requestId, 'r-log');

  const missing = harness();
  await assert.rejects(() => missing.provider.getLogs(SERVER), /RUN_ID_REQUIRED/);
  assert.equal(missing.calls.length, 0);
});

test('build logs are a distinct kind/action and never mixed with process logs', async () => {
  const { provider, calls } = harness({
    DescribeCloudRunBuildLog: {
      Response: { RequestId: 'r-build', Logs: ['building', 'token=SECRET_BUILD done'] },
    },
  });
  const out = await provider.getBuildLogs(2616227579);
  assert.equal(out.kind, 'build');
  assert.deepEqual(calls[0].params, { EnvId: ENV, BuildId: 2616227579 });
  assert.ok(!JSON.stringify(out).includes('SECRET_BUILD'));
  const alias = await provider.describeDeployLog(2616227579);
  assert.equal(alias.kind, 'build');
  assert.deepEqual(calls.map((c) => c.action), ['DescribeCloudRunBuildLog', 'DescribeCloudRunBuildLog']);
});

test('temporary credentials add x-tc-token header without leaking it', async () => {
  const originalFetch = globalThis.fetch;
  let sentHeaders = null;
  globalThis.fetch = async (_url, opts) => {
    sentHeaders = opts.headers;
    return {
      ok: true,
      json: async () => ({ Response: { RequestId: 'r-token', EnvBaseInfo: { EnvId: ENV, Status: 'normal' } } }),
    };
  };
  try {
    const provider = new CloudBaseDeploymentProvider({
      envId: ENV,
      region: 'ap-shanghai',
      credentials: { ...fakeCreds, token: 'TEMP_TOKEN_123' },
    });
    const out = await provider.discover();
    assert.equal(sentHeaders['x-tc-token'], 'TEMP_TOKEN_123');
    assert.equal(out.requestId, 'r-token');
    const serialized = JSON.stringify(provider) + JSON.stringify(out);
    assert.ok(!serialized.includes('TEMP_TOKEN_123'));
    assert.ok(!serialized.includes('FAKE_KEY'));
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('_call retries network/5xx errors only, with injected sleep', async () => {
  let n = 0;
  const sleeps = [];
  const { provider, calls } = harness({
    provider: { maxRetries: 2, sleep: async (ms) => { sleeps.push(ms); } },
    response: () => {
      n += 1;
      if (n <= 2) throw new Error('HTTP_503');
      return { Response: { RequestId: 'r-ok', ServerList: [] } };
    },
  });
  const out = await provider.listServices();
  assert.equal(out.requestId, 'r-ok');
  assert.equal(calls.length, 3);
  assert.deepEqual(sleeps, [5, 10]);
});

test('_call does not retry non-retryable errors and sanitizes them', async () => {
  const { provider, calls } = harness({
    response: () => { throw new Error('InvalidParameter'); },
  });
  await assert.rejects(
    () => provider.listServices(),
    (e) => e.code === 'InvalidParameter' && e.action === 'DescribeCloudRunServers' && e.retryable === false,
  );
  assert.equal(calls.length, 1);
});

test('_call times out with AbortSignal.timeout', async () => {
  const { provider, calls } = harness({
    provider: { timeoutMs: 10, maxRetries: 0 },
    response: () => new Promise(() => {}),
  });
  await assert.rejects(
    () => provider.listServices(),
    (e) => e.code === 'TIMEOUT' && e.action === 'DescribeCloudRunServers',
  );
  assert.equal(calls.length, 1);
});

test('API errors surface only code / requestId / action without raw secrets', async () => {
  const { provider } = harness({
    DescribeCloudRunServers: {
      Response: { Error: { Code: 'AuthFailure', Message: 'no permission secret detail' }, RequestId: 'rerr' },
    },
  });
  await assert.rejects(
    () => provider.listServices(),
    (e) => e.code === 'AuthFailure'
      && e.message === 'AuthFailure'
      && e.requestId === 'rerr'
      && e.action === 'DescribeCloudRunServers'
      && !e.message.includes('secret detail'),
  );
});

test('buildConfigItems encodes numeric and list config correctly', () => {
  const items = buildConfigItems({ port: 3000, cpu: 0.25, mem: 0.5, minInstances: 0, maxInstances: 1, accessTypes: ['PUBLIC'] });
  const get = (k) => items.find((i) => i.Key === k);
  assert.equal(get('Port').IntValue, 3000);
  assert.equal(get('CpuSpecs').FloatValue, 0.25);
  assert.equal(get('MemSpecs').FloatValue, 0.5);
  assert.equal(get('MinNum').IntValue, 0);
  assert.equal(get('MaxNum').IntValue, 1);
  assert.deepEqual(get('AccessTypes').ArrayValue, ['PUBLIC']);
});
