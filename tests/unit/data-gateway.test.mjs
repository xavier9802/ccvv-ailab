import test from 'node:test';
import assert from 'node:assert/strict';
import {
  GATEWAY_VERSION,
  PlatformDataGateway,
} from '../../packages/gateway/data-gateway.mjs';

const TOKEN_A = 'app-alpha-token-0123456789';
const TOKEN_B = 'app-beta-token-0123456789';
const TOKEN_C = 'app-alpha-rotated-token-0123456789';
const TOKEN_D = 'app-expired-token-0123456789';
const TOKEN_E = 'app-dto-token-0123456789';
const INSTANCE_A = 'inst-alpha-001';
const INSTANCE_B = 'inst-beta-001';
const BUSINESS_COLLECTION = 'np_app_notes';
const PLATFORM_COLLECTIONS = ['np_jobs', 'np_instances', 'np_locks', 'np_audit_logs'];

function fakeProvider() {
  const store = {
    np_app_notes: [
      { _id: 'note-a', appId: 'app.alpha.test', instanceId: INSTANCE_A, title: 'alpha note', body: 'alpha body', status: 'ACTIVE' },
      { _id: 'note-b', appId: 'app.beta.test', instanceId: INSTANCE_B, title: 'beta note', body: 'beta body', status: 'ACTIVE' },
      {
        _id: 'note-sensitive', appId: 'app.alpha.test', instanceId: INSTANCE_A,
        title: 'sensitive', token: 'plain-secret-token', apiKey: 'key-123', tokenHash: 'deadbeef',
      },
    ],
  };
  const audits = [];
  const calls = [];
  const matchesOwner = (row, owner) => Object.entries(owner).every(([key, value]) => row[key] === value);
  const matchesQuery = (row, query) => Object.entries(query).every(([key, value]) => {
    if (key === '$and' && Array.isArray(value)) return value.every((part) => matchesQuery(row, part));
    if (key === '$or' && Array.isArray(value)) return value.some((part) => matchesQuery(row, part));
    if (['$limit', '$offset', '$sort', '$skip'].includes(key)) return true;
    return row[key] === value;
  });

  return {
    store,
    audits,
    calls,
    async appendAudit(event) { audits.push(event); return event; },
    async findMany(collection, query, limit, offset) {
      calls.push(['findMany', collection, { ...query }, limit, offset]);
      const rows = (store[collection] ?? []).filter((row) => matchesQuery(row, query));
      const from = offset ?? 0;
      return rows.slice(from, from + (limit ?? rows.length));
    },
    async findById(collection, id) {
      calls.push(['findById', collection, id]);
      return (store[collection] ?? []).find((row) => row._id === id) ?? null;
    },
    async insert(collection, doc) {
      calls.push(['insert', collection, doc._id]);
      (store[collection] ??= []).push(doc);
      return { insertedId: doc._id ?? 'generated' };
    },
    async update(collection, id, patch) {
      calls.push(['update', collection, id]);
      const row = (store[collection] ?? []).find((item) => item._id === id);
      if (!row) throw new Error('NOT_FOUND');
      Object.assign(row, patch);
      return { updated: 1 };
    },
    async delete(collection, id) {
      calls.push(['delete', collection, id]);
      const rows = store[collection] ?? [];
      const index = rows.findIndex((item) => item._id === id);
      if (index < 0) return { deleted: 0 };
      rows.splice(index, 1);
      return { deleted: 1 };
    },
    async updateOwned(collection, id, patch, owner) {
      calls.push(['updateOwned', collection, id, { ...owner }]);
      const row = (store[collection] ?? []).find((item) => item._id === id);
      if (!row || !matchesOwner(row, owner)) return { updated: 0 };
      Object.assign(row, patch);
      return { updated: 1 };
    },
    async deleteOwned(collection, id, owner) {
      calls.push(['deleteOwned', collection, id, { ...owner }]);
      const rows = store[collection] ?? [];
      const index = rows.findIndex((item) => item._id === id);
      if (index < 0 || !matchesOwner(rows[index], owner)) return { deleted: 0 };
      rows.splice(index, 1);
      return { deleted: 1 };
    },
  };
}

