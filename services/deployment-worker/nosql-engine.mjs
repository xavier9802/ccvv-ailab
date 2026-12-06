import { randomUUID, createHash } from 'node:crypto';
import { COLLECTIONS } from '../../packages/providers/cloudbase-nosql.mjs';
import { operations, desiredFor, terminal } from '../../packages/contracts/state.mjs';

// DEV-000.3 deployment engine.
//
// Job state, idempotency keys, leases and audit live in CloudBase NoSQL.
// Actual cloud resource effects (inspect/ensure/submit/status/health) are
// performed OUTSIDE any database transaction and are ALWAYS awaited. The
// transaction only records state changes/checkpoints.
//
// Leases are INSTANCE-scoped (resourceId = `instance:<instanceId>`) so that two
// workers can never drive the same instance concurrently. Every write that
// depends on a cloud effect carries the current lease/fencing token.

export const ENGINE_VERSION = '0.2.0-alpha';

const INSTANCE_RE = /^[a-z0-9-]{1,64}$/;
const KEY_RE = /^[a-zA-Z0-9-]{1,128}$/;
const RESERVED = new Set(['constructor', 'prototype', '__proto__']);

export const PHASES = Object.freeze({
  SUBMITTED: 'SUBMITTED',
  WAITING_CLOUD: 'WAITING_CLOUD',
  VERIFY_VERSION: 'VERIFY_VERSION',
  HEALTH_CHECK: 'HEALTH_CHECK',
  DONE: 'DONE',
});

const ACCEPTED = new Set(['ACCEPTED', 'ACCEPT']);
const FINISHED = new Set(['FINISHED', 'SUCCESS', 'SUCCEEDED', 'NORMAL', 'DONE', 'READY']);
const FAILED = new Set(['FAILED', 'FAILURE', 'CANCELLED', 'CANCELED', 'ERROR']);
const UNKNOWN = new Set(['', 'UNKNOWN', 'UNDEFINED', 'NULL', 'NONE']);

function sanitizeError(error) {
  const raw = error && typeof error.message === 'string' ? error.message : 'UNKNOWN_ERROR';
  // Never persist tokens, secrets or full payloads in job.error.
  return String(raw)
    .replace(/(token|secret|password|authorization|api[_-]?key|credential)\s*[:=]\s*[^\s,;}]+/gi, '$1=[REDACTED]')
    .replace(/\b[a-f0-9]{32,}\b/gi, '[REDACTED]')
    .slice(0, 200);
}

function stableStringify(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value ?? null);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  return `{${Object.keys(value).sort().map((k) => `${JSON.stringify(k)}:${stableStringify(value[k])}`).join(',')}}`;
}

function normalizePayload(payload) {
  const source = payload && typeof payload === 'object' && !Array.isArray(payload) ? payload : {};
  const out = {};
  for (const [key, value] of Object.entries(source)) {
    if (!RESERVED.has(key) && key !== '__proto__') out[key] = value;
  }
  const imageUrl = source.imageUrl ?? source.image ?? null;
  if (imageUrl != null) {
    out.imageUrl = imageUrl;
    out.image = imageUrl;
  }
  if (source.resources != null) out.resources = source.resources;
  if (out.digest == null && source.resources != null) {
    out.digest = createHash('sha256').update(stableStringify(source.resources)).digest('hex');
  }
  const version = source.version ?? source.expectedVersion ?? null;
  if (version != null) {
    out.version = version;
    out.expectedVersion = source.expectedVersion ?? version;
  }
  return out;
}

function buildRequestHash({ instanceId, operation, desiredStatus, payload }) {
  return createHash('sha256').update(stableStringify({
    instanceId,
    operation,
    desiredStatus,
    payload,
  })).digest('hex');
}

function isAccepted(result) {
  if (!result || typeof result !== 'object') return false;
  const status = String(result.status ?? result.state ?? '').toUpperCase();
  return ACCEPTED.has(status) && Boolean(result.operationId || result.taskId || result.TaskId);
}

function cloudFields(result) {
  if (!result || typeof result !== 'object') return {};
  return {
    envId: result.EnvId ?? result.envId ?? null,
    serverName: result.ServerName ?? result.serverName ?? null,
    taskId: result.TaskId ?? result.taskId ?? result.taskID ?? null,
    requestId: result.RequestId ?? result.requestId ?? null,
    cloudVersion: result.version ?? result.Version ?? null,
  };
}

