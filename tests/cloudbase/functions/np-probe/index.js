'use strict';

const tcb = require('@cloudbase/node-sdk');

// In a normal event cloud function the SDK reads runtime auth from the
// environment. No secretId / secretKey / API key is present in this source.
// @cloudbase/node-sdk 4.x (built on js-sdk v3) expects plain objects for
// add/update/set inside transactions, not the older { data: {...} } wrapper.
const app = tcb.init({ env: tcb.SYMBOL_DEFAULT_ENV });
const db = app.database();

const nowIso = () => new Date().toISOString();
const safeMessage = (error) => {
  const message = error && typeof error.message === 'string' ? error.message : 'UNKNOWN_ERROR';
  return message.slice(0, 200);
};

exports.main = async (event = {}) => {
  const action = typeof event.action === 'string' ? event.action : 'ping';
  const params = event.params && typeof event.params === 'object' ? event.params : {};

  try {
    if (action === 'ping') {
      return { ok: true, action, at: nowIso() };
    }

    if (action === 'txnCommit') {
      const jobId = params.jobId;
      const eventId = params.eventId;
      if (typeof jobId !== 'string' || typeof eventId !== 'string') {
        return { ok: false, error: 'JOB_ID_AND_EVENT_ID_REQUIRED' };
      }
      const result = await db.runTransaction(async (transaction) => {
        await transaction.collection('np_jobs').add({
          jobId,
          idempotencyKey: `idem-${jobId}`,
          appId: 'probe.app',
          operation: 'install',
          status: 'QUEUED',
          desiredStatus: 'ENABLED',
          attempt: 1,
          createdAt: nowIso(),
          updatedAt: nowIso(),
        });
        await transaction.collection('np_audit_logs').add({
          eventId,
          jobId,
          type: 'job.created.in_transaction',
          actor: 'np-probe',
          createdAt: nowIso(),
        });
        return { committed: true, jobId, eventId };
      });
      return { ok: true, action, result: result.result || result };
    }

    if (action === 'txnRollback') {
      const jobId = params.jobId;
      const eventId = params.eventId;
      if (typeof jobId !== 'string' || typeof eventId !== 'string') {
        return { ok: false, error: 'JOB_ID_AND_EVENT_ID_REQUIRED' };
      }
      try {
        await db.runTransaction(async (transaction) => {
          await transaction.collection('np_jobs').add({
            jobId,
            idempotencyKey: `idem-${jobId}`,
            appId: 'probe.app',
            operation: 'install',
            status: 'QUEUED',
            desiredStatus: 'ENABLED',
            attempt: 1,
            createdAt: nowIso(),
            updatedAt: nowIso(),
          });
          await transaction.collection('np_audit_logs').add({
            eventId,
            jobId,
            type: 'job.created.should_not_persist',
            actor: 'np-probe',
            createdAt: nowIso(),
          });
          throw new Error('INTENTIONAL_ROLLBACK');
        });
        return { ok: false, action, error: 'ROLLBACK_NOT_TRIGGERED' };
      } catch (error) {
        return { ok: true, action, rolledBack: true, error: safeMessage(error) };
      }
    }

    if (action === 'enqueueIdempotent') {
      const idempotencyKey = params.idempotencyKey;
      if (typeof idempotencyKey !== 'string' || idempotencyKey.length < 4) {
        return { ok: false, error: 'IDEMPOTENCY_KEY_REQUIRED' };
      }
      const existing = await db.collection('np_jobs').where({ idempotencyKey }).limit(1).get();
      if (existing.data && existing.data.length > 0) {
        return { ok: true, action, created: false, jobId: existing.data[0].jobId };
      }
      const jobId = `job-${idempotencyKey}`;
      try {
        await db.collection('np_jobs').add({
          jobId,
          idempotencyKey,
          appId: 'probe.app',
          operation: 'install',
          status: 'QUEUED',
          desiredStatus: 'ENABLED',
          attempt: 1,
          createdAt: nowIso(),
          updatedAt: nowIso(),
        });
        return { ok: true, action, created: true, jobId };
      } catch (error) {
        const raced = await db.collection('np_jobs').where({ idempotencyKey }).limit(1).get();
        if (raced.data && raced.data.length > 0) {
          return { ok: true, action, created: false, jobId: raced.data[0].jobId, conflict: true };
        }
        return { ok: false, action, error: safeMessage(error) };
      }
    }

    if (action === 'leaseAcquire') {
      const resourceId = params.resourceId;
      const owner = params.owner;
      const token = params.token;
      const ttlMs = Number(params.ttlMs || 60000);
      if (typeof resourceId !== 'string' || typeof owner !== 'string' || typeof token !== 'string') {
        return { ok: false, error: 'RESOURCE_OWNER_TOKEN_REQUIRED' };
      }
      try {
        const result = await db.runTransaction(async (transaction) => {
          const lockDoc = await transaction.collection('np_locks').doc(resourceId).get();
          const current = lockDoc.data;
          const now = Date.now();
          const expired = !current || typeof current.expiresAt !== 'number' || current.expiresAt <= now;
          if (!expired && current.owner !== owner) {
            return { acquired: false, reason: 'LOCK_HELD' };
          }
          await transaction.collection('np_locks').doc(resourceId).update({
            resourceId,
            owner,
            token,
            expiresAt: now + ttlMs,
            updatedAt: nowIso(),
          });
          await transaction.collection('np_audit_logs').add({
            eventId: `evt-lease-${resourceId}-${token}`,
            resourceId,
            type: 'lease.acquired',
            actor: owner,
            createdAt: nowIso(),
          });
          return { acquired: true, owner, token, expiresAt: now + ttlMs };
        });
        return { ok: true, action, result: result.result || result };
      } catch (error) {
        return { ok: true, action, result: { acquired: false, reason: 'TXN_CONFLICT', error: safeMessage(error) } };
      }
    }

    if (action === 'recoverStuck') {
      const now = Date.now();
      const running = await db.collection('np_jobs').where({ status: 'RUNNING' }).limit(100).get();
      const stuck = (running.data || []).filter((job) => {
        return typeof job.leaseExpiresAt === 'number' && job.leaseExpiresAt <= now;
      });
      const recovered = [];
      for (const job of stuck) {
        const result = await db.runTransaction(async (transaction) => {
          await transaction.collection('np_jobs').doc(job._id).update({
            status: 'NEEDS_ATTENTION',
            previousStatus: 'RUNNING',
            recoveryReason: 'LEASE_EXPIRED',
            updatedAt: nowIso(),
          });
          await transaction.collection('np_audit_logs').add({
            eventId: `evt-recover-${job.jobId}`,
            jobId: job.jobId,
            type: 'job.recovered.lease_expired',
            actor: 'np-probe',
            createdAt: nowIso(),
          });
          return { jobId: job.jobId, status: 'NEEDS_ATTENTION' };
        });
        recovered.push(result.result || result);
      }
      return { ok: true, action, recovered };
    }

    return { ok: false, action, error: 'UNSUPPORTED_ACTION' };
  } catch (error) {
    return { ok: false, action, error: safeMessage(error) };
  }
};