function legacyFakeProvider() {
  const provider = fakeProvider();
  delete provider.updateOwned;
  delete provider.deleteOwned;
  return provider;
}

const GRANTS_ALPHA = [{
  collection: BUSINESS_COLLECTION,
  operations: ['read', 'insert', 'update', 'delete'],
  fields: ['_id', 'appId', 'instanceId', 'title', 'body', 'status'],
  operators: ['$eq', '$and', '$limit', '$offset'],
}];
const GRANTS_BETA = [{
  collection: BUSINESS_COLLECTION,
  operations: ['read'],
  fields: ['_id', 'appId', 'instanceId', 'title'],
  operators: ['$eq'],
}];

function readAs(alpha = true) {
  return {
    appId: alpha ? 'app.alpha.test' : 'app.beta.test',
    token: alpha ? TOKEN_A : TOKEN_B,
    instanceId: alpha ? INSTANCE_A : INSTANCE_B,
    collection: BUSINESS_COLLECTION,
    query: { appId: alpha ? 'app.alpha.test' : 'app.beta.test' },
  };
}

function gateway() {
  const provider = fakeProvider();
  const apps = [
    PlatformDataGateway.registerApp({
      appId: 'app.alpha.test',
      instanceId: INSTANCE_A,
      token: TOKEN_A,
      grants: GRANTS_ALPHA,
      manifest: { appId: 'app.alpha.test', database: { collections: [BUSINESS_COLLECTION] } },
    }),
    PlatformDataGateway.registerApp({
      appId: 'app.beta.test',
      instanceId: INSTANCE_B,
      token: TOKEN_B,
      grants: GRANTS_BETA,
    }),
  ];
  return { provider, gw: new PlatformDataGateway({ provider, apps }) };
}

test('gateway exports version and registry keeps identity fields without plaintext token', () => {
  assert.equal(GATEWAY_VERSION, '0.2.0-alpha');
  const entry = PlatformDataGateway.registerApp({
    appId: 'app.alpha.test',
    instanceId: INSTANCE_A,
    token: TOKEN_A,
    grants: GRANTS_ALPHA,
    manifest: { appId: 'app.alpha.test', token: 'should-not-be-kept' },
    expiresAt: '2030-01-01T00:00:00.000Z',
  });
  assert.equal(entry.tokenHash.length, 64);
  assert.equal(JSON.stringify(entry).includes(TOKEN_A), false);
  assert.equal(entry.instanceId, INSTANCE_A);
  assert.equal(entry.revoked, false);
  assert.equal(entry.rotation.count, 0);
  assert.ok(entry.tokenExpiresAt);
  assert.equal(entry.manifest.token, undefined);
});

test('verifyApp returns sanitized DTO', () => {
  const { gw } = gateway();
  const dto = gw.verifyApp('app.alpha.test', TOKEN_A, INSTANCE_A);
  assert.equal(dto.appId, 'app.alpha.test');
  assert.equal(dto.instanceId, INSTANCE_A);
  assert.equal(dto.tokenHash, undefined);
  assert.equal(JSON.stringify(dto).includes(TOKEN_A), false);
});

test('platform core collections can never be granted', () => {
  for (const collection of PLATFORM_COLLECTIONS) {
    assert.throws(
      () => PlatformDataGateway.registerApp({
        appId: 'app.alpha.test',
        instanceId: INSTANCE_A,
        token: TOKEN_A,
        grants: [{ collection, operations: ['read'] }],
      }),
      /INTERNAL_COLLECTION_NOT_GRANTABLE/,
    );
  }
});

test('platform core collections can never be accessed through gateway', async () => {
  const { gw } = gateway();
  for (const collection of PLATFORM_COLLECTIONS) {
    await assert.rejects(
      gw.read({ ...readAs(), collection }),
      /INTERNAL_COLLECTION_FORBIDDEN/,
    );
  }
});

test('gateway allows scoped read of business collection and writes complete ALLOW audit', async () => {
  const { gw, provider } = gateway();
  const result = await gw.read(readAs());
  assert.deepEqual(result.data.map((row) => row._id), ['note-a', 'note-sensitive']);
  const audit = provider.audits.at(-1);
  assert.equal(audit.decision, 'ALLOW');
  assert.equal(audit.actor, 'app.alpha.test');
  assert.equal(audit.instanceId, INSTANCE_A);
  assert.equal(audit.operation, 'read');
  assert.equal(audit.collection, BUSINESS_COLLECTION);
  assert.equal(audit.targetResource, BUSINESS_COLLECTION);
  assert.ok(audit.createdAt);
});

