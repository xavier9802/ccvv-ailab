// App-specific isolated persistent storage validation and opt-in directory provisioning.
// Default mode enforces dedicated mounted ext4/xfs quota filesystems.
// Opt-in directory mode (`storageMode: 'directory'`, gated by host policy
// `allowAdminUnsignedStorageDirectory: true`) auto-provisions private non-symlinked
// per-app directories with host free-space bounds for Discuz!-style 1-click installs.

import { createHash } from 'node:crypto';
import { lstat, readdir, statfs, realpath, mkdir, chmod, chown, rm } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { storageSchema } from '../../packages/contracts/app-storage.mjs';

const fail = (code) => {
  throw Error(code);
};

export function storagePaths(s, root = '/installer') {
  if (
    typeof s.appId !== 'string' ||
    s.appId.length > 100 ||
    !/^[a-z][a-z0-9-]*(\.[a-z][a-z0-9-]*){2,}$/.test(s.appId)
  ) {
    fail('APP_STORAGE_IDENTITY_INVALID');
  }
  const parent = join(root, 'app-storage');
  const volume = join(parent, createHash('sha256').update(s.appId).digest('hex'));
  return { parent, volume, data: join(volume, 'data'), cache: join(volume, 'cache') };
}

export function validateStorageEvidence(profile, { parent, volume, data, cache, filesystem, otherDevices = [] }) {
  const spec = storageSchema(profile);
  const exact = (x, uid, gid, mode) => x?.directory === true && x.uid === uid && x.gid === gid && x.mode === mode;
  if (!exact(parent, 0, 0, 0o700) || !exact(volume, 0, 0, 0o700) || volume.dev === parent.dev || otherDevices.includes(volume.dev)) {
    fail('APP_STORAGE_VOLUME_UNSAFE');
  }
  if (!exact(data, 1000, 1000, 0o700) || data.dev !== volume.dev || (spec.cache && (!exact(cache, 1000, 1000, 0o700) || cache.dev !== volume.dev))) {
    fail('APP_STORAGE_DIRECTORY_UNSAFE');
  }
  if (
    ![0xef53, 0x58465342].includes(filesystem.type) ||
    !Number.isSafeInteger(filesystem.bytes) ||
    filesystem.bytes < 16 * 1024 ** 2 ||
    filesystem.bytes > spec.quotaMiB * 1024 ** 2
  ) {
    fail('APP_STORAGE_QUOTA_UNVERIFIED');
  }
  return true;
}

async function evidence(p) {
  const x = await lstat(p);
  if (!x.isDirectory() || (await realpath(p)) !== p) fail('APP_STORAGE_DIRECTORY_UNSAFE');
  return { directory: true, uid: x.uid, gid: x.gid, mode: x.mode & 0o777, dev: x.dev };
}

async function ensureDirSafe(dir, mode, uid, gid) {
  await mkdir(dir, { recursive: true, mode });
  const st = await lstat(dir);
  if (!st.isDirectory() || st.isSymbolicLink() || (await realpath(dir)) !== dir) {
    fail('APP_STORAGE_DIRECTORY_UNSAFE');
  }
  await chmod(dir, mode);
  if (uid !== undefined && gid !== undefined && typeof process.getuid === 'function' && process.getuid() === 0) {
    await chown(dir, uid, gid);
  }
}

/**
 * Auto-provision private per-app directories when the host policy explicitly enables
 * directory-backed storage (`storageMode: 'directory'`) for unsigned admin plugins.
 */
export async function ensureDirectoryStorage(s, root = '/installer', { statfsImpl = statfs } = {}) {
  if (s.storageMode !== 'directory') fail('APP_STORAGE_DIRECTORY_MODE_DISABLED');
  const spec = storageSchema(s.storage);
  const paths = storagePaths(s, root);
  await ensureDirSafe(paths.parent, 0o700);
  const fs = await statfsImpl(paths.parent);
  if (fs.bavail * fs.bsize < spec.quotaMiB * 1024 ** 2 + 5 * 1024 ** 3) {
    fail('HOST_DISK_LOW');
  }
  await ensureDirSafe(paths.volume, 0o700, 0, 0);
  await ensureDirSafe(paths.data, 0o700, 1000, 1000);
  if (spec.cache) {
    await ensureDirSafe(paths.cache, 0o700, 1000, 1000);
  }
  return paths;
}

export async function checkStorage(s, root = '/installer') {
  const paths = storagePaths(s, root);
  try {
    if (s.storageMode === 'directory') {
      const spec = storageSchema(s.storage);
      const parent = await evidence(paths.parent);
      const volume = await evidence(paths.volume);
      const data = await evidence(paths.data);
      const cache = spec.cache ? await evidence(paths.cache) : null;
      if (parent.mode !== 0o700 || volume.mode !== 0o700 || data.mode !== 0o700 || (cache && cache.mode !== 0o700)) {
        fail('APP_STORAGE_DIRECTORY_UNSAFE');
      }
      if (typeof process.getuid === 'function' && process.getuid() === 0) {
        if (data.uid !== 1000 || data.gid !== 1000 || (cache && (cache.uid !== 1000 || cache.gid !== 1000))) {
          fail('APP_STORAGE_DIRECTORY_UNSAFE');
        }
      }
      return;
    }

    const parent = await evidence(paths.parent);
    const volume = await evidence(paths.volume);
    const data = await evidence(paths.data);
    const cache = s.storage.cache ? await evidence(paths.cache) : null;
    const fs = await statfs(paths.volume);
    const otherDevices = [];
    for (const name of await readdir(paths.parent)) {
      const p = join(paths.parent, name);
      if (p !== paths.volume) {
        if (!/^[a-f0-9]{64}$/.test(name)) fail('APP_STORAGE_VOLUME_UNSAFE');
        otherDevices.push((await evidence(p)).dev);
      }
    }
    validateStorageEvidence(s.storage, {
      parent,
      volume,
      data,
      cache,
      filesystem: { type: fs.type, bytes: fs.blocks * fs.bsize },
      otherDevices,
    });
  } catch (e) {
    if (e.code === 'ENOENT') fail('APP_STORAGE_NOT_PROVISIONED');
    if (/^[A-Z_]{3,80}$/.test(e.message)) throw e;
    fail('APP_STORAGE_CHECK_FAILED');
  }
}

// Explicitly purge a retained directory-backed app storage folder after uninstall.
// Refuses to remove symlinks or separate mounted block devices (quota volumes).
export async function purgeDirectoryStorage(appId, root = '/installer', { lstatImpl = lstat } = {}) {
  const paths = storagePaths({ appId }, root);
  let parent;
  let volume;
  try {
    parent = await lstatImpl(paths.parent);
    volume = await lstatImpl(paths.volume);
  } catch (e) {
    if (e.code === 'ENOENT') return { purged: false };
    throw e;
  }
  if (!volume.isDirectory() || volume.isSymbolicLink()) {
    fail('APP_STORAGE_DIRECTORY_UNSAFE');
  }
  const expectedVolume = join(await realpath(paths.parent), basename(paths.volume));
  if ((await realpath(paths.volume)) !== expectedVolume) {
    fail('APP_STORAGE_DIRECTORY_UNSAFE');
  }
  if (volume.dev !== parent.dev) {
    fail('APP_STORAGE_BLOCK_VOLUME_REQUIRES_OPERATOR');
  }
  await rm(paths.volume, { recursive: true, force: true });
  return { purged: true };
}
