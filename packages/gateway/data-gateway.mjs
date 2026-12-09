import { createHash, randomUUID } from 'node:crypto';

function tokenHash(token) {
  return createHash('sha256').update(String(token ?? '')).digest('hex');
}

// Platform Data Gateway — the ONLY supported path for ordinary applications to
// reach NoSQL collections. It performs app authentication, install-instance
// identity checks, collection grants, field/operator allow-lists, server-side
// ownership enforcement and audit. Admin database credentials never reach apps.
//
// Default deny applies at every layer: unregistered app, wrong token, wrong
// instanceId, missing grant, platform-internal collection, or a query that does
// not carry the app scope.

export const GATEWAY_VERSION = '0.2.0-alpha';

const OPERATIONS = Object.freeze(['read', 'insert', 'update', 'delete']);
const COLLECTION_RE = /^np_[a-z][a-z0-9_]{1,62}$/;
const APP_ID_RE = /^[a-z][a-z0-9-]*(\.[a-z][a-z0-9-]*){2,}$/;
const FIELD_RE = /^[a-zA-Z_][a-zA-Z0-9_]{0,63}$/;
const INSTANCE_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9_.:-]{1,127}$/;

// DEV-000.3 / P0-012: 平台核心集合一律不得授权给普通应用，也不得经网关访问。
// 这里刻意定义本地边界，不依赖 Provider 导出的旧 INTERNAL_COLLECTIONS
// （它只包含 np_locks / np_audit_logs，遗漏了 np_jobs / np_instances）。
export const PLATFORM_INTERNAL_COLLECTIONS = Object.freeze([
  'np_jobs',
  'np_instances',
  'np_locks',
  'np_audit_logs',
  'np_apps', 'np_releases', 'np_configs', 'np_grants', 'np_users', 'np_roles', 'np_migrations', 'np_catalog_v1', 'np_catalog_audit_v1','np_routes',
]);

const FORBIDDEN_OPERATORS = Object.freeze([
  '$where', '$expr', '$function', '$accumulator', '$javascript', '$whereIn',
]);
const DEFAULT_OPERATORS = Object.freeze([
  '$eq', '$ne', '$gt', '$gte', '$lt', '$lte', '$in', '$nin',
  '$and', '$or', '$sort', '$limit', '$offset', '$skip',
]);
const OWNERSHIP_FIELDS = Object.freeze(['appId', 'instanceId', 'scope', '_id']);
const SENSITIVE_KEY_RE = /(token|secret|password|credential|apikey|authorization|privatekey)/i;

const MAX_LIMIT = 200;
const MAX_OFFSET = 10000;
const MAX_QUERY_KEYS = 50;
const MAX_QUERY_DEPTH = 6;
const MAX_DOCUMENT_KEYS = 100;

const nowIso = () => new Date().toISOString();

function normalizeExpiry(expiresAt) {
  if (expiresAt === undefined || expiresAt === null) return null;
  const ms = typeof expiresAt === 'number' ? expiresAt : Date.parse(expiresAt);
  if (!Number.isFinite(ms)) throw new Error('INVALID_EXPIRES_AT');
  return new Date(ms).toISOString();
}

function normalizeFields(fields) {
  if (fields === undefined || fields === null) return null; // null = 未限制字段
  if (!Array.isArray(fields) || !fields.length) throw new Error('INVALID_GRANT_FIELDS');
  const out = new Set();
  for (const field of fields) {
    if (typeof field !== 'string' || field.includes('.') || !FIELD_RE.test(field)) {
      throw new Error('INVALID_GRANT_FIELDS');
    }
    out.add(field);
  }
  return [...out];
}

