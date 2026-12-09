// Root operator / isolated CI only. Allocate an app-specific bounded ext4 filesystem.
// Supports both signed NPKG3 packages and Plugin ZIP 2.0 packages.
import { open, mkdir, lstat, realpath, chmod, chown, rm, readdir, statfs, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { inspectAppPackage, specFrom } from '../services/selfhost-worker/installer-engine.mjs';
import { storagePaths, checkStorage } from '../services/selfhost-worker/app-storage-manager.mjs';
import { storageSchema } from '../packages/contracts/app-storage.mjs';

const fail = (code) => {
  throw Error(code);
};

const run = (cmd, args) => execFileSync(cmd, args, { stdio: 'ignore', timeout: 120000 });

async function protectedDir(path) {
  await mkdir(path, { mode: 0o700 }).catch((e) => {
    if (e.code !== 'EEXIST') throw e;
  });
  const s = await lstat(path);
  if (!s.isDirectory() || s.uid !== 0 || s.gid !== 0 || (s.mode & 0o777) !== 0o700 || (await realpath(path)) !== path) {
    fail('APP_STORAGE_DIRECTORY_UNSAFE');
  }
}

export async function provisionStorage(s, root, { mountExisting = false, execute = run } = {}) {
  if (process.getuid?.() !== 0) fail('APP_STORAGE_ROOT_REQUIRED');
  root = resolve(root);
  if (!/^\/[A-Za-z0-9._/-]+$/.test(root) || root.includes('..') || (await realpath(root)) !== root) {
    fail('APP_STORAGE_ROOT_INVALID');
  }
  const profile = storageSchema(s.storage);
  const p = storagePaths(s, root);
  const images = join(root, 'app-storage-images');
  const file = join(images, p.volume.split('/').at(-1) + '.ext4');
  await protectedDir(p.parent);
  await protectedDir(images);

  let createdFile = false;
  let createdVolume = false;
  let mounted = false;

  try {
    if (mountExisting) {
      await protectedDir(p.volume);
      if ((await readdir(p.volume)).length) fail('APP_STORAGE_MOUNTPOINT_NOT_EMPTY');
      const f = await lstat(file);
      if (
        !f.isFile() ||
        f.uid !== 0 ||
        f.gid !== 0 ||
        (f.mode & 0o777) !== 0o600 ||
        f.nlink !== 1 ||
        f.size !== profile.quotaMiB * 1024 ** 2 ||
        (await realpath(file)) !== file
      ) {
        fail('APP_STORAGE_IMAGE_UNSAFE');
      }
    } else {
      const fs = await statfs(root);
      if (fs.bavail * fs.bsize < profile.quotaMiB * 1024 ** 2 + 5 * 1024 ** 3) fail('HOST_DISK_LOW');
      await mkdir(p.volume, { mode: 0o700 });
      createdVolume = true;
      const f = await open(file, 'wx', 0o600);
      createdFile = true;
      await f.close();
      execute('fallocate', ['-l', String(profile.quotaMiB * 1024 ** 2), file]);
      execute('mkfs.ext4', ['-F', '-q', '-m', '0', file]);
    }

    execute('mount', ['-o', 'loop,nodev,nosuid,noexec', file, p.volume]);
    mounted = true;

    if (!mountExisting) {
      await chown(p.volume, 0, 0);
      await chmod(p.volume, 0o700);
      for (const dir of [p.data, ...(profile.cache ? [p.cache] : [])]) {
        await mkdir(dir, { mode: 0o700 });
        await chown(dir, 1000, 1000);
        await chmod(dir, 0o700);
      }
    }

    await checkStorage({ ...s, storageMode: undefined }, root);
    return { image: file, volume: p.volume };
  } catch (e) {
    if (mounted) {
      try {
        execute('umount', [p.volume]);
        mounted = false;
      } catch {
        fail('APP_STORAGE_PROVISION_RECONCILIATION_REQUIRED');
      }
    }
    if (createdFile) await rm(file, { force: true });
    if (createdVolume) await rm(p.volume, { recursive: false, force: true }).catch(() => {});
    if (/^[A-Z_]{3,80}$/.test(e.message)) throw e;
    fail('APP_STORAGE_PROVISION_FAILED');
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [pkg, policyFile, root, flag, ...extra] = process.argv.slice(2);
  if (!pkg || !policyFile || !root || extra.length || (flag && flag !== '--mount-existing')) {
    fail('USAGE: provision-app-storage PACKAGE TRUST_POLICY INSTALLER_HOST_ROOT [--mount-existing]');
  }
  const policy = JSON.parse(await readFile(policyFile, 'utf8'));
  const info = await inspectAppPackage(pkg, policy);
  const s = specFrom(info, policy);
  if (info.index.format !== 3 || !s.storage) fail('APP_STORAGE_PROFILE_REQUIRED');
  const result = await provisionStorage(s, root, { mountExisting: flag === '--mount-existing' });
  console.log(JSON.stringify({ appId: s.appId, ...result }));
}
