import { createHash } from 'node:crypto';

// CloudBase Deployment Provider — tcbr v2022-02-17 contract adapter.
//
// IMPORTANT SCOPE (DEV-000.3):
// - This is a REAL API adapter, NOT a mock. It targets tcbr.tencentcloudapi.com.
// - Read methods map to verified official actions and parse their verified response
//   shapes: DescribeCloudRunServerDetail -> BaseInfo / ServerConfig /
//   OnlineVersionInfos; DescribeServerManageTask -> IsExist / Task;
//   DescribeCloudRunProcessLog -> Logs (Array of String).
// - Write methods are gated by a RESTRICTED authorization grant. Without it they
//   throw AUTHORIZATION_REQUIRED and NEVER call the cloud API. Do not remove the
//   gate to "make tests pass". Legacy token+reason is kept only for backward
//   compatibility and internally becomes an explicit wildcard grant.
// - Credentials are injected at construction time from the execution layer; they
//   are never read from source, logged, or returned in DTOs.

export const PROVIDER_VERSION = '0.2.0-alpha';

const API_HOST = 'tcbr.tencentcloudapi.com';
const API_VERSION = '2022-02-17';
const WRITE_ACTIONS = new Set([
  'CreateCloudRunServer',
  'UpdateCloudRunServer',
  'DeleteCloudRunServer',
  'SubmitServerRollback',
]);

const DEFAULT_ALLOWED_REGISTRIES = Object.freeze(['ccr.ccs.tencentyun.com']);
const SERVER_RE = /^[a-zA-Z][a-zA-Z0-9_-]{2,44}$/;
const IMAGE_RE = /^[a-zA-Z0-9./:@_-]{1,512}$/;
const RUN_RE = /^[a-zA-Z0-9_-]{1,128}$/;
const SHA256_RE = /@sha256:([0-9a-f]{64})$/;
const DIGEST_RE = /^[0-9a-f]{64}$/;
const RETRYABLE_API_CODES = new Set(['InternalError', 'RequestLimitExceeded']);
const DEFAULT_TIMEOUT_MS = 8000;
const DEFAULT_MAX_RETRIES = 2;
const DEFAULT_RETRY_DELAY_MS = 5;
const DEFAULT_SLEEP = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const now = () => new Date().toISOString();

function safeString(v, pattern, label) {
  if (typeof v !== 'string' || !pattern.test(v)) throw new Error(`INVALID_${label}`);
  return v;
}

function withCode(err, code) {
  err.code = code;
  return err;
}

function safeCode(v) {
  return typeof v === 'string' && /^[A-Za-z][A-Za-z0-9_.:-]{0,63}$/.test(v) ? v : 'API_ERROR';
}

function scopeError(dimension) {
  const e = new Error('GRANT_SCOPE_MISMATCH');
  e.code = 'GRANT_SCOPE_MISMATCH';
  e.dimension = dimension;
  return e;
}

function grantAllows(allowed, value) {
  if (allowed === '*') return true;
  const list = Array.isArray(allowed) ? allowed : [allowed];
  if (list.includes('*')) return true;
  return list.some((x) => x === value || String(x) === String(value));
}

function imageHost(imageUrl) {
  const m = /^([^/]+)\//.exec(imageUrl);
  return m ? m[1].toLowerCase() : null;
}

function imageDigest(imageUrl) {
  const m = SHA256_RE.exec(imageUrl);
  return m ? m[1] : null;
}

function assertImageAllowed(imageUrl, allowedRegistries) {
  // digest check comes first so mutable tags keep their dedicated error code
  const digest = imageDigest(imageUrl);
  if (!digest) throw new Error('IMMUTABLE_IMAGE_REQUIRED');
  const host = imageHost(imageUrl);
  if (!host || !allowedRegistries.some((r) => String(r).toLowerCase() === host)) {
    throw new Error('REGISTRY_NOT_ALLOWED');
  }
  return digest;
}