test('gateway enforces app token and install instance identity', async () => {
  const { gw } = gateway();
  await assert.rejects(
    gw.read({ ...readAs(), token: 'wrong-token-0123456789' }),
    /INVALID_APP_TOKEN/,
  );
  await assert.rejects(
    gw.read({ ...readAs(), instanceId: 'inst-other-001' }),
    /INSTANCE_IDENTITY_MISMATCH/,
  );
  const withoutInstance = readAs();
  delete withoutInstance.instanceId;
  await assert.rejects(gw.read(withoutInstance), /INSTANCE_IDENTITY_MISMATCH/);
  await assert.rejects(
    gw.read({ ...readAs(), appId: 'app.unknown.test' }),
    /APP_NOT_REGISTERED/,
  );
});

test('gateway blocks cross-app access to business collections', async () => {
  const { gw } = gateway();
  const result = await gw.read(readAs());
  assert.equal(result.data.some((row) => row.appId === 'app.beta.test'), false);
  await assert.rejects(
    gw.read({ ...readAs(), query: { appId: 'app.beta.test' } }),
    /TENANT_SCOPE_REQUIRED/,
  );
  await assert.rejects(
    gw.update({
      appId: 'app.beta.test', token: TOKEN_B, instanceId: INSTANCE_B,
      collection: BUSINESS_COLLECTION, id: 'note-a', patch: { title: 'hacked' },
    }),
    /COLLECTION_ACCESS_DENIED/,
  );
});

test('gateway enforces ownership atomically on update/delete and writes complete deny audit', async () => {
  const { gw, provider } = gateway();
  await assert.rejects(
    gw.update({
      ...readAs(), id: 'note-b', patch: { title: 'hacked' },
    }),
    /TENANT_SCOPE_REQUIRED/,
  );
  assert.equal(provider.store.np_app_notes.find((row) => row._id === 'note-b').title, 'beta note');

  const audit = provider.audits.at(-1);
  assert.equal(audit.decision, 'DENY');
  assert.equal(audit.actor, 'app.alpha.test');
  assert.equal(audit.instanceId, INSTANCE_A);
  assert.equal(audit.operation, 'update');
  assert.equal(audit.collection, BUSINESS_COLLECTION);
  assert.equal(audit.targetResource, 'note-b');
  assert.equal(JSON.stringify(audit).includes(TOKEN_A), false);

  const ownCall = provider.calls.filter((call) => call[0] === 'updateOwned').at(-1);
  assert.deepEqual(ownCall[3], { appId: 'app.alpha.test', instanceId: INSTANCE_A });

  await assert.rejects(
    gw.delete({ ...readAs(), id: 'note-b' }),
    /TENANT_SCOPE_REQUIRED/,
  );
  assert.equal(provider.store.np_app_notes.some((row) => row._id === 'note-b'), true);
});

test('gateway uses atomic provider methods without a read-before-write', async () => {
  const { gw, provider } = gateway();
  await gw.update({ ...readAs(), id: 'note-a', patch: { title: 'updated' } });
  const updateTrace = provider.calls.filter((call) => ['updateOwned', 'findById'].includes(call[0]));
  assert.equal(updateTrace.at(-1)[0], 'updateOwned');

  await gw.delete({ ...readAs(), id: 'note-a' });
  const deleteTrace = provider.calls.filter((call) => ['deleteOwned', 'findById'].includes(call[0]));
  assert.equal(deleteTrace.at(-1)[0], 'deleteOwned');
});

