import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { readFile, writeFile, rename, unlink, statfs, mkdir } from 'node:fs/promises';
import { join } from 'node:path';

const exec = promisify(execFile);
const err = (code) => Object.assign(Error(code), { code });

export const NETWORK = 'next-platform-ingress';
export const containerName = (s) => `np-app-${s.slug}`;

export const HOST_PROFILES = {
  'lite-2c2g': {
    profile: 'lite-2c2g',
    label: 'Lite 2C2G（轻量单机）',
    maxApps: 4,
    maxMemoryMiB: 1024,
    maxCpu: 1.6,
    minFreeMiB: 192,
    maxAppMemoryMiB: 512,
    maxAppCpu: 1.0,
    maxInstalled: 20,
  },
  'standard-4c8g': {
    profile: 'standard-4c8g',
    label: 'Standard 4C8G（标准团队）',
    maxApps: 12,
    maxMemoryMiB: 5120,
    maxCpu: 3.2,
    minFreeMiB: 384,
    maxAppMemoryMiB: 2048,
    maxAppCpu: 2.0,
    maxInstalled: 32,
  },
  'pro-8c16g': {
    profile: 'pro-8c16g',
    label: 'Pro 8C16G（高配单机）',
    maxApps: 20,
    maxMemoryMiB: 12288,
    maxCpu: 6.4,
    minFreeMiB: 512,
    maxAppMemoryMiB: 2048,
    maxAppCpu: 4.0,
    maxInstalled: 48,
  },
};

export function ownerLabels(s, instance) {
  return {
    'np.managed': '1',
    'np.instance': instance,
    'np.app': s.appId,
    'np.version': s.version,
    'np.manifest': s.manifestDigest,
  };
}

export function runArgs(s, instance) {
  const args = [
    'run',
    '--detach',
    '--name',
    containerName(s),
    '--network',
    NETWORK,
    '--user',
    '1000:1000',
    '--init',
    '--read-only',
    '--tmpfs',
    '/tmp:rw,nosuid,noexec,size=32m',
    '--cap-drop',
    'ALL',
    '--security-opt',
    'no-new-privileges=true',
    '--pids-limit',
    '96',
    '--memory',
    `${s.memory}m`,
    '--memory-swap',
    `${s.memory}m`,
    '--cpus',
    String(s.cpu),
    '--restart',
    'unless-stopped',
    '--log-driver',
    'json-file',
    '--log-opt',
    'max-size=5m',
    '--log-opt',
    'max-file=2',
    '--pull',
    'never',
  ];
  for (const [k, v] of Object.entries(ownerLabels(s, instance))) args.push('--label', `${k}=${v}`);
  return [...args, s.image];
}

export function assertOwned(c, s, instance) {
  if (
    !c ||
    c.Config?.Image !== s.image ||
    Object.entries(ownerLabels(s, instance)).some(([k, v]) => c.Config?.Labels?.[k] !== v)
  ) {
    throw err('CONTAINER_OWNERSHIP_MISMATCH');
  }
  const h = c.HostConfig;
  if (
    !h ||
    h.Privileged ||
    h.NetworkMode !== NETWORK ||
    Object.keys(h.PortBindings ?? {}).length ||
    h.Memory !== s.memory * 1048576 ||
    h.NanoCpus !== Math.round(s.cpu * 1e9) ||
    h.ReadonlyRootfs !== true ||
    c.Config.User !== '1000:1000' ||
    (c.Mounts ?? []).some((m) => m.Type === 'bind' || m.Type === 'volume')
  ) {
    throw err('CONTAINER_CONFIGURATION_MISMATCH');
  }
  return c;
}

export async function command(args, timeout = 30000) {
  try {
    return (
      await exec('docker', args, {
        timeout,
        maxBuffer: 1024 * 1024,
        env: {
          PATH: process.env.PATH,
          HOME: process.env.HOME || '/root',
          DOCKER_HOST: 'unix:///var/run/docker.sock',
        },
      })
    ).stdout.trim();
  } catch (e) {
    if (args[0] === 'inspect' && /No such (object|container)/i.test(e.stderr ?? '')) return null;
    throw err(e.killed ? 'DOCKER_TIMEOUT' : 'DOCKER_COMMAND_FAILED');
  }
}