function assertReleaseDigest(releaseDigest, digest) {
  if (releaseDigest == null) return;
  if (!DIGEST_RE.test(String(releaseDigest)) || String(releaseDigest) !== digest) {
    throw new Error('RELEASE_DIGEST_MISMATCH');
  }
}

function resourceId(envId, serverName) {
  return `env/${envId}/server/${serverName}`;
}

function redactLine(line) {
  if (typeof line !== 'string') return '';
  return line
    .replace(/Bearer\s+[A-Za-z0-9._~+/-]+=*/gi, 'Bearer [REDACTED]')
    .replace(
      /(secret[_-]?key|secretkey|token|password|passwd|api[_-]?key|authorization)\s*[:=]\s*["']?[^"'\s,;]+/gi,
      '$1=[REDACTED]',
    )
    .slice(0, 2000);
}

function isRetryableError(err) {
  if (!err) return false;
  if (err.retryable === true || err.code === 'TIMEOUT' || err.name === 'TimeoutError' || err.name === 'AbortError') {
    return true;
  }
  const msg = typeof err.message === 'string' ? err.message : '';
  return /HTTP_5\d\d/.test(msg) || /ECONNRESET|ECONNREFUSED|ETIMEDOUT|ENOTFOUND|EPIPE|EAI_AGAIN|fetch failed|network/i.test(msg);
}

function sanitizeError(err, action) {
  const raw = err?.code ?? (typeof err?.message === 'string' ? err.message.split(/[\s:/]/)[0] : '');
  const code = safeCode(raw);
  const out = new Error(code);
  out.code = code;
  out.action = action;
  out.requestId = typeof err?.requestId === 'string' ? err.requestId : null;
  out.retryable = isRetryableError(err);
  return out;
}

/**
 * @param {object} opts
 * @param {string} opts.envId           目标环境 ID
 * @param {string} opts.region          地域，如 ap-shanghai
 * @param {object} opts.credentials     { secretId, secretKey, token? } —— 由受控执行层注入
 * @param {string} [opts.writeAuthToken] 写授权令牌；未提供则所有写方法拒绝
 * @param {string[]} [opts.allowedRegistries] 镜像仓库 host 白名单
 * @param {number} [opts.timeoutMs]     单次 API 调用超时
 * @param {number} [opts.maxRetries]    网络/5xx 最多重试次数
 * @param {function} [opts.sleep]       重试延迟（可注入，便于测试）
 * @param {function} opts.transport     (action, params, { signal }) => Promise<Response对象>
 */
export class CloudBaseDeploymentProvider {
  constructor({
    envId,
    region,
    credentials,
    writeAuthToken,
    allowedRegistries = DEFAULT_ALLOWED_REGISTRIES,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    maxRetries = DEFAULT_MAX_RETRIES,
    retryDelayMs = DEFAULT_RETRY_DELAY_MS,
    sleep = DEFAULT_SLEEP,
    transport,
  }) {
    this.mode = 'CLOUD_TCBR';
    this.envId = safeString(envId, /^[a-zA-Z0-9][a-zA-Z0-9-]{2,127}$/, 'ENV_ID');
    this.region = safeString(region, /^[a-z]+-[a-z]+(-\d+)?$/, 'REGION');
    if (!credentials || typeof credentials.secretId !== 'string' || typeof credentials.secretKey !== 'string') {
      throw new Error('CREDENTIALS_REQUIRED');
    }
    if (!Array.isArray(allowedRegistries) || allowedRegistries.length === 0) {
      throw new Error('INVALID_ALLOWED_REGISTRIES');
    }
    // Never expose credentials or grants on the instance publicly in DTOs.
    Object.defineProperty(this, '_credentials', { value: { ...credentials }, enumerable: false });
    Object.defineProperty(this, '_writeAuthToken', { value: writeAuthToken ?? null, enumerable: false });
    Object.defineProperty(this, '_activeGrant', { value: null, writable: true, enumerable: false });
    this._allowedRegistries = [...allowedRegistries];
    this._timeoutMs = Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : DEFAULT_TIMEOUT_MS;
    this._maxRetries = Number.isInteger(maxRetries) && maxRetries >= 0 ? Math.min(maxRetries, 2) : DEFAULT_MAX_RETRIES;
    this._retryDelayMs = Number.isFinite(retryDelayMs) && retryDelayMs >= 0 ? retryDelayMs : DEFAULT_RETRY_DELAY_MS;
    this._sleep = typeof sleep === 'function' ? sleep : DEFAULT_SLEEP;
    this._transport = transport ?? defaultTransport(this._credentials, this.region);
  }

  _assertWriteAuth(action, params = {}) {
    const grant = this._activeGrant;
    if (!this._writeAuthToken || !grant) throw new Error('AUTHORIZATION_REQUIRED');
    if (Date.parse(grant.expiresAt) <= Date.now()) throw new Error('GRANT_EXPIRED');
    if (!grantAllows(grant.operation, action)) throw scopeError('operation');
    if (!grantAllows(grant.envId, params.EnvId)) throw scopeError('envId');
    if (params.ServerName != null && !grantAllows(grant.serverName, params.ServerName)) throw scopeError('serverName');
    if (params.TaskId != null && !grantAllows(grant.taskId, params.TaskId)) throw scopeError('taskId');
    if (params.ImageUrl != null && !grantAllows(grant.imageUrl, params.ImageUrl)) throw scopeError('imageUrl');
    for (const resource of params.Resources ?? []) {
      if (!grantAllows(grant.resources, resource)) throw scopeError('resources');
    }
  }

  _normalizeGrant(grant) {
    if (!this._writeAuthToken || grant.token !== this._writeAuthToken) {
      throw new Error('AUTHORIZATION_TOKEN_MISMATCH');
    }
    if (typeof grant.reason !== 'string' || grant.reason.length < 8) throw new Error('GRANT_REASON_REQUIRED');
    if (grant.envId !== this.envId) throw scopeError('envId');

    const serverNames = Array.isArray(grant.serverName) ? grant.serverName : [grant.serverName];
    if (!serverNames.length || serverNames.some((s) => typeof s !== 'string' || !SERVER_RE.test(s))) {
      throw new Error('INVALID_GRANT');
    }
    const operations = Array.isArray(grant.operation) ? grant.operation : [grant.operation];
    if (!operations.length || operations.some((op) => !WRITE_ACTIONS.has(op))) throw new Error('INVALID_GRANT');
    const taskId = grant.taskId == null ? null : Number(grant.taskId);
    if (taskId !== null && (!Number.isInteger(taskId) || taskId < 0)) throw new Error('INVALID_GRANT');
    const imageUrls = grant.imageUrl == null ? [] : (Array.isArray(grant.imageUrl) ? grant.imageUrl : [grant.imageUrl]);
    if (imageUrls.some((u) => typeof u !== 'string' || u.length === 0)) throw new Error('INVALID_GRANT');
    const resources = Array.isArray(grant.resources) ? grant.resources : [grant.resources];
    if (!resources.length || resources.some((r) => typeof r !== 'string' || r.length === 0 || r === '*')) {
      throw new Error('INVALID_GRANT');
    }
    const expiresMs = Date.parse(grant.expiresAt);
    if (!Number.isFinite(expiresMs)) throw new Error('INVALID_GRANT');
    if (expiresMs <= Date.now()) throw new Error('GRANT_EXPIRED');

    return {
      envId: grant.envId,
      serverName: [...serverNames],
      operation: [...operations],
      taskId,
      imageUrl: [...imageUrls],
      resources: [...resources],
      expiresAt: grant.expiresAt,
      reason: grant.reason,
      wildcard: false,
    };
  }

  /** 显式解锁写操作。仅限受限 grant；旧通配符授权已禁用。调用方必须已获授权。 */
  authorizeWrites(grantOrToken, grantReason) {
    if (grantOrToken && typeof grantOrToken === 'object' && !Array.isArray(grantOrToken)) {
      const grant = this._normalizeGrant(grantOrToken);
      this._activeGrant = grant;
      return {
        authorized: true,
        at: now(),
        expiresAt: grant.expiresAt,
        scope: {
          envId: grant.envId,
          serverName: grant.serverName,
          operations: grant.operation,
          resources: grant.resources,
        },
      }; // 不回显 token
    }
    throw new Error('LEGACY_WILDCARD_AUTHORIZATION_DISABLED');
  }

  async _invoke(action, params) {
    const signal = AbortSignal.timeout(this._timeoutMs);
    let timer;
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => reject(withCode(new Error('TIMEOUT'), 'TIMEOUT')), this._timeoutMs);
    });
    try {
      return await Promise.race([
        Promise.resolve().then(() => this._transport(action, params, { signal })),
        timeout,
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  async _call(action, params) {
    for (let attempt = 0; attempt <= this._maxRetries; attempt += 1) {
      try {
        const payload = await this._invoke(action, params);
        const data = payload?.Response ?? payload;
        if (!data || typeof data !== 'object' || Array.isArray(data)) {
          throw withCode(new Error('INVALID_RESPONSE'), 'INVALID_RESPONSE');
        }
        if (data.Error) {
          const code = safeCode(data.Error.Code);
          const err = withCode(new Error(code), code);
          err.requestId = typeof data.RequestId === 'string' ? data.RequestId : null;
          err.retryable = RETRYABLE_API_CODES.has(code);
          throw err;
        }
        return { data, requestId: typeof data.RequestId === 'string' ? data.RequestId : null };
      } catch (err) {
        if (!isRetryableError(err) || attempt >= this._maxRetries) throw sanitizeError(err, action);
        await this._sleep(this._retryDelayMs * (attempt + 1));
      }
    }
    throw withCode(new Error('API_ERROR'), 'API_ERROR');
  }

  // ---------------- READ (verified API contracts) ----------------

  async discover() {
    const { data, requestId } = await this._call('DescribeEnvBaseInfo', { EnvId: this.envId });
    const b = data.EnvBaseInfo ?? {};
    return {
      status: 'DISCOVERED',
      scope: 'READ_ONLY_ENV_METADATA',
      envId: safeString(b.EnvId ?? this.envId, /^[a-zA-Z0-9-]{1,128}$/, 'ENV_ID'),
      region: typeof b.Region === 'string' ? b.Region : this.region,
      environmentStatus: typeof b.Status === 'string' ? b.Status : 'UNKNOWN',
      packageType: typeof b.PackageType === 'string' ? b.PackageType : null,
      requestId,
    };
  }

  async listServices() {
    const { data, requestId } = await this._call('DescribeCloudRunServers', { EnvId: this.envId });
    const list = Array.isArray(data.ServerList) ? data.ServerList : [];
    return {
      status: 'OK',
      services: list.map((s) => ({
        name: typeof s.ServerName === 'string' ? s.ServerName : null,
        status: typeof s.Status === 'string' ? s.Status : 'UNKNOWN',
        serverType: s.ServerType ?? null,
        defaultDomain: typeof s.DefaultDomainName === 'string' ? s.DefaultDomainName : null,
      })),
      requestId,
    };
  }

  async getStatus(instanceId) {
    const serverName = safeString(instanceId, SERVER_RE, 'SERVER_NAME');
    const { data, requestId } = await this._call('DescribeCloudRunServerDetail', {
      EnvId: this.envId,
      ServerName: serverName,
    });
    const base = data.BaseInfo ?? {};
    const cfg = data.ServerConfig ?? {};
    const online = Array.isArray(data.OnlineVersionInfos) ? data.OnlineVersionInfos : [];
    const envParams = Array.isArray(cfg.EnvParams) ? cfg.EnvParams : [];
    // Real tcbr responses return FlowRatio as a decimal string (e.g. "100").
    // Accept numeric strings so online version flow is not silently dropped.
    const num = (v) => {
      if (Number.isFinite(v)) return v;
      if (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))) return Number(v);
      return null;
    };
    return {
      status: 'OK',
      instanceId: serverName,
      serverName: typeof base.ServerName === 'string' ? base.ServerName : serverName,
      serviceStatus: typeof base.Status === 'string' ? base.Status : 'UNKNOWN',
      defaultDomain: typeof base.DefaultDomainName === 'string' ? base.DefaultDomainName : null,
      config: {
        cpu: num(cfg.Cpu),
        mem: num(cfg.Mem),
        min: num(cfg.MinNum),
        max: num(cfg.MaxNum),
        port: num(cfg.Port),
        // EnvParams may contain secrets: report emptiness/count only, never values.
        envParams: { configured: envParams.length > 0, count: envParams.length },
      },
      onlineVersions: online.map((v) => ({
        name: typeof v?.VersionName === 'string' ? v.VersionName : null,
        imageUrl: typeof v?.ImageUrl === 'string' ? v.ImageUrl : null,
        flowRatio: num(v?.FlowRatio),
      })),
      requestId,
    };
  }

  async getOperationStatus(operationId, serverName) {
    const taskId = Number(operationId);
    if (!Number.isInteger(taskId) || taskId < 0) throw new Error('INVALID_OPERATION_ID');
    if (typeof serverName !== 'string' || !SERVER_RE.test(serverName)) throw new Error('SERVER_NAME_REQUIRED');
    const { data, requestId } = await this._call('DescribeServerManageTask', {
      EnvId: this.envId,
      ServerName: serverName,
      TaskId: taskId,
    });
    const t = data.Task ?? data.TaskInfo ?? {};
    const steps = Array.isArray(t.Steps)
      ? t.Steps.map((s) => ({
          name: typeof s?.Name === 'string' ? s.Name : (typeof s?.Step === 'string' ? s.Step : null),
          status: typeof s?.Status === 'string' ? s.Status : 'UNKNOWN',
        }))
      : [];
    return {
      status: 'OK',
      operationId,
      state: typeof t.Status === 'string' ? t.Status : 'UNKNOWN',
      serverName: typeof t.ServerName === 'string' ? t.ServerName : serverName,
      taskId: Number.isInteger(t.Id) ? t.Id : taskId,
      isExist: data.IsExist === true || data.IsExist === 'true',
      versionName: typeof t.VersionName === 'string' ? t.VersionName : null,
      steps,
      requestId,
    };
  }

  async getLogs(instanceId, options = {}) {
    const runId = options?.runId;
    if (typeof runId !== 'string' || runId.length === 0) throw new Error('RUN_ID_REQUIRED');
    safeString(runId, RUN_RE, 'RUN_ID');
    const { data, requestId } = await this._call('DescribeCloudRunProcessLog', {
      EnvId: this.envId,
      RunId: runId,
    });
    const logs = Array.isArray(data.Logs) ? data.Logs : [];
    return {
      status: 'OK',
      kind: 'process',
      instanceId: instanceId == null ? null : safeString(instanceId, SERVER_RE, 'SERVER_NAME'),
      runId,
      // Logs is Array of String; redact and truncate before returning.
      entries: logs.map(redactLine),
      requestId,
    };
  }

  /** Build/deploy logs are a distinct API and kind; never mixed with process logs. */
  async getBuildLogs(buildId) {
    const id = Number(buildId);
    if (!Number.isInteger(id) || id < 0) throw new Error('INVALID_BUILD_ID');
    const { data, requestId } = await this._call('DescribeCloudRunBuildLog', {
      EnvId: this.envId,
      BuildId: id,
    });
    const raw = Array.isArray(data.Logs) ? data.Logs : (Array.isArray(data.BuildLog) ? data.BuildLog : []);
    return {
      status: 'OK',
      kind: 'build',
      buildId: id,
      entries: raw.map((l) => redactLine(typeof l === 'string' ? l : (l?.Content ?? l?.Log ?? ''))),
      requestId,
    };
  }

  describeDeployLog(buildId) {
    return this.getBuildLogs(buildId);
  }

  getDeployLogs(buildId) {
    return this.getBuildLogs(buildId);
  }

  // ---------------- WRITE (restricted-grant gated, real API contracts) ----------------

  async createService(input) {
    const rawServerName = typeof input?.serverName === 'string' ? input.serverName : null;
    const rawImageUrl = typeof input?.imageUrl === 'string' ? input.imageUrl : null;
    this._assertWriteAuth('CreateCloudRunServer', {
      EnvId: this.envId,
      ServerName: rawServerName,
      ImageUrl: rawImageUrl,
      Resources: rawServerName ? [resourceId(this.envId, rawServerName)] : [],
    });
    const serverName = safeString(rawServerName, SERVER_RE, 'SERVER_NAME');
    const imageUrl = safeString(rawImageUrl, IMAGE_RE, 'IMAGE_URL');
    const digest = assertImageAllowed(imageUrl, this._allowedRegistries);
    assertReleaseDigest(input?.releaseDigest, digest);
    const { data, requestId } = await this._call('CreateCloudRunServer', {
      EnvId: this.envId,
      ServerName: serverName,
      DeployInfo: { DeployType: 'image', ImageUrl: imageUrl },
      Items: buildConfigItems(input),
    });
    return {
      status: 'ACCEPTED',
      operationId: String(data.TaskId ?? 0),
      serverName,
      requestId,
      // 创建请求被接受 != 部署完成；必须轮询 getOperationStatus + getStatus + 健康检查
    };
  }

  async deploy(input) {
    const rawServerName = typeof input?.serverName === 'string' ? input.serverName : null;
    const rawImageUrl = typeof input?.imageUrl === 'string' ? input.imageUrl : null;
    this._assertWriteAuth('UpdateCloudRunServer', {
      EnvId: this.envId,
      ServerName: rawServerName,
      ImageUrl: rawImageUrl,
      Resources: rawServerName ? [resourceId(this.envId, rawServerName)] : [],
    });
    const serverName = safeString(rawServerName, SERVER_RE, 'SERVER_NAME');
    const imageUrl = safeString(rawImageUrl, IMAGE_RE, 'IMAGE_URL');
    const digest = assertImageAllowed(imageUrl, this._allowedRegistries);
    assertReleaseDigest(input?.releaseDigest, digest);
    const { data, requestId } = await this._call('UpdateCloudRunServer', {
      EnvId: this.envId,
      ServerName: serverName,
      DeployInfo: { DeployType: 'image', ImageUrl: imageUrl, ReleaseType: 'FULL' },
      Items: buildConfigItems(input),
    });
    return { status: 'ACCEPTED', operationId: String(data.TaskId ?? 0), serverName, requestId };
  }

  async rollback(input) {
    const rawServerName = typeof input?.serverName === 'string' ? input.serverName : null;
    const taskId = Number(input?.taskId);
    this._assertWriteAuth('SubmitServerRollback', {
      EnvId: this.envId,
      ServerName: rawServerName,
      TaskId: input?.taskId == null ? null : taskId,
      Resources: rawServerName ? [resourceId(this.envId, rawServerName)] : [],
    });
    const serverName = safeString(rawServerName, SERVER_RE, 'SERVER_NAME');
    if (!Number.isInteger(taskId) || taskId < 0) throw new Error('TASK_ID_REQUIRED');
    // Never forward caller-supplied `extra`: all dimensions must be grant-checked.
    const { data, requestId } = await this._call('SubmitServerRollback', {
      EnvId: this.envId,
      ServerName: serverName,
      TaskId: taskId,
    });
    return { status: 'ACCEPTED', requestId };
  }

  async deleteService(input) {
    const rawServerName = typeof input?.serverName === 'string' ? input.serverName : null;
    this._assertWriteAuth('DeleteCloudRunServer', {
      EnvId: this.envId,
      ServerName: rawServerName,
      Resources: rawServerName ? [resourceId(this.envId, rawServerName)] : [],
    });
    const serverName = safeString(rawServerName, SERVER_RE, 'SERVER_NAME');
    if (input?.confirm !== 'yes') throw new Error('DESTRUCTIVE_CONFIRM_REQUIRED');
    const { data, requestId } = await this._call('DeleteCloudRunServer', {
      EnvId: this.envId,
      ServerName: serverName,
    });
    return { status: 'ACCEPTED', requestId };
  }
}

