// Release archives and bounded version switching for approved compatible profiles.
import { mkdir, open, statfs, unlink } from 'node:fs/promises';
import { constants } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { MAX_PACKAGE } from '../../packages/contracts/npkg2.mjs';
import { storageSchema } from '../../packages/contracts/app-storage.mjs';
import { databaseSchema } from '../../packages/contracts/app-db-schema.mjs';
import { activate, cleanupInstall } from './installer-engine.mjs';
import { loadConfiguration } from './app-config-manager.mjs';
import { checkStorage } from './app-storage-manager.mjs';
import { createStorageSnapshot, restoreStorageSnapshot, verifyStorageSnapshot } from './app-storage-snapshot.mjs';
import { createDatabaseSnapshot, restoreDatabaseSnapshot, verifyDatabaseSnapshot } from './app-db-snapshot.mjs';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const fail = (code) => {
  throw Error(code);
};

export function archivePath(id, root = '/installer') {
  if (typeof id !== 'string' || !uuid.test(id)) fail('ARCHIVE_ID_INVALID');
  return join(root, 'archives', id + '.npkg');
}

export async function archivePackage(source, id, root = '/installer') {
  const target = archivePath(id, root);
  const input = await open(source, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  let output;
  try {
    const s = await input.stat();
    const fs = await statfs(root);
    if (!s.isFile() || s.size < 16 || s.size > MAX_PACKAGE) fail('ARCHIVE_SOURCE_INVALID');
    if (fs.bavail * fs.bsize < s.size + 5 * 1024 ** 3) fail('HOST_DISK_LOW');
    await mkdir(join(root, 'archives'), { recursive: true, mode: 0o700 });
    output = await open(target, 'wx', 0o600);
    let copied = 0;
    for await (const chunk of input.createReadStream({ autoClose: false, start: 0, end: s.size - 1 })) {
      copied += chunk.length;
      await output.writeFile(chunk);
    }
    if (copied !== s.size) fail('ARCHIVE_SOURCE_CHANGED');
    await output.sync();
    return target;
  } catch (e) {
    if (output) await unlink(target).catch(() => {});
    throw e;
  } finally {
    await input.close().catch(() => {});
    await output?.close().catch(() => {});
  }
}

export async function removeArchive(id, root = '/installer') {
  if (id) {
    await unlink(archivePath(id, root)).catch((e) => {
      if (e.code !== 'ENOENT') throw e;
    });
  }
}

export function compatibleReplacement(current, next, operation) {
  if (
    !current ||
    !next ||
    current.appId !== next.appId ||
    current.slug !== next.slug ||
    current.basePath !== next.basePath ||
    current.kind !== next.kind
  ) {
    fail('RELEASE_IDENTITY_MISMATCH');
  }

  if (current.database || next.database) {
    const curVer = current.dbSchema?.dataVersion ?? current.dbDataVersion;
    const nextVer = next.dbSchema?.dataVersion ?? next.dbDataVersion;
    if (
      current.database !== 'postgresql' ||
      next.database !== 'postgresql' ||
      !curVer ||
      curVer !== nextVer
    ) {
      fail('DATABASE_UPGRADE_UNSUPPORTED');
    }
    if (current.dbSchema || next.dbSchema) {
      if (!current.dbSchema || !next.dbSchema) fail('DATABASE_SCHEMA_REPLACEMENT_UNSUPPORTED');
      const a = databaseSchema(current.dbSchema).migrations;
      const b = databaseSchema(next.dbSchema).migrations;
      if (
        (operation !== 'rollback-data' && b.length < a.length) ||
        (operation === 'rollback' && b.length !== a.length) ||
        a.slice(0, Math.min(a.length, b.length)).some((m, i) => JSON.stringify(m) !== JSON.stringify(b[i]))
      ) {
        fail('DATABASE_SCHEMA_REPLACEMENT_UNSUPPORTED');
      }
    }
  }

  if (current.storage || next.storage) {
    if (
      !current.storage?.dataVersion ||
      !next.storage?.dataVersion ||
      JSON.stringify(storageSchema(current.storage)) !== JSON.stringify(storageSchema(next.storage))
    ) {
      fail('APP_STORAGE_UPGRADE_UNSUPPORTED');
    }
  }

  const ver = (s) => s.split('.').map(BigInt);
  const a = ver(current.version);
  const b = ver(next.version);
  let order = 0;
  for (let i = 0; i < 3; i++) {
    if (b[i] !== a[i]) {
      order = b[i] > a[i] ? 1 : -1;
      break;
    }
  }

  if (
    !['upgrade', 'rollback', 'rollback-data'].includes(operation) ||
    (operation === 'upgrade' && order !== 1) ||
    (operation !== 'upgrade' && order === 0) ||
    (operation === 'rollback-data' && !current.database && !current.storage)
  ) {
    fail('RELEASE_VERSION_CONFLICT');
  }

  return true;
}

export function sameRelease(a, b) {
  return JSON.stringify(Object.entries(a).sort()) === JSON.stringify(Object.entries(b).sort());
}

// Both releases must be fully extracted and checked before the existing route is touched.
// Once an external operation is ambiguous, stop and require reconciliation.
export async function switchRelease(
  current,
  next,
  {
    oldPrepared,
    newPrepared,
    ctx,
    operation = 'upgrade',
    execute = activate,
    cleanup = cleanupInstall,
    verifyConfiguration = loadConfiguration,
    verifyStorage = checkStorage,
    snapshotStorage = createStorageSnapshot,
    restoreStorage = restoreStorageSnapshot,
    snapshotDatabase = createDatabaseSnapshot,
    restoreDatabase = restoreDatabaseSnapshot,
    rollbackState = null,
    verifyFileSnapshot = verifyStorageSnapshot,
    verifyDbSnapshot = verifyDatabaseSnapshot,
  }
) {
  compatibleReplacement(current, next, operation);

  // Preflight both immutable release-scoped configurations before removing any route.
  for (const spec of [current, next]) {
    if (spec.configuration) await verifyConfiguration(spec, ctx.root ?? '/installer');
  }

  const root = ctx.root ?? '/installer';
  let snapshot;
  let dbSnapshot;
  const replacement = { ...ctx, preserveDatabase: !!current.database };

  if (operation === 'rollback-data') {
    if (current.database) {
      if (!rollbackState?.dbSnapshot?.id) fail('PREVIOUS_DATABASE_SNAPSHOT_REQUIRED');
      await verifyDbSnapshot(next, rollbackState.dbSnapshot.id, root);
    }
    if (current.storage) {
      if (!rollbackState?.snapshot?.id) fail('PREVIOUS_STORAGE_SNAPSHOT_REQUIRED');
      await verifyFileSnapshot(next, rollbackState.snapshot.id, root);
    }
  }

  if (current.storage) {
    await verifyStorage(current, root);
    await verifyStorage(next, root);
  }

  if (current.storage || current.database) {
    await ctx.progress?.('SWITCH_REMOVE_OLD');
    await execute(current, 'stop', ctx);
    try {
      const id = randomUUID();
      if (current.storage) {
        await ctx.progress?.('DATA_SNAPSHOT');
        snapshot = await snapshotStorage(current, id, root);
      }
      if (current.database) {
        await ctx.progress?.('DATABASE_SNAPSHOT');
        dbSnapshot = await snapshotDatabase(current, id, { root });
      }
    } catch {
      await ctx.progress?.('RESTORE_OLD');
      await execute(current, 'start', ctx);
      return {
        status: 'RUNNING',
        restored: true,
        error: 'DATA_SNAPSHOT_FAILED_RESTORED',
        ...(snapshot ? { snapshot } : {}),
        ...(dbSnapshot ? { dbSnapshot } : {}),
      };
    }
  } else {
    await ctx.progress?.('SWITCH_REMOVE_OLD');
  }

  await execute(current, 'uninstall', replacement);

  // If a target-state restore is ambiguous, keep all archives and require reconciliation.
  if (operation === 'rollback-data') {
    if (current.database) {
      await ctx.progress?.('RESTORE_TARGET_DATABASE');
      await restoreDatabase(next, rollbackState.dbSnapshot.id, { root });
    }
    if (current.storage) {
      await ctx.progress?.('RESTORE_TARGET_DATA');
      await restoreStorage(next, rollbackState.snapshot.id, root);
    }
  }

  let published = false;
  try {
    await execute(next, 'install', {
      ...replacement,
      prepared: newPrepared,
      progress: async (step) => {
        if (step === 'PUBLISH_ARTIFACT') published = true;
        await ctx.progress?.('NEW_' + step);
      },
    });
    return {
      status: 'RUNNING',
      restored: false,
      ...(snapshot ? { snapshot } : {}),
      ...(dbSnapshot ? { dbSnapshot } : {}),
    };
  } catch {
    if (published) await cleanup(next, ctx); // ownership check; may throw, no blind recovery
    await ctx.progress?.('RESTORE_OLD');
    if (dbSnapshot) {
      await ctx.progress?.('RESTORE_DATABASE');
      await restoreDatabase(current, dbSnapshot.id, { root });
    }
    if (snapshot) {
      await ctx.progress?.('RESTORE_DATA');
      await restoreStorage(current, snapshot.id, root);
    }
    await execute(current, 'install', { ...replacement, prepared: oldPrepared });
    return {
      status: 'RUNNING',
      restored: true,
      error: 'NEW_RELEASE_FAILED_RESTORED',
      ...(snapshot ? { snapshot } : {}),
      ...(dbSnapshot ? { dbSnapshot } : {}),
    };
  }
}