function normalizeOperators(operators) {
  if (operators === undefined || operators === null) return [...DEFAULT_OPERATORS];
  if (!Array.isArray(operators) || !operators.length) throw new Error('INVALID_GRANT_OPERATORS');
  const out = new Set();
  for (const op of operators) {
    if (typeof op !== 'string' || !op.startsWith('$') || !FIELD_RE.test(op.slice(1))) {
      throw new Error('INVALID_OPERATOR');
    }
    if (FORBIDDEN_OPERATORS.includes(op)) throw new Error('OPERATOR_NOT_ALLOWED');
    out.add(op);
  }
  return [...out];
}

function normalizeGrant(grant = {}) {
  const collection = grant.collection;
  if (typeof collection !== 'string' || !COLLECTION_RE.test(collection)) throw new Error('INVALID_GRANT_COLLECTION');
  if (PLATFORM_INTERNAL_COLLECTIONS.includes(collection)) throw new Error('INTERNAL_COLLECTION_NOT_GRANTABLE');
  const operations = Array.isArray(grant.operations)
    ? grant.operations.filter((op) => OPERATIONS.includes(op))
    : [];
  if (!operations.length) throw new Error('INVALID_GRANT_OPERATIONS');
  const scopeField = grant.scopeField ?? 'appId';
  if (typeof scopeField !== 'string' || !/^[a-zA-Z][a-zA-Z0-9_]{0,63}$/.test(scopeField)) {
    throw new Error('INVALID_SCOPE_FIELD');
  }
  return {
    collection,
    operations: [...new Set(operations)],
    scopeField,
    fields: normalizeFields(grant.fields),
    operators: normalizeOperators(grant.operators),
  };
}

/** Manifest 只保留非敏感声明，杜绝把 token / secret 带进登记项或审计。 */
function sanitizeManifest(manifest) {
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) return null;
  const out = {};
  for (const [key, value] of Object.entries(manifest)) {
    if (SENSITIVE_KEY_RE.test(key)) continue;
    if (Array.isArray(value)) {
      out[key] = value.map((item) => (item && typeof item === 'object' ? sanitizeManifest(item) : item));
    } else if (value && typeof value === 'object') {
      out[key] = sanitizeManifest(value);
    } else {
      out[key] = value;
    }
  }
  return out;
}

/** 递归移除返回 DTO 中的敏感字段（token / secret / password 等）。 */
function publicValue(value, depth = 0) {
  if (depth > 6) return undefined;
  if (Array.isArray(value)) {
    return value.map((item) => publicValue(item, depth + 1)).filter((item) => item !== undefined);
  }
  if (value && typeof value === 'object') {
    const out = {};
    for (const [key, item] of Object.entries(value)) {
      if (SENSITIVE_KEY_RE.test(key)) continue;
      const clean = publicValue(item, depth + 1);
      if (clean !== undefined) out[key] = clean;
    }
    return out;
  }
  return value;
}

export class PlatformDataGateway {
  /**
   * @param {object} opts
   * @param {object} opts.provider
   * @param {Array<object>} opts.apps 由 registerApp 生成的登记项（不含明文 token）
   */
  constructor({ provider, apps = [] } = {}) {
    if (!provider || typeof provider !== 'object') throw new Error('PROVIDER_REQUIRED');
    this._provider = provider;
    this._apps = new Map();
    this._lastAuditError = null;
    for (const app of apps) this._registerEntry(app);
  }

  _registerEntry(app) {
    if (typeof app?.appId !== 'string' || !APP_ID_RE.test(app.appId)) throw new Error('INVALID_APP_ID');
    if (typeof app.instanceId !== 'string' || !INSTANCE_ID_RE.test(app.instanceId)) throw new Error('INVALID_INSTANCE_ID');
    if (typeof app.tokenHash !== 'string' || !/^[a-f0-9]{64}$/.test(app.tokenHash)) throw new Error('INVALID_TOKEN_HASH');
    const entry = {
      appId: app.appId,
      instanceId: app.instanceId,
      tokenHash: app.tokenHash,
      grants: (app.grants ?? []).map(normalizeGrant),
      manifest: sanitizeManifest(app.manifest),
      tokenExpiresAt: normalizeExpiry(app.tokenExpiresAt),
      revoked: Boolean(app.revoked),
      revokedAt: app.revokedAt ?? null,
      rotation: app.rotation && typeof app.rotation === 'object'
        ? {
            count: Number(app.rotation.count) || 0,
            at: app.rotation.at ?? null,
            previousTokenHash: app.rotation.previousTokenHash ?? null,
          }
        : { count: 0, at: null, previousTokenHash: null },
      createdAt: app.createdAt ?? nowIso(),
    };
    this._apps.set(entry.appId, entry);
    return entry;
  }