export function dockerAdapter(call = command) {
  return {
    inspect: async (s) => {
      const v = await call(['inspect', '--type', 'container', containerName(s)]);
      return v ? JSON.parse(v)[0] : null;
    },
    pull: (s) => call(['pull', s.image], 180000),
    create: (s, i) => call(runArgs(s, i), 60000),
    start: (s) => call(['start', containerName(s)], 60000),
    stop: (s) => call(['stop', '--time', '10', containerName(s)], 30000),
    remove: (s) => call(['rm', containerName(s)], 30000),
    list: async (instance) => {
      const ids = (
        await call(['ps', '-aq', '--filter', 'label=np.managed=1', '--filter', `label=np.instance=${instance}`])
      )
        .split(/\s+/)
        .filter(Boolean);
      if (!ids.length) return [];
      const lim = liteCapacityLimits(process.env);
      if (ids.length > lim.maxInstalled) throw err('RESOURCE_COUNT_LIMIT');
      return JSON.parse(await call(['inspect', '--type', 'container', ...ids]));
    },
  };
}

export function routeConfig(s, origin) {
  const u = new URL(origin);
  if (u.protocol !== 'https:' || u.origin !== origin || !/^([a-z0-9-]+\.)+[a-z0-9-]+$/.test(u.hostname) || u.port) {
    throw err('INVALID_PUBLIC_ORIGIN');
  }
  const name = containerName(s);
  return {
    http: {
      routers: {
        [name]: {
          rule: `Host(\`${u.hostname}\`) && (Path(\`${s.basePath}\`) || PathPrefix(\`${s.basePath}/\`))`,
          entryPoints: ['websecure'],
          priority: 100,
          service: name,
          tls: { certResolver: 'le' },
        },
      },
      services: {
        [name]: {
          loadBalancer: {
            servers: [{ url: `http://${name}:3000` }],
          },
        },
      },
    },
  };
}

export function fileRoutes(dir, origin) {
  const path = (s) => join(dir, `${containerName(s)}.yml`);
  const body = (s) => JSON.stringify(routeConfig(s, origin), null, 2) + '\n';
  async function read(s) {
    try {
      return await readFile(path(s), 'utf8');
    } catch (e) {
      if (e.code === 'ENOENT') return null;
      throw e;
    }
  }
  return {
    exists: async (s) => (await read(s)) !== null,
    owned: async (s) => (await read(s)) === body(s),
    publish: async (s) => {
      await mkdir(dir, { recursive: true });
      const prior = await read(s);
      if (prior !== null && prior !== body(s)) throw err('ROUTE_OWNERSHIP_MISMATCH');
      const tmp = path(s) + '.tmp';
      await writeFile(tmp, body(s), { mode: 0o644, flag: 'wx' });
      await rename(tmp, path(s));
    },
    remove: async (s) => {
      const prior = await read(s);
      if (prior === null) return;
      if (prior !== body(s)) throw err('ROUTE_OWNERSHIP_MISMATCH');
      await unlink(path(s));
    },
  };
}

export function liteCapacityLimits(env = process.env) {
  const profileKey =
    typeof env?.NP_HOST_PROFILE === 'string' && Object.hasOwn(HOST_PROFILES, env.NP_HOST_PROFILE.trim())
      ? env.NP_HOST_PROFILE.trim()
      : 'lite-2c2g';
  const base = HOST_PROFILES[profileKey];
  const posInt = (v, def, min, max) => {
    const n = Number(v);
    return Number.isInteger(n) && n >= min && n <= max ? n : def;
  };
  const posNum = (v, def, min, max) => {
    const n = Number(v);
    return Number.isFinite(n) && n >= min && n <= max ? n : def;
  };
  const maxMemoryMiB = posInt(env?.NP_LITE_MAX_MEMORY_MIB, base.maxMemoryMiB, 256, 32768);
  const maxCpu = posNum(env?.NP_LITE_MAX_CPU, base.maxCpu, 0.5, 32);
  return {
    profile: base.profile,
    label: base.label,
    maxApps: posInt(env?.NP_LITE_MAX_APPS, base.maxApps, 1, 32),
    maxMemoryMiB,
    maxCpu,
    minFreeMiB: posInt(env?.NP_HOST_MIN_FREE_MIB, base.minFreeMiB, 128, 2048),
    maxAppMemoryMiB: Math.min(posInt(env?.NP_MAX_APP_MEMORY_MIB, base.maxAppMemoryMiB, 128, 2048), maxMemoryMiB),
    maxAppCpu: Math.min(posNum(env?.NP_MAX_APP_CPU, base.maxAppCpu, 0.1, 4.0), maxCpu),
    maxInstalled: posInt(env?.NP_MAX_INSTALLED_APPS, base.maxInstalled, 4, 64),
  };
}

export const hostCapacityLimits = liteCapacityLimits;

export function parseMemInfo(rawText) {
  if (typeof rawText !== 'string' || !rawText) return null;
  const totalKb = Number(rawText.match(/^MemTotal:\s+(\d+)/m)?.[1]);
  const availKb = Number(rawText.match(/^MemAvailable:\s+(\d+)/m)?.[1]);
  if (!Number.isFinite(availKb)) return null;
  return {
    memTotalMiB: Number.isFinite(totalKb) ? Math.round(totalKb / 1024) : null,
    memAvailableMiB: Math.round(availKb / 1024),
  };
}

