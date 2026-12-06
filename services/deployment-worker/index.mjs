import { PLATFORM_VERSION } from '../../packages/contracts/version.mjs';
import { CloudBaseDeploymentProvider } from '../../packages/providers/cloudbase-deployment.mjs';
import {
  CloudBaseNoSQLProvider,
  createCloudBaseNoSQLClient,
} from '../../packages/providers/cloudbase-nosql.mjs';
import { createTcbrSdkTransport } from './sdk-transport.mjs';
import { NoSQLDeploymentEngine } from './nosql-engine.mjs';

// Independent Deployment Worker. It is the ONLY component that may combine a
// trusted database client with CloudBase management credentials. Ordinary apps
// never receive either credential class.

export const WORKER_VERSION = PLATFORM_VERSION;

function envList(value, fallback) {
  if (typeof value !== 'string' || !value.trim()) return fallback;
  return value.split(',').map((item) => item.trim()).filter(Boolean);
}

function credentialsFromEnv(env) {
  const secretId = env.CLOUDBASE_SECRET_ID;
  const secretKey = env.CLOUDBASE_SECRET_KEY;
  if (!secretId || !secretKey) return null;
  return {
    secretId,
    secretKey,
    ...(env.CLOUDBASE_SECURITY_TOKEN ? { token: env.CLOUDBASE_SECURITY_TOKEN } : {}),
  };
}