  /** Build a registry entry without keeping the plaintext token. */
  static registerApp({ appId, token, instanceId, grants = [], expiresAt, manifest } = {}) {
    if (typeof appId !== 'string' || !APP_ID_RE.test(appId)) throw new Error('INVALID_APP_ID');
    if (typeof token !== 'string' || token.length < 16) throw new Error('INVALID_APP_TOKEN');
    if (typeof instanceId !== 'string' || !INSTANCE_ID_RE.test(instanceId)) throw new Error('INVALID_INSTANCE_ID');
    return {
      appId,
      instanceId,
      tokenHash: tokenHash(token),
      grants: grants.map(normalizeGrant),
      manifest: sanitizeManifest(manifest),
      tokenExpiresAt: normalizeExpiry(expiresAt),
      revoked: false,
      revokedAt: null,
      rotation: { count: 0, at: null, previousTokenHash: null },
      createdAt: nowIso(),
    };
  }

  /** 服务端强制应用身份 + 安装实例身份；此方法是所有请求的唯一入口。 */
  _authenticate(appId, token, instanceId) {
    const app = this._apps.get(appId);
    if (!app) throw new Error('APP_NOT_REGISTERED');
    if (typeof token !== 'string' || tokenHash(token) !== app.tokenHash) throw new Error('INVALID_APP_TOKEN');
    if (app.revoked) throw new Error('TOKEN_REVOKED');
    if (app.tokenExpiresAt && Date.parse(app.tokenExpiresAt) <= Date.now()) throw new Error('TOKEN_EXPIRED');
    if (instanceId === undefined || instanceId === null || instanceId !== app.instanceId) {
      throw new Error('INSTANCE_IDENTITY_MISMATCH');
    }
    return app;
  }

  /** 公开的验签结果一律脱敏，不回显 tokenHash。 */
  verifyApp(appId, token, instanceId) {
    return this._publicApp(this._authenticate(appId, token, instanceId));
  }

  _publicApp(app) {
    return {
      appId: app.appId,
      instanceId: app.instanceId,
      grants: app.grants.map((grant) => ({
        collection: grant.collection,
        operations: [...grant.operations],
        scopeField: grant.scopeField,
        fields: grant.fields ? [...grant.fields] : null,
        operators: [...grant.operators],
      })),
      manifest: app.manifest,
      tokenExpiresAt: app.tokenExpiresAt,
      revoked: app.revoked,
      revokedAt: app.revokedAt,
      rotation: { count: app.rotation?.count ?? 0, at: app.rotation?.at ?? null },
      createdAt: app.createdAt,
    };
  }

  authorize(app, collection, operation) {
    if (!OPERATIONS.includes(operation)) throw new Error('INVALID_OPERATION');
    if (typeof collection !== 'string' || !COLLECTION_RE.test(collection)) throw new Error('COLLECTION_NOT_ALLOWED');
    if (PLATFORM_INTERNAL_COLLECTIONS.includes(collection)) throw new Error('INTERNAL_COLLECTION_FORBIDDEN');
    const grant = app.grants.find((item) => item.collection === collection && item.operations.includes(operation));
    if (!grant) throw new Error('COLLECTION_ACCESS_DENIED');
    return grant;
  }