function effectMeta(effect, operation) {
  if (!effect || typeof effect !== 'object') return null;
  const rawStatus = effect.status ?? effect.state;
  const status = rawStatus == null ? '' : String(rawStatus).toUpperCase();
  // Plain effect objects have no status field; they are valid once they carry
  // exists/access. Explicit UNKNOWN statuses are never treated as success.
  if (status && UNKNOWN.has(status)) return null;
  if (isAccepted(effect)) {
    return {
      phase: PHASES.WAITING_CLOUD,
      effect: safeEffect(effect),
      operationId: effect.operationId ?? null,
      ...cloudFields(effect),
    };
  }
  const hasState = 'access' in effect || 'exists' in effect || FINISHED.has(status);
  if (!hasState || FAILED.has(status)) return null;
  return {
    phase: PHASES.VERIFY_VERSION,
    effect: safeEffect({
      ...effect,
      exists: effect.exists ?? true,
      access: typeof effect.access === 'boolean' ? effect.access : operation !== 'disable',
    }),
    ...cloudFields(effect),
  };
}

function safeEffect(effect) {
  const out = {
    exists: effect.exists ?? null,
    access: typeof effect.access === 'boolean' ? effect.access : null,
    dataset: effect.dataset ?? null,
    ref: effect.ref ?? effect.serviceRef ?? null,
    version: effect.version ?? null,
  };
  return out;
}

function isSatisfied(current, operation) {
  if (operation === 'uninstall') return !current || current.exists === false;
  const desiredAccess = operation !== 'disable';
  return Boolean(current && current.exists && current.access === desiredAccess);
}

function healthOk(health) {
  if (!health || typeof health !== 'object') return false;
  const ok = health.ok === true || health.healthy === true;
  const status = Number(health.status ?? health.statusCode ?? health.code);
  return ok && status === 200;
}

function buildInstanceDoc(job) {
  const instanceId = job.instanceId;
  const effect = job.effect ?? {};
  const base = {
    _id: instanceId,
    instanceId,
    dataset: effect.dataset ?? null,
    serviceRef: effect.ref ?? null,
    desired: desiredFor[job.operation],
  };
  if (job.operation === 'uninstall') {
    return { ...base, observed: 'ABSENT', exists: false, access: false };
  }
  const access = effect.access === true;
  return { ...base, observed: access ? 'READY' : 'DISABLED', exists: true, access };
}