function buildConfigItems(input = {}) {
  const items = [];
  const int = (Key, v) => Number.isInteger(v) && items.push({ Key, IntValue: v });
  const float = (Key, v) => Number.isFinite(v) && items.push({ Key, FloatValue: v });
  const str = (Key, v) => typeof v === 'string' && items.push({ Key, Value: v });
  int('Port', input.port ?? 3000);
  str('Dockerfile', input.dockerfile ?? 'Dockerfile');
  float('CpuSpecs', input.cpu ?? 0.25);
  float('MemSpecs', input.mem ?? 0.5);
  int('MinNum', input.minInstances ?? 0);
  int('MaxNum', input.maxInstances ?? 1);
  if (Array.isArray(input.accessTypes)) items.push({ Key: 'AccessTypes', ArrayValue: input.accessTypes });
  return items;
}

// Minimal TC3-HMAC-SHA256 signer. No external dependency. Credentials stay local.
function defaultTransport(credentials, region) {
  return async function tc3Transport(action, params, opts = {}) {
    const { createHmac, createHash } = await import('node:crypto');
    const timestamp = Math.floor(Date.now() / 1000);
    const date = new Date(timestamp * 1000).toISOString().slice(0, 10);
    const payload = JSON.stringify(params);
    const hashedPayload = createHash('sha256').update(payload).digest('hex');
    const canonical = `POST\n/\n\ncontent-type:application/json; charset=utf-8\nhost:${API_HOST}\nx-tc-action:${action.toLowerCase()}\n\ncontent-type;host;x-tc-action\n${hashedPayload}`;
    const hashedCanonical = createHash('sha256').update(canonical).digest('hex');
    const service = 'tcbr';
    const stringToSign = `TC3-HMAC-SHA256\n${timestamp}\n${date}/${service}/tc3_request\n${hashedCanonical}`;
    const hmac = (key, msg) => createHmac('sha256', key).update(msg).digest();
    const secretDate = hmac(`TC3${credentials.secretKey}`, date);
    const secretService = hmac(secretDate, service);
    const secretSigning = hmac(secretService, 'tc3_request');
    const signature = createHmac('sha256', secretSigning).update(stringToSign).digest('hex');
    const authorization = `TC3-HMAC-SHA256 Credential=${credentials.secretId}/${date}/${service}/tc3_request, SignedHeaders=content-type;host;x-tc-action, Signature=${signature}`;
    const headers = {
      'content-type': 'application/json; charset=utf-8',
      host: API_HOST,
      'x-tc-action': action,
      'x-tc-version': API_VERSION,
      'x-tc-region': region,
      'x-tc-timestamp': String(timestamp),
      Authorization: authorization,
    };
    // Temporary credentials require the security token header.
    if (typeof credentials.token === 'string' && credentials.token.length > 0) {
      headers['x-tc-token'] = credentials.token;
    }
    const res = await fetch(`https://${API_HOST}/`, {
      method: 'POST',
      headers,
      body: payload,
      signal: opts.signal ?? AbortSignal.timeout(DEFAULT_TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`HTTP_${res.status}`);
    return res.json();
  };
}

export { API_HOST, API_VERSION, WRITE_ACTIONS, DEFAULT_ALLOWED_REGISTRIES, buildConfigItems };