  _validateQuery(query, grant, depth = 0) {
    if (depth > MAX_QUERY_DEPTH) throw new Error('RESOURCE_LIMIT_EXCEEDED');
    if (!query || typeof query !== 'object' || Array.isArray(query)) throw new Error('INVALID_QUERY');
    const keys = Object.keys(query);
    if (keys.length > MAX_QUERY_KEYS) throw new Error('RESOURCE_LIMIT_EXCEEDED');
    const allowed = new Set(grant.operators ?? DEFAULT_OPERATORS);
    for (const key of keys) {
      if (key.startsWith('$')) {
        // $where / $expr 等一律拒绝；其他未在 grant.operators 声明的运算符同样拒绝。
        if (FORBIDDEN_OPERATORS.includes(key) || !allowed.has(key)) throw new Error('OPERATOR_NOT_ALLOWED');
        const value = query[key];
        if (Array.isArray(value)) {
          for (const item of value) {
            if (item && typeof item === 'object') this._validateQuery(item, grant, depth + 1);
          }
        } else if (value && typeof value === 'object') {
          this._validateQuery(value, grant, depth + 1);
        }
        continue;
      }
      // 点路径与 $ 前缀字段名会被拒绝，防止绕过字段白名单。
      if (key.includes('.') || (grant.fields && !grant.fields.includes(key))) throw new Error('FIELD_NOT_ALLOWED');
    }
    return query;
  }

  _validateDocument(document, grant) {
    if (!document || typeof document !== 'object' || Array.isArray(document)) throw new Error('INVALID_DOCUMENT');
    const keys = Object.keys(document);
    if (keys.length > MAX_DOCUMENT_KEYS) throw new Error('RESOURCE_LIMIT_EXCEEDED');
    for (const key of keys) {
      if (key.includes('.') || key.startsWith('$')) throw new Error('FIELD_NOT_ALLOWED');
      if (grant.fields && !grant.fields.includes(key)) throw new Error('FIELD_NOT_ALLOWED');
    }
    return { ...document };
  }

  _validatePatch(patch, grant) {
    if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw new Error('INVALID_PATCH');
    const keys = Object.keys(patch);
    if (keys.length > MAX_DOCUMENT_KEYS) throw new Error('RESOURCE_LIMIT_EXCEEDED');
    for (const key of keys) {
      // 归属字段（含嵌套路径）不可修改：appId / instanceId / scope / _id / appId.x。
      if (OWNERSHIP_FIELDS.includes(key) || key === grant.scopeField || key.includes('.')) {
        throw new Error('OWNERSHIP_FIELD_IMMUTABLE');
      }
      if (key.startsWith('$')) throw new Error('FIELD_NOT_ALLOWED');
      if (grant.fields && !grant.fields.includes(key)) throw new Error('FIELD_NOT_ALLOWED');
    }
    return { ...patch };
  }

  _scopedQuery(app, grant, query = {}) {
    this._validateQuery(query, grant);
    if (query[grant.scopeField] !== app.appId) throw new Error('TENANT_SCOPE_REQUIRED');
    if (query.instanceId !== undefined && query.instanceId !== app.instanceId) {
      throw new Error('INSTANCE_IDENTITY_MISMATCH');
    }
    return { ...query, [grant.scopeField]: app.appId, instanceId: app.instanceId };
  }

  _validatePaging(limit, offset) {
    const parsedLimit = Number(limit);
    const parsedOffset = Number(offset);
    if (!Number.isInteger(parsedLimit) || parsedLimit < 1 || parsedLimit > MAX_LIMIT) {
      throw new Error('LIMIT_EXCEEDED');
    }
    if (!Number.isInteger(parsedOffset) || parsedOffset < 0 || parsedOffset > MAX_OFFSET) {
      throw new Error('OFFSET_EXCEEDED');
    }
    return { limit: parsedLimit, offset: parsedOffset };
  }