/** Bridge from the Deployment Provider to the Engine's async effect interface. */
export function createCloudBaseEffectAdapter(deploymentProvider, { fetchImpl = fetch, logger = () => {} } = {}) {
  const serverNameOf = (context, fallback) => context?.serverName ?? context?.payload?.serverName ?? fallback;

  async function readStatus(serverName) {
    try {
      return await deploymentProvider.getStatus(serverName);
    } catch (error) {
      if (error?.code === 'ResourceNotFound.ServerNotFound' || error?.code === 'ResourceNotFound') {
        return null;
      }
      throw error;
    }
  }

  return {
    async inspect(instanceId, context = {}) {
      const serverName = serverNameOf(context, instanceId);
      const status = await readStatus(serverName);
      if (!status) return { exists: false, access: false, serverName };
      return {
        exists: true,
        access: status.serviceStatus === 'normal' || status.serviceStatus === 'running',
        version: status.onlineVersions?.[0]?.name ?? null,
        imageUrl: status.onlineVersions?.[0]?.imageUrl ?? null,
        envId: status.envId ?? null,
        serverName: status.serverName ?? serverName,
        defaultDomain: status.defaultDomain ?? null,
        requestId: status.requestId ?? null,
      };
    },

    async submit(instanceId, operation, context = {}) {
      const payload = context.payload ?? {};
      const serverName = serverNameOf(context, instanceId);
      const imageUrl = payload.imageUrl ?? payload.image;
      const imageDigest = typeof imageUrl === 'string' ? /@sha256:([0-9a-f]{64})$/.exec(imageUrl)?.[1] : null;
      // Image digest is authoritative for the immutable release. `payload.digest`
      // is an engine request hash and must never be used as a release digest.
      const releaseDigest = payload.releaseDigest
        ?? imageDigest
        ?? (typeof payload.digest === 'string' && /^[0-9a-f]{64}$/.test(payload.digest) ? payload.digest : null);
      const base = {
        serverName,
        imageUrl,
        releaseDigest,
        port: payload.port ?? 3000,
        cpu: payload.resources?.cpu ?? payload.cpu ?? 0.25,
        mem: payload.resources?.mem ?? payload.resources?.memoryGiB ?? payload.mem ?? 0.5,
        minInstances: payload.minInstances ?? 0,
        maxInstances: payload.maxInstances ?? 1,
        accessTypes: payload.accessTypes ?? ['PUBLIC'],
      };
      if (operation === 'uninstall') {
        return deploymentProvider.deleteService({ ...base, confirm: 'yes' });
      }
      const current = await readStatus(serverName);
      const accepted = current
        ? await deploymentProvider.deploy(base)
        : await deploymentProvider.createService(base);
      return {
        ...accepted,
        EnvId: accepted.envId ?? payload.envId ?? null,
        ServerName: accepted.serverName ?? serverName,
        TaskId: accepted.operationId ?? null,
        RequestId: accepted.requestId ?? null,
      };
    },

    async status(instanceId, operation, context = {}) {
      const serverName = serverNameOf(context, instanceId);
      const taskId = context.taskId ?? context.operationId;
      if (taskId == null) throw new Error('TASK_ID_REQUIRED');
      const task = await deploymentProvider.getOperationStatus(taskId, serverName);
      const detail = await readStatus(serverName);
      const finished = task.state === 'finished' || task.state === 'success' || task.state === 'normal';
      return {
        status: finished ? 'finished' : task.state,
        state: task.state,
        EnvId: task.envId ?? detail?.envId ?? null,
        ServerName: task.serverName ?? serverName,
        TaskId: task.taskId ?? taskId,
        RequestId: task.requestId ?? detail?.requestId ?? null,
        version: detail?.onlineVersions?.[0]?.name ?? task.versionName ?? null,
        defaultDomain: detail?.defaultDomain ?? null,
        ref: detail?.defaultDomain ?? null,
      };
    },

    async health(instanceId, context = {}) {
      const payload = context.payload ?? {};
      const url = payload.healthUrl ?? (payload.healthCheck ? `https://${payload.healthCheck.host}` : null);
      if (typeof url !== 'string' || !/^https:\/\//.test(url)) return { ok: false, status: 0 };
      try {
        const response = await fetchImpl(url, { signal: AbortSignal.timeout(10000) });
        return { ok: response.status === 200, status: response.status };
      } catch (error) {
        logger({ level: 'warn', event: 'health.check.failed', code: error?.code ?? 'FETCH_ERROR' });
        return { ok: false, status: 0 };
      }
    },

    async ensure(instanceId, operation, context) {
      return this.submit(instanceId, operation, context);
    },
  };
}

export async function createDeploymentWorker({ env = process.env, deps = {} } = {}) {
  const envId = env.CLOUDBASE_ENV_ID;
  const region = env.CLOUDBASE_REGION ?? 'ap-shanghai';
  if (typeof envId !== 'string' || !envId) throw new Error('CLOUDBASE_ENV_ID_REQUIRED');
  const credentials = credentialsFromEnv(env);
  if (!credentials && !deps.deploymentTransport) throw new Error('CLOUDBASE_CREDENTIALS_REQUIRED');

  if (!deps.deploymentTransport || !deps.databaseClient) throw new Error('MANAGED_DEPLOYMENT_DISABLED_IN_0_1_0');
  const deploymentTransport = deps.deploymentTransport ?? await createTcbrSdkTransport({
    credentials,
    region,
    clientFactory: deps.clientFactory,
  });
  const deploymentProvider = new CloudBaseDeploymentProvider({
    envId,
    region,
    credentials: credentials ?? { secretId: 'RUNTIME_INJECTED', secretKey: 'RUNTIME_INJECTED' },
    writeAuthToken: env.DEPLOYMENT_WRITE_AUTH_TOKEN ?? null,
    allowedRegistries: envList(env.ALLOWED_REGISTRIES, ['ccr.ccs.tencentyun.com']),
    transport: deploymentTransport,
  });

  const databaseClient = deps.databaseClient ?? await createCloudBaseNoSQLClient({ envId });
  const nosqlProvider = new CloudBaseNoSQLProvider({ envId, client: databaseClient });
  const effectProvider = deps.effectProvider ?? createCloudBaseEffectAdapter(deploymentProvider, {
    fetchImpl: deps.fetchImpl ?? fetch,
    logger: deps.logger ?? (() => {}),
  });
  const engine = new NoSQLDeploymentEngine({
    provider: nosqlProvider,
    effectProvider,
    leaseOwner: env.DEPLOYMENT_WORKER_ID ?? 'next-platform-worker',
    leaseTtlMs: Number(env.DEPLOYMENT_LEASE_TTL_MS ?? 60000),
  });

  return {
    version: WORKER_VERSION,
    envId,
    region,
    deploymentProvider,
    nosqlProvider,
    effectProvider,
    engine,
  };
}

export async function runOnce(worker) {
  const active = await worker.nosqlProvider.listJobs({ status: 'RUNNING', limit: 100 });
  const queued = await worker.nosqlProvider.listJobs({ status: 'QUEUED', limit: 100 });
  const results = [];
  for (const job of [...active, ...queued]) {
    results.push(await worker.engine.tick(job.jobId ?? job._id));
  }
  return results;
}

export async function runLoop(worker, { intervalMs = 5000, maxCycles = Infinity } = {}) {
  let cycles = 0;
  while (cycles++ < maxCycles) {
    await runOnce(worker);
    if (cycles >= maxCycles) break;
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
  return { cycles };
}

async function main() {
  throw new Error('MANAGED_DEPLOYMENT_DISABLED_IN_0_1_0');
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((error) => {
    process.stderr.write(`${JSON.stringify({ error: error?.code ?? 'WORKER_ERROR', message: String(error?.message ?? error).slice(0, 200) })}\n`);
    process.exitCode = 1;
  });
}