test('gateway falls back to findById then update/delete for legacy providers', async () => {
  const provider = legacyFakeProvider();
  const gw = new PlatformDataGateway({
    provider,
    apps: [PlatformDataGateway.registerApp({
      appId: 'app.alpha.test', instanceId: INSTANCE_A, token: TOKEN_A, grants: GRANTS_ALPHA,
    })],
  });

  provider.calls.length = 0;
  await gw.update({ ...readAs(), id: 'note-a', patch: { title: 'legacy' } });
  assert.deepEqual(provider.calls.map((call) => call[0]), ['findById', 'update']);

  provider.calls.length = 0;
  await assert.rejects(
    gw.update({ ...readAs(), id: 'note-b', patch: { title: 'hacked' } }),
    /TENANT_SCOPE_REQUIRED/,
  );
  assert.deepEqual(provider.calls.map((call) => call[0]), ['findById']);

  provider.calls.length = 0;
  await gw.delete({ ...readAs(), id: 'note-sensitive' });
  assert.deepEqual(provider.calls.map((call) => call[0]), ['findById', 'delete']);
});

test('gateway rejects token expiry, revocation and rotates tokens', async () => {
  const expiredProvider = fakeProvider();
  const expiredGw = new PlatformDataGateway({
    provider: expiredProvider,
    apps: [PlatformDataGateway.registerApp({
      appId: 'app.expired.test', instanceId: 'inst-expired-001', token: TOKEN_D,
      grants: GRANTS_ALPHA, expiresAt: Date.now() - 1000,
    })],
  });
  await assert.rejects(
    expiredGw.read({
      appId: 'app.expired.test', token: TOKEN_D, instanceId: 'inst-expired-001',
      collection: BUSINESS_COLLECTION, query: { appId: 'app.expired.test' },
    }),
    /TOKEN_EXPIRED/,
  );

  const revoked = gateway();
  await revoked.gw.revokeToken('app.alpha.test', TOKEN_A, 'compromised', { instanceId: INSTANCE_A });
  await assert.rejects(revoked.gw.read(readAs()), /TOKEN_REVOKED/);
  assert.ok(revoked.provider.audits.some((event) => event.operation === 'revokeToken' && event.decision === 'ALLOW'));

  const rotated = gateway();
  const dto = await rotated.gw.rotateToken('app.alpha.test', TOKEN_A, TOKEN_C, {
    instanceId: INSTANCE_A,
    expiresAt: Date.now() + 60000,
  });
  assert.equal(dto.rotation.count, 1);
  assert.equal(dto.tokenHash, undefined);
  await assert.rejects(rotated.gw.read(readAs()), /INVALID_APP_TOKEN/);
  assert.equal((await rotated.gw.read({ ...readAs(), token: TOKEN_C })).collection, BUSINESS_COLLECTION);
  assert.ok(rotated.provider.audits.some((event) => event.operation === 'rotateToken' && event.decision === 'ALLOW'));
});

test('gateway enforces field allow-list and rejects nested/dotted field names', async () => {
  const { gw } = gateway();
  await assert.rejects(
    gw.read({ ...readAs(), query: { appId: 'app.alpha.test', secretField: 'x' } }),
    /FIELD_NOT_ALLOWED/,
  );
  await assert.rejects(
    gw.read({ ...readAs(), query: { appId: 'app.alpha.test', 'title.x': 'y' } }),
    /FIELD_NOT_ALLOWED/,
  );
  await assert.rejects(
    gw.insert({ ...readAs(), document: { _id: 'note-x', title: 'x', apiKey: 'key' } }),
    /FIELD_NOT_ALLOWED/,
  );
});

test('gateway enforces operator allow-list and rejects $where/$expr', async () => {
  const { gw } = gateway();
  await assert.rejects(
    gw.read({ ...readAs(), query: { appId: 'app.alpha.test', $where: 'true' } }),
    /OPERATOR_NOT_ALLOWED/,
  );
  await assert.rejects(
    gw.read({ ...readAs(), query: { appId: 'app.alpha.test', $expr: {} } }),
    /OPERATOR_NOT_ALLOWED/,
  );
  await assert.rejects(
    gw.read({ ...readAs(), query: { appId: 'app.alpha.test', $ne: 'x' } }),
    /OPERATOR_NOT_ALLOWED/,
  );
  const result = await gw.read({
    ...readAs(),
    query: { appId: 'app.alpha.test', $and: [{ status: 'ACTIVE' }] },
  });
  assert.equal(result.data.length, 1);
});