export async function readHostMemInfo() {
  try {
    return parseMemInfo(await readFile('/proc/meminfo', 'utf8'));
  } catch {
    return null;
  }
}

export async function checkCapacity(s, existing, routeDir, opts = {}) {
  const lim = liteCapacityLimits(opts.env);
  if (existing.length >= lim.maxInstalled) throw err('RESOURCE_COUNT_LIMIT');
  const active = existing.filter((c) => c?.State?.Running !== false);
  const used = active.reduce((a, c) => a + (c.HostConfig?.Memory ?? 0) / 1048576, 0);
  const cpu = active.reduce((a, c) => a + (c.HostConfig?.NanoCpus ?? 0) / 1e9, 0);
  if (active.length >= lim.maxApps || used + s.memory > lim.maxMemoryMiB || cpu + s.cpu > lim.maxCpu + 1e-9) {
    throw err('LITE_CAPACITY_EXCEEDED');
  }
  const txt = opts.meminfo ?? (await readFile('/proc/meminfo', 'utf8'));
  const avail = Number(txt.match(/^MemAvailable:\s+(\d+)/m)?.[1]) / 1024;
  if (!Number.isFinite(avail) || avail < s.memory + lim.minFreeMiB) throw err('HOST_MEMORY_LOW');
  const fs = opts.disk ?? (await statfs(routeDir));
  if (fs.bavail * fs.bsize < 2 * 1024 ** 3) throw err('HOST_DISK_LOW');
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function get(url) {
  const r = await fetch(url, {
    redirect: 'error',
    signal: AbortSignal.timeout(5000),
    headers: { accept: 'application/json', 'cache-control': 'no-cache' },
  });
  if (!r.ok) {
    await r.body?.cancel();
    return { status: r.status };
  }
  const rd = r.body?.getReader();
  const chunks = [];
  let n = 0;
  while (rd) {
    const { value, done } = await rd.read();
    if (done) break;
    n += value.length;
    if (n > 8192) {
      await rd.cancel();
      throw err('HEALTH_RESPONSE_TOO_LARGE');
    }
    chunks.push(value);
  }
  return { status: r.status, data: JSON.parse(Buffer.concat(chunks).toString()) };
}

export async function health(s, origin, { closed = false, attempts = 20 } = {}) {
  const url = origin + s.healthPath;
  for (let i = 0; i < attempts; i++) {
    try {
      const r = await get(url);
      if (closed && r.status === 404) return;
      if (
        !closed &&
        r.status === 200 &&
        r.data?.status === 'ok' &&
        r.data.appId === s.appId &&
        r.data.version === s.version &&
        r.data.basePath === s.basePath
      ) {
        return;
      }
    } catch {}
    if (i + 1 < attempts) await sleep(1500);
  }
  throw err(closed ? 'ROUTE_NOT_CLOSED' : 'HEALTH_IDENTITY_FAILED');
}

export async function execute(s, op, { docker, routes, instance, origin, capacity, probe = health }) {
  let c = await docker.inspect(s);
  if (c) assertOwned(c, s, instance);
  if (op === 'install') {
    if (c || (await routes.exists(s))) throw err('EXISTING_RESOURCE_REQUIRES_RECONCILIATION');
    await capacity(s, await docker.list(instance));
    await docker.pull(s);
    await docker.create(s, instance);
  } else if (op === 'start') {
    if (!c || c.State.Running || (await routes.exists(s))) throw err('START_STATE_CONFLICT');
    await capacity(
      s,
      (await docker.list(instance)).filter((x) => x.Id !== c.Id)
    );
    await docker.start(s);
  } else if (['stop', 'uninstall'].includes(op)) {
    if (!c) throw err('CONTAINER_MISSING');
    await routes.remove(s);
    if (c.State.Running) await docker.stop(s);
    c = await docker.inspect(s);
    if (!c || assertOwned(c, s, instance).State.Running) throw err('STOP_NOT_VERIFIED');
    if (op === 'uninstall') {
      await docker.remove(s);
      if (await docker.inspect(s)) throw err('REMOVE_NOT_VERIFIED');
    }
    await probe(s, origin, { closed: true });
    return op === 'stop' ? 'STOPPED' : 'REMOVED';
  } else {
    throw err('UNSUPPORTED_OPERATION');
  }
  c = assertOwned(await docker.inspect(s), s, instance);
  if (!c.State.Running) throw err('CONTAINER_NOT_RUNNING');
  await probe(s, `http://${containerName(s)}:3000`);
  await routes.publish(s);
  try {
    await probe(s, origin);
  } catch (e) {
    await routes.remove(s);
    throw e;
  }
  return 'RUNNING';
}