async function withDeadline(promise, deadlineMs, now) {
  if (deadlineMs == null || !Number.isFinite(Number(deadlineMs))) return await promise;
  const deadline = Number(deadlineMs);
  const current = Number(now);
  // Same-clock absolute deadline, relative budget, or an already-expired
  // epoch deadline are all supported without trusting the caller's clock.
  let budget = deadline > current
    ? deadline - current
    : deadline > 1e9 && current > 1e9 ? 0 : deadline;
  if (!(budget > 0)) throw new Error('EFFECT_TIMEOUT');
  let timer;
  try {
    return await Promise.race([
      Promise.resolve(promise),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('EFFECT_TIMEOUT')), budget);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export class NoSQLDeploymentEngine {
  /**
   * @param {object} opts
   * @param {object} opts.provider          CloudBase NoSQL data-plane provider
   * @param {object} opts.effectProvider    async adapter: inspect/ensure/submit/status/health
   * @param {string} opts.leaseOwner
   * @param {number} [opts.leaseTtlMs]
   */
  constructor({ provider, effectProvider, leaseOwner, leaseTtlMs = 60000 } = {}) {
    if (!provider || provider.mode !== 'CLOUD_NOSQL') throw new Error('NOSQL_PROVIDER_REQUIRED');
    if (!effectProvider || typeof effectProvider.inspect !== 'function' || typeof effectProvider.ensure !== 'function') {
      throw new Error('EFFECT_PROVIDER_REQUIRED');
    }
    if (typeof leaseOwner !== 'string' || leaseOwner.length < 3) throw new Error('LEASE_OWNER_REQUIRED');
    this.provider = provider;
    this.effectProvider = effectProvider;
    this.leaseOwner = leaseOwner;
    this.leaseTtlMs = leaseTtlMs;
    this.platformAppId = 'platform.control';
  }

  async submit({ instanceId, operation, key, payload = {} } = {}) {
    if (typeof instanceId !== 'string' || !INSTANCE_RE.test(instanceId) || RESERVED.has(instanceId)) throw new Error('INVALID_REQUEST');
    if (!operations.includes(operation)) throw new Error('INVALID_OPERATION');
    if (typeof key !== 'string' || !KEY_RE.test(key) || RESERVED.has(key)) throw new Error('INVALID_REQUEST');

    // Fast return only; createJob is authoritative for idempotency and the
    // instance active-pointer transaction.
    if (typeof this.provider.findJobByIdempotencyKey === 'function') {
      const existing = await this.provider.findJobByIdempotencyKey(key);
      if (existing) {
        if (existing.instanceId !== instanceId || existing.operation !== operation || stableStringify(existing.payload ?? {}) !== stableStringify(normalizePayload(payload))) throw new Error('IDEMPOTENCY_CONFLICT');
        return existing;
      }
    }

    const jobs = await this.provider.findMany(COLLECTIONS.jobs, { instanceId }, 1000);
    if (jobs.some((j) => j.status === 'NEEDS_ATTENTION')) throw new Error('RECONCILIATION_REQUIRED');
    if (jobs.some((j) => !terminal.has(j.status))) throw new Error('INSTANCE_BUSY');

    const instance = await this.provider.findById(COLLECTIONS.instances, instanceId);
    if (operation === 'install' && instance && instance.observed === 'READY') throw new Error('ALREADY_INSTALLED');
    if (operation !== 'install' && (!instance || instance.observed === 'ABSENT')) throw new Error('NOT_INSTALLED');

    const normalizedPayload = normalizePayload(payload);
    const desiredStatus = desiredFor[operation];
    const requestHash = buildRequestHash({ instanceId, operation, desiredStatus, payload: normalizedPayload });

    const result = await this.provider.createJob({
      jobId: randomUUID(),
      idempotencyKey: key,
      appId: this.platformAppId,
      instanceId,
      operation,
      desiredStatus,
      payload: normalizedPayload,
      requestHash,
      actor: this.leaseOwner,
    });
    return result.job;
  }

  async getJob(jobId) {
    return this.provider.getJob(jobId);
  }

  async tick(jobId, { crashAfterEffect = false, now = Date.now(), deadlineMs = null } = {}) {
    let job = await this.provider.getJob(jobId);
    if (!job) throw new Error('JOB_NOT_FOUND');
    if (terminal.has(job.status)) return job;

    const resourceId = `instance:${job.instanceId}`;
    // Reuse the execution token while this worker's lease is still live. A new
    // token on every tick would be rejected as LEASE_TOKEN_CONFLICT by the
    // provider's fencing rule; a new token is issued only after expiry or
    // ownership loss.
    const liveOwnLease = job.leaseOwner === this.leaseOwner
      && typeof job.leaseToken === 'string'
      && typeof job.leaseExpiresAt === 'number'
      && job.leaseExpiresAt > Number(now);
    const token = liveOwnLease ? job.leaseToken : randomUUID();
    const lease = await this.provider.acquireLease({
      resourceId,
      owner: this.leaseOwner,
      token,
      ttlMs: this.leaseTtlMs,
      now,
      expectedFencingToken: job.fencingToken ?? null,
    });
    if (!lease.acquired) return { ...job, lease };

    const leaseObj = {
      resourceId,
      owner: this.leaseOwner,
      token,
      fencingToken: lease.fencingToken ?? null,
      expiresAt: lease.expiresAt,
    };
    const leasePatch = {
      leaseOwner: this.leaseOwner,
      leaseToken: token,
      fencingToken: leaseObj.fencingToken,
      leaseExpiresAt: lease.expiresAt,
    };

    if (job.status === 'QUEUED') {
      job = await this.provider.transitionJob(jobId, ['QUEUED'], 'RUNNING', {
        ...leasePatch,
        phase: PHASES.SUBMITTED,
        attempt: (job.attempt ?? 0) + 1,
      }, this.leaseOwner, { lease: leaseObj, now });
    } else if (job.status === 'RUNNING') {
      job = await this._patch(job, leasePatch);
    } else {
      await this.provider.releaseLease({ ...leaseObj });
      throw new Error('JOB_STATUS_CONFLICT');
    }

    const phase = job.phase ?? PHASES.SUBMITTED;
    const context = this._context(job, leaseObj, now, deadlineMs);
    const options = { crashAfterEffect, now, deadlineMs };

    try {
      switch (phase) {
        case PHASES.SUBMITTED:
          job = await this._handleSubmitted(job, context, options);
          break;
        case PHASES.WAITING_CLOUD:
          job = await this._handleWaitingCloud(job, context, options);
          break;
        case PHASES.VERIFY_VERSION:
          job = await this._handleVerifyVersion(job, options);
          break;
        case PHASES.HEALTH_CHECK:
          job = await this._handleHealthCheck(job, context, options);
          break;
        case PHASES.DONE:
          job = await this._finish(job, leaseObj, now);
          break;
        default:
          throw new Error('UNKNOWN_JOB_PHASE');
      }
      return job;
    } catch (error) {
      // Simulated interruption: the effect succeeded and its checkpoint is
      // durable. Keep the job RUNNING with its lease for later reconciliation.
      if (error && error.__simulatedCrash) throw error;

      const latest = await this.provider.getJob(jobId);
      if (latest && !terminal.has(latest.status)) {
        try {
          await this.provider.transitionJob(jobId, [latest.status, 'RUNNING', 'QUEUED'], 'NEEDS_ATTENTION', {
            error: sanitizeError(error),
            leaseOwner: null,
            leaseToken: null,
            leaseExpiresAt: 0,
          }, this.leaseOwner, { lease: leaseObj, now });
        } catch {
          // Another worker may have changed the status; keep the original error.
        }
      }
      await this.provider.releaseLease({ ...leaseObj });
      const failed = await this.provider.getJob(jobId);
      return failed ?? { ...job, status: 'NEEDS_ATTENTION', error: sanitizeError(error) };
    }
  }

  async _handleSubmitted(job, context, { crashAfterEffect, now, deadlineMs }) {
    // submit() initiates the cloud operation. A legacy provider may not expose
    // it or may return nothing; in that case fall back to idempotent ensure().
    let submitted = null;
    if (typeof this.effectProvider.submit === 'function') {
      submitted = await this._effect('submit', [job.instanceId, job.operation, context], deadlineMs, now);
    }
    if (isAccepted(submitted)) {
      const next = await this._patch(job, {
        phase: PHASES.WAITING_CLOUD,
        operationId: submitted.operationId ?? null,
        taskId: submitted.taskId ?? submitted.TaskId ?? null,
        requestId: submitted.requestId ?? context.requestId ?? null,
        cloudStatus: submitted.status,
        ...cloudFields(submitted),
      });
      if (crashAfterEffect) throw this._crashError();
      return next;
    }

    // Real cloud effect — deliberately OUTSIDE the NoSQL transaction.
    const current = await this._effect('inspect', [job.instanceId], deadlineMs, now);
    let effect;
    if (isSatisfied(current, job.operation)) {
      effect = current && typeof current === 'object'
        ? current
        : job.operation === 'uninstall' ? { exists: false, access: false } : null;
    } else {
      effect = await this._effect('ensure', [job.instanceId, job.operation, context], deadlineMs, now);
    }

    const meta = effectMeta(effect, job.operation);
    if (!meta) throw new Error('UNKNOWN_EFFECT_STATUS');
    const next = await this._patch(job, {
      phase: meta.phase,
      effect: meta.effect,
      operationId: meta.operationId ?? job.operationId ?? null,
      taskId: meta.taskId ?? job.taskId ?? null,
      requestId: meta.requestId ?? job.requestId ?? null,
      envId: meta.envId ?? job.envId ?? null,
      serverName: meta.serverName ?? job.serverName ?? null,
      cloudVersion: meta.cloudVersion ?? meta.effect.version ?? null,
      cloudStatus: effect.status ?? null,
    });
    if (crashAfterEffect) throw this._crashError();
    return next;
  }

  async _handleWaitingCloud(job, context, { crashAfterEffect, now, deadlineMs }) {
    const result = await this._effect('status', [job.instanceId, job.operation, context], deadlineMs, now);
    if (crashAfterEffect) throw this._crashError();
    if (!result || typeof result !== 'object') throw new Error('UNKNOWN_CLOUD_STATUS');

    const status = String(result.status ?? result.state ?? '').toUpperCase();
    if (UNKNOWN.has(status)) throw new Error('UNKNOWN_CLOUD_STATUS');
    if (FAILED.has(status)) throw new Error('CLOUD_TASK_FAILED');

    if (FINISHED.has(status)) {
      const meta = effectMeta(result, job.operation);
      if (!meta) throw new Error('UNKNOWN_CLOUD_STATUS');
      return this._patch(job, {
        phase: PHASES.VERIFY_VERSION,
        effect: meta.effect,
        taskId: meta.taskId ?? job.taskId ?? null,
        requestId: meta.requestId ?? job.requestId ?? null,
        envId: meta.envId ?? job.envId ?? null,
        serverName: meta.serverName ?? job.serverName ?? null,
        cloudVersion: meta.cloudVersion ?? meta.effect.version ?? null,
        cloudStatus: status,
      });
    }
    return this._patch(job, { cloudStatus: status, lastCloudCheckAt: now });
  }

  async _handleVerifyVersion(job, { now }) {
    const expected = job.payload?.expectedVersion ?? job.payload?.version ?? null;
    const actual = job.cloudVersion ?? job.effect?.version ?? null;
    if (expected != null && String(expected) !== String(actual)) {
      throw new Error('VERSION_MISMATCH');
    }
    return this._patch(job, { phase: PHASES.HEALTH_CHECK, versionVerifiedAt: now });
  }

  async _handleHealthCheck(job, context, { crashAfterEffect, now, deadlineMs }) {
    const health = await this._effect('health', [job.instanceId, context], deadlineMs, now);
    if (crashAfterEffect) throw this._crashError();
    if (!healthOk(health)) throw new Error('HEALTH_CHECK_FAILED');
    return this._patch(job, { phase: PHASES.DONE, health: { ok: true, status: 200 } });
  }

  async _finish(job, lease, now) {
    const instanceDoc = buildInstanceDoc(job);
    const done = await this.provider.completeJob(job.jobId, instanceDoc, {
      actor: this.leaseOwner,
      result: {
        operation: job.operation,
        observed: instanceDoc.observed,
        phase: PHASES.DONE,
        version: job.cloudVersion ?? job.effect?.version ?? null,
        requestHash: job.requestHash ?? null,
      },
      lease,
      now,
    });
    await this.provider.releaseLease({ ...lease });
    return done;
  }

  async _effect(name, args, deadlineMs, now) {
    if (typeof this.effectProvider[name] !== 'function') {
      throw new Error(`EFFECT_${String(name).toUpperCase()}_UNAVAILABLE`);
    }
    // Promise.resolve().then() normalizes legacy synchronous providers and
    // guarantees every effect is awaited.
    const pending = Promise.resolve().then(() => this.effectProvider[name](...args));
    return withDeadline(pending, deadlineMs, now);
  }

  async _patch(job, patch) {
    const next = { ...job, ...patch };
    await this.provider.update(COLLECTIONS.jobs, job._id ?? job.jobId, patch);
    return next;
  }

  _context(job, lease, now, deadlineMs) {
    return {
      jobId: job.jobId,
      instanceId: job.instanceId,
      operation: job.operation,
      payload: job.payload ?? {},
      envId: job.payload?.envId ?? null,
      serverName: job.payload?.serverName ?? null,
      version: job.payload?.version ?? null,
      expectedVersion: job.payload?.expectedVersion ?? null,
      requestId: job.requestId ?? null,
      operationId: job.operationId ?? null,
      taskId: job.taskId ?? null,
      actor: this.leaseOwner,
      now,
      deadlineMs: deadlineMs ?? null,
      lease,
    };
  }

  _crashError() {
    const error = new Error('SIMULATED_PROCESS_INTERRUPTION');
    error.__simulatedCrash = true;
    return error;
  }

  async run(jobId, options = {}) {
    let job = await this.tick(jobId, options);
    let guard = 0;
    while (!terminal.has(job.status) && guard++ < 200) {
      job = await this.tick(jobId, options);
    }
    if (!terminal.has(job.status)) throw new Error('RUN_GUARD_EXCEEDED');
    return job;
  }

  async recover({ now = Date.now() } = {}) {
    const running = await this.provider.findMany(COLLECTIONS.jobs, { status: 'RUNNING' }, 1000);
    const expired = running.filter((job) => typeof job.leaseExpiresAt === 'number' && job.leaseExpiresAt <= Number(now));
    const resolutions = {};
    for (const job of expired) {
      // Inspect the REAL cloud state first. Existence is never treated as
      // success: the job always lands in NEEDS_ATTENTION for reconciliation.
      const observed = await this.effectProvider.inspect(job.instanceId);
      resolutions[job.jobId] = {
        status: 'NEEDS_ATTENTION',
        decision: 'NEEDS_ATTENTION',
        reason: 'LEASE_EXPIRED',
        observed: observed ? 'UNKNOWN' : 'ABSENT',
        cloud: { exists: Boolean(observed?.exists), version: observed?.version ?? null },
      };
    }
    return this.provider.recoverExpiredLeases({ now, actor: this.leaseOwner, resolutions });
  }
}