test('gateway forbids modifying ownership fields and nested ownership paths', async () => {
  const { gw, provider } = gateway();
  const patches = [
    { appId: 'app.beta.test' },
    { instanceId: INSTANCE_B },
    { _id: 'note-hacked' },
    { scope: 'other' },
    { 'appId.x': 'y' },
  ];
  for (const patch of patches) {
    await assert.rejects(
      gw.update({ ...readAs(), id: 'note-a', patch }),
      /OWNERSHIP_FIELD_IMMUTABLE/,
    );
  }
  assert.equal(provider.store.np_app_notes.find((row) => row._id === 'note-a').appId, 'app.alpha.test');
});

test('gateway insert forces owner scope and writes complete write audit', async () => {
  const { gw, provider } = gateway();
  const inserted = await gw.insert({
    ...readAs(),
    document: { _id: 'note-c', title: 'created', appId: 'app.beta.test' },
  });
  assert.equal(inserted.document.appId, 'app.alpha.test');
  assert.equal(inserted.document.instanceId, INSTANCE_A);
  const audit = provider.audits.at(-1);
  assert.equal(audit.decision, 'ALLOW');
  assert.equal(audit.actor, 'app.alpha.test');
  assert.equal(audit.operation, 'insert');
  assert.equal(audit.targetResource, 'note-c');
});

test('gateway sanitizes returned DTOs', async () => {
  const { gw } = gateway();
  const result = await gw.read(readAs());
  const sensitive = result.data.find((row) => row._id === 'note-sensitive');
  assert.equal(sensitive.token, undefined);
  assert.equal(sensitive.apiKey, undefined);
  assert.equal(sensitive.tokenHash, undefined);
  assert.equal(sensitive.title, 'sensitive');

  const provider = fakeProvider();
  const dtoGw = new PlatformDataGateway({
    provider,
    apps: [PlatformDataGateway.registerApp({
      appId: 'app.dto.test', instanceId: 'inst-dto-001', token: TOKEN_E,
      grants: [{ collection: BUSINESS_COLLECTION, operations: ['insert'] }],
    })],
  });
  const inserted = await dtoGw.insert({
    appId: 'app.dto.test', token: TOKEN_E, instanceId: 'inst-dto-001',
    collection: BUSINESS_COLLECTION,
    document: { _id: 'note-dto', title: 'x', apiKey: 'key', secret: 'secret' },
  });
  assert.equal(inserted.document.apiKey, undefined);
  assert.equal(inserted.document.secret, undefined);
  assert.equal(inserted.document.appId, 'app.dto.test');
});

test('gateway enforces pagination and request resource limits', async () => {
  const { gw } = gateway();
  await assert.rejects(gw.read({ ...readAs(), limit: 201 }), /LIMIT_EXCEEDED/);
  await assert.rejects(gw.read({ ...readAs(), offset: 10001 }), /OFFSET_EXCEEDED/);
  await assert.rejects(
    gw.read({ ...readAs(), query: { appId: 'app.alpha.test', $limit: 500 } }),
    /LIMIT_EXCEEDED/,
  );
  const tooManyKeys = { appId: 'app.alpha.test' };
  for (let i = 0; i < 51; i += 1) tooManyKeys[`field${i}`] = 1;
  await assert.rejects(gw.read({ ...readAs(), query: tooManyKeys }), /RESOURCE_LIMIT_EXCEEDED/);

  const paged = await gw.read({ ...readAs(), limit: 1, offset: 0 });
  assert.equal(paged.pagination.limit, 1);
  assert.equal(paged.pagination.offset, 0);
  assert.equal(paged.data.length, 1);
});

test('audit write failure does not swallow the original business error', async () => {
  const provider = fakeProvider();
  provider.appendAudit = async () => { throw new Error('AUDIT_DOWN'); };
  const gw = new PlatformDataGateway({
    provider,
    apps: [PlatformDataGateway.registerApp({
      appId: 'app.alpha.test', instanceId: INSTANCE_A, token: TOKEN_A, grants: GRANTS_ALPHA,
    })],
  });
  await assert.rejects(
    gw.read({ ...readAs(), token: 'wrong-token-0123456789' }),
    /INVALID_APP_TOKEN/,
  );
  assert.equal(gw._lastAuditError, 'AUDIT_DOWN');
});