  _ownerFilter(app, grant) {
    return { [grant.scopeField]: app.appId, instanceId: app.instanceId };
  }

  _isNoMatch(result) {
    if (!result || typeof result !== 'object') return false;
    return result.updated === 0 || result.deleted === 0 || result.matchedCount === 0;
  }

  async _updateOwned(app, grant, collection, id, patch) {
    const owner = this._ownerFilter(app, grant);
    if (typeof this._provider.updateOwned === 'function') {
      return this._provider.updateOwned(collection, id, patch, owner);
    }
    if (typeof this._provider.updateWhere === 'function') {
      return this._provider.updateWhere(collection, { _id: id, ...owner }, patch);
    }
    // TODO(DEV-000.3): 待 Provider 升级为原子条件更新后应只走 updateOwned/updateWhere。
    // 以下回退先读后写存在 TOCTOU 窗口，仅为兼容尚未实现原子接口的旧 Provider。
    const existing = await this._provider.findById(collection, id);
    if (!existing || existing[grant.scopeField] !== app.appId || existing.instanceId !== app.instanceId) {
      throw new Error('TENANT_SCOPE_REQUIRED');
    }
    return this._provider.update(collection, id, patch);
  }

  async _deleteOwned(app, grant, collection, id) {
    const owner = this._ownerFilter(app, grant);
    if (typeof this._provider.deleteOwned === 'function') {
      return this._provider.deleteOwned(collection, id, owner);
    }
    if (typeof this._provider.deleteWhere === 'function') {
      return this._provider.deleteWhere(collection, { _id: id, ...owner });
    }
    // TODO(DEV-000.3): 待 Provider 升级为原子条件删除（见 _updateOwned 注释）。
    const existing = await this._provider.findById(collection, id);
    if (!existing || existing[grant.scopeField] !== app.appId || existing.instanceId !== app.instanceId) {
      throw new Error('TENANT_SCOPE_REQUIRED');
    }
    return this._provider.delete(collection, id);
  }

  _safeReason(error, token) {
    let reason = String(error?.message ?? 'UNKNOWN_ERROR');
    // 拒绝原因里绝不出现明文 token。
    if (typeof token === 'string' && token.length > 0) reason = reason.split(token).join('[REDACTED]');
    return reason.slice(0, 200);
  }

  /** 审计写入失败绝不吞掉原始业务错误，只把失败原因挂到原错误上。 */
  async _safeAudit(event, originalError) {
    try {
      await this._provider.appendAudit(event);
    } catch (auditError) {
      this._lastAuditError = auditError?.message ?? 'AUDIT_WRITE_FAILED';
      if (originalError && typeof originalError === 'object') {
        try {
          originalError.auditFailure = this._lastAuditError;
        } catch {
          // 原错误对象可能不可扩展；保留业务错误继续抛出即可。
        }
      }
    }
  }

  async _withAudit(context, call) {
    const base = {
      eventId: randomUUID(),
      actor: context.appId ?? 'data-gateway',
      appId: context.appId ?? null,
      instanceId: context.instanceId ?? null,
      operation: context.operation ?? null,
      collection: context.collection ?? null,
      targetResource: context.targetResource ?? null,
      createdAt: nowIso(),
    };
    try {
      const result = await call();
      await this._safeAudit({
        ...base,
        type: `gateway.${context.operation}.allow`,
        decision: 'ALLOW',
        reason: null,
      });
      return result;
    } catch (error) {
      const reason = this._safeReason(error, context.token);
      await this._safeAudit({
        ...base,
        type: `gateway.${context.operation}.deny`,
        decision: 'DENY',
        reason,
      }, error);
      throw error;
    }
  }

  async read({ appId, token, instanceId, collection, query = {}, projection, limit = 100, offset = 0 }) {
    return this._withAudit(
      { appId, instanceId, token, operation: 'read', collection, targetResource: collection },
      async () => {
        const app = this._authenticate(appId, token, instanceId);
        const grant = this.authorize(app, collection, 'read');
        const scoped = this._scopedQuery(app, grant, query);
        const paging = this._validatePaging(query?.$limit ?? limit, query?.$offset ?? offset);
        const data = await this._provider.findMany(collection, scoped, paging.limit, paging.offset);
        return {
          appId,
          instanceId: app.instanceId,
          collection,
          data: (data ?? []).map((doc) => publicValue(doc)),
          projection: projection ? publicValue(projection) : null,
          pagination: { limit: paging.limit, offset: paging.offset },
        };
      },
    );
  }

  async insert({ appId, token, instanceId, collection, document }) {
    return this._withAudit(
      { appId, instanceId, token, operation: 'insert', collection, targetResource: document?._id ?? collection },
      async () => {
        const app = this._authenticate(appId, token, instanceId);
        const grant = this.authorize(app, collection, 'insert');
        const clean = this._validateDocument(document, grant);
        const doc = { ...clean, [grant.scopeField]: app.appId, instanceId: app.instanceId };
        const result = await this._provider.insert(collection, doc);
        return {
          appId,
          instanceId: app.instanceId,
          collection,
          document: publicValue(doc),
          result: publicValue(result),
        };
      },
    );
  }

  async update({ appId, token, instanceId, collection, id, patch }) {
    return this._withAudit(
      { appId, instanceId, token, operation: 'update', collection, targetResource: id ?? collection },
      async () => {
        const app = this._authenticate(appId, token, instanceId);
        const grant = this.authorize(app, collection, 'update');
        const safePatch = this._validatePatch(patch, grant);
        const result = await this._updateOwned(app, grant, collection, id, safePatch);
        if (this._isNoMatch(result)) throw new Error('TENANT_SCOPE_REQUIRED');
        return { appId, instanceId: app.instanceId, collection, id, result: publicValue(result) };
      },
    );
  }

  async delete({ appId, token, instanceId, collection, id }) {
    return this._withAudit(
      { appId, instanceId, token, operation: 'delete', collection, targetResource: id ?? collection },
      async () => {
        const app = this._authenticate(appId, token, instanceId);
        const grant = this.authorize(app, collection, 'delete');
        const result = await this._deleteOwned(app, grant, collection, id);
        if (this._isNoMatch(result)) throw new Error('TENANT_SCOPE_REQUIRED');
        return { appId, instanceId: app.instanceId, collection, id, result: publicValue(result) };
      },
    );
  }

  /** 旧 token 立即失效，新 token hash 替换，并写审计。 */
  async rotateToken(appId, oldToken, newToken, { instanceId, expiresAt } = {}) {
    return this._withAudit(
      { appId, instanceId, token: oldToken, operation: 'rotateToken', targetResource: appId },
      async () => {
        const app = this._authenticate(appId, oldToken, instanceId);
        if (typeof newToken !== 'string' || newToken.length < 16 || newToken === oldToken) {
          throw new Error('INVALID_APP_TOKEN');
        }
        const previousTokenHash = app.tokenHash;
        app.tokenHash = tokenHash(newToken);
        app.tokenExpiresAt = normalizeExpiry(expiresAt);
        app.rotation = {
          count: (app.rotation?.count ?? 0) + 1,
          at: nowIso(),
          previousTokenHash,
        };
        return this._publicApp(app);
      },
    );
  }

  async revokeToken(appId, token, reason, { instanceId } = {}) {
    return this._withAudit(
      { appId, instanceId, token, operation: 'revokeToken', targetResource: appId },
      async () => {
        const app = this._authenticate(appId, token, instanceId);
        app.revoked = true;
        app.revokedAt = nowIso();
        return { ...this._publicApp(app), reason: String(reason ?? '').slice(0, 200) };
      },
    );
  }
}

export { OPERATIONS, normalizeGrant, DEFAULT_OPERATORS, FORBIDDEN_OPERATORS };
