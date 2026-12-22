'use client';
import { useEffect, useState, useRef } from 'react';
import { inspectUploadPreview, encryptApplicationConfiguration } from '../lib/config-envelope-browser.mjs';
import { adminEntry } from '../../../packages/contracts/routing.mjs';

type Field = { type: string; secret: boolean; default?: string | number | boolean; description?: string };
export type ConsoleManifest = {
  routing?: { mode: string; slug: string; basePath: string; pathTransmission: boolean };
  entrypoints?: { frontend?: string; admin?: string };
  id: string;
  name: string;
  version: string;
  description?: string;
  configuration: Record<string, Field>;
};

export type ConsoleApp = {
  installer?: { kind: string; adminPath?: string | null; icon?: string | null; basePath?: string };
  managed?: { status: string; basePath: string; image: string; memory: number; cpu: number };
  route?: { basePath: string; service: string; origin: string; version: string; healthPath: string; status: string };
  id: string;
  name: string;
  description: string;
  category: string;
  url: string;
  version: string;
  adminPath?: string;
  icon?: string;
  visibility?: string;
  visible: boolean;
  archived: boolean;
  managementMode: string;
  releases: { version: string; manifest: ConsoleManifest; createdAt: string }[];
  config: Record<string, string | number | boolean>;
  createdAt: string;
};

type InstallerPanelProps = {
  catalogApps?: ConsoleApp[];
  onRefreshCatalog?: () => Promise<void> | void;
  onRegisterExternal?: () => void;
  onEditApp?: (app: ConsoleApp) => void;
  onToggleVisibility?: (app: ConsoleApp) => void;
  onPrepareDelete?: (app: ConsoleApp) => void;
  onRestoreArchive?: (app: ConsoleApp) => void;
  onArchiveApp?: (app: ConsoleApp) => void;
  onOpenLegacyConfig?: (app: ConsoleApp) => void;
  onReleaseRoute?: (app: ConsoleApp) => void;
};

type ConfigDecl = { name: string; required: boolean; secret: boolean };
type ConfigMeta = Record<string, { label?: string; description?: string }>;
type UploadPreview = {
  format: string;
  unsigned: boolean;
  digest: string | null;
  declarations: ConfigDecl[];
  configMeta: ConfigMeta;
  app: {
    id: string;
    slug: string;
    name: string;
    version: string;
    description: string;
    kind?: string;
    basePath: string;
    memoryMiB: number;
    cpu: number;
  } | null;
  capabilities: {
    database: boolean;
    dbMigrations: number;
    storage: { quotaMiB: number; cache: boolean } | null;
    auth?: boolean;
    ai?: boolean;
    appData?: boolean;
    appFiles?: boolean;
    spa?: boolean;
    pwa: boolean;
  };
};

type ConfigKey = { id: string; spki: string };
type Job = {
  id: string;
  status: string;
  step?: string;
  offset?: number;
  size?: number;
  error?: string;
  operation: string;
  appId?: string;
  createdAt?: string;
  manifestDigest?: string;
  marketId?: string;
};
type App = {
  id: string;
  name: string;
  description?: string;
  category?: string;
  visible?: boolean;
  version: string;
  kind: string;
  status: string;
  basePath: string;
  adminPath?: string | null;
  icon?: string | null;
  auth?: boolean;
  ai?: boolean;
  appData?: boolean;
  appFiles?: boolean;
  spa?: boolean;
  publicConfig?: Record<string, string>;
  configuredKeys?: string[];
  database?: string | null;
  dbDataVersion?: string | null;
  dbRevision?: number | null;
  previousDbRevision?: number | null;
  configuration?: ConfigDecl[] | null;
  manifestDigest?: string;
  storage?: { quotaMiB: number; cache: boolean; dataVersion?: string } | null;
  storageSnapshot?: { id: string; bytes: number; createdAt: string } | null;
  databaseSnapshot?: { id: string; bytes: number; createdAt: string } | null;
  stateSnapshot?: { id: string; bytes: number; createdAt: string } | null;
  canRestorePreviousState?: boolean;
  archivedRelease: boolean;
  previousVersion?: string | null;
  memory: number;
  cpu: number;
  declaredMemory?: number;
  declaredCpu?: number;
  resourceOverride?: { memory: number; cpu: number } | null;
  visibility?: string;
};

type RetainedResource = {
  appId: string;
  slug: string;
  name: string;
  uninstalledAt: string;
  database?: { database: string; role: string };
  storage?: { mode: string; quotaMiB: number };
};

type DiagnosticsSnapshot = {
  appId: string;
  collectedAt: string;
  containerStatus: string;
  startedAt: string | null;
  restartCount: number;
  stats: { cpuPercent: string; memUsage: string; memPercent: string; pids: number } | null;
  logs: string;
};

type Budget = {
  containers: number;
  memoryMiB: number;
  cpu: number;
  maxAppMemoryMiB?: number;
  maxAppCpu?: number;
  profile?: string;
  profileLabel?: string;
};
type Resources = {
  limit: Budget;
  reserved: Budget;
  active?: Budget;
  running: number;
  static: number;
  diskFreeBytes: number;
  diskTotalBytes?: number | null;
  diskReserveBytes: number;
  hostMemory?: { memTotalMiB: number | null; memAvailableMiB: number } | null;
};
type State = {
  job: Job | null;
  history: Job[];
  apps: App[];
  resources: Resources;
  configKey?: ConfigKey | null;
  retainedResources?: RetainedResource[];
  deployTokens?: { id: string; appId: string; createdAt: string; expiresAt: string; createdBy?: string }[];
  diagnostics?: DiagnosticsSnapshot | null;
  diagnosticPending?: boolean;
};
type Intent = { operation: 'install' | 'attach' | 'upgrade'; appId?: string };
type DrawerTab = 'overview' | 'logs' | 'config' | 'data';

const groups = ['办公效率', '知识管理', '内容运营', '开发工具', '其他'];

const labels: Record<string, string> = {
  install: '安装',
  upgrade: '更新',
  attach: '补录原版制品',
  rollback: '切换上一个版本',
  start: '启动',
  stop: '停止',
  uninstall: '卸载',
  'force-uninstall': '异常清理 / 强制卸载',
  'purge-retained': '销毁已保留数据',
  'backup-data': '备份文件数据',
  'restore-data': '恢复文件数据',
  'backup-db': '备份数据库',
  'restore-db': '恢复数据库',
  'backup-state': '备份完整状态',
  'restore-state': '恢复完整状态',
  'rollback-data': '恢复上一版本及数据',
  'rotate-config': '轮换运行配置',
  'update-resources': '调整容器配额',
};

const states: Record<string, string> = {
  UPLOADING: '上传中',
  AWAITING_CONFIG: '等待加密配置',
  QUEUED: '待执行',
  RUNNING: '运行中',
  NEEDS_ATTENTION: '待人工核对',
  FAILED: '失败',
  SUCCEEDED: '完成',
  CANCELLED: '取消',
  STOPPED: '已停止',
};

const formatLabels: Record<string, string> = {
  'plugin-zip-v2': 'Plugin ZIP 2.0（极简插件包）',
  'app-zip-v1': 'App ZIP 1.0（兼容包）',
  npkg3: '签名 NPKG3',
  npkg2: '签名 NPKG2',
};

const errorMessages: Record<string, string> = {
  INSTALLER_DISABLED: '安装引擎尚未启用，请先启动 installer 容器并在环境变量中开启 NP_INSTALLER_ENABLED=true。',
  INSTALLER_BUSY: '当前有安装或维护任务正在执行，请等待完成或取消后再试。',
  UNSIGNED_STATEFUL_NOT_APPROVED:
    '宿主机尚未开启免签名有状态插件权限：请在服务器执行 sudo bash infra/selfhost/scripts/enable-plugin-mode.sh --approve。',
  STATEFUL_CAPABILITY_CONFIRMATION_REQUIRED: '请先勾选上方的有状态能力（数据库 / 持久化存储）授权确认框后再上传。',
  APP_STORAGE_NOT_PROVISIONED:
    '宿主机尚未开启目录级自动存储，且未预分配配额卷：请执行 sudo bash infra/selfhost/scripts/enable-plugin-mode.sh --approve。',
  DB_PROVISIONING_DISABLED:
    '宿主机尚未启用独立 PostgreSQL 数据库自动分配：请执行 sudo bash infra/selfhost/scripts/enable-plugin-mode.sh --approve。',
  DB_PUBLIC_CONNECT_REQUIRES_REVIEW:
    '宿主机 PostgreSQL 仍存在 PUBLIC CONNECT 权限，已拒绝自动建库：请执行 sudo bash infra/selfhost/scripts/enable-plugin-mode.sh --approve。',
  DB_RESOURCE_EXISTS_REQUIRES_REVIEW:
    '目标应用的独立数据库已存在（可能来自早先卸载保留）：若需继承原数据，请在上传时勾选「复用已保留数据」；若需全新安装，请先在下方「已保留的数据资源」中彻底销毁。',
  NATIVE_V5_HOST_READINESS_REQUIRED:
    '宿主机策略尚未开启 enableNativeV5：请执行 sudo bash infra/selfhost/scripts/enable-plugin-mode.sh --approve。',
  RUNTIME_NOT_APPROVED: '宿主机未配置已批准的 Node.js 运行时镜像（runtimes.ailab-node22-v1）。',
  HEALTH_IDENTITY_FAILED:
    '应用容器健康或就绪检查未通过：请点击应用的「管理 → 运行日志」查看报错详情，并确认 /api/health 与 /api/ready 返回 status:"ok" 及身份字段。',
  LITE_CAPACITY_EXCEEDED:
    '已达到当前主机内存/CPU 软超配上限总计预算，可在单个应用的「管理 → 资源配额」适当调低闲置应用内存上限，或先停止闲置应用后重试。',
  HOST_MEMORY_LOW:
    '宿主机真实可用内存（MemAvailable）接近安全保护水位，无法安全启动新容器；请先停止闲置应用或勾选「冷备待机安装」。',
  HOST_DISK_LOW: '宿主机上传卷剩余磁盘空间不足（需满足最低预留空间）。',
  APP_OR_ROUTE_CONFLICT: '应用 ID、Slug 或访问路径与已安装应用冲突。若要升级，请点击该应用的「管理 → 上传更新」。',
  APP_CONFIG_INGRESS_DISABLED: '加密配置通道尚未就绪：请重启 installer 容器或检查宿主机配置。',
  APP_CONFIG_REQUIRED: '该应用声明了必填服务端运行配置，请填写完整后再提交。',
  APP_CONFIG_KEY_MISMATCH: '加密配置密钥已更新，请点击右上角「刷新」后重新提交。',
  APP_CONFIG_ENVELOPE_INVALID: '加密配置校验失败，请点击右上角「刷新」后重新填写并提交。',
  APP_ZIP_NON_LINUX_NATIVE_BINARY: '安装包包含非 Linux 原生二进制：请使用 ailab pack --docker 重新打包。',
  RESOURCE_LIMIT_INVALID: '容器配额超出宿主机允许范围（内存须为整数 MiB，CPU 须在允许区间内）。',
  PURGE_CONFIRMATION_REQUIRED: '请输入完全一致的应用 ID 确认销毁数据。',
  RETAINED_RESOURCE_NOT_FOUND: '未找到该应用的保留数据记录。',
  APP_STILL_INSTALLED: '请先卸载该应用后再销毁其保留数据。',
  DB_PURGE_FAILED: '销毁独立数据库失败，请检查 installer 容器日志。',
  APP_STORAGE_BLOCK_VOLUME_REQUIRES_OPERATOR: '该应用使用的是独立块设备配额卷，需由宿主机运维手动回收。',
  RESOURCE_COUNT_LIMIT: '已安装容器数量达到当前宿主机上限，请先卸载不再使用的应用或调高宿主机配置。',
  INSTALLER_SPEC_MISMATCH: '应用磁盘运行声明与目录记录存在漂移，可使用「强制卸载 / 异常清理」安全移除并重新安装。',
  CONTAINER_OWNERSHIP_MISMATCH: '未检测到对应的受管容器或容器已被外部改动，可使用「强制卸载 / 异常清理」安全清理残留。',
  ROUTE_NOT_CLOSED: '反向代理路由尚未完全关闭，可使用「强制卸载 / 异常清理」完成清理。',
  INTERRUPTED_RECONCILIATION_REQUIRED: '上次任务执行过程中 installer 服务重启中断，请点击「清理卡点并解锁」或对目标应用执行「强制卸载」。',
  INSTALLER_JOB_ACTIVELY_RUNNING: '当前任务正在执行中，请等待片刻后再操作。',
  DEPLOY_TOKEN_CAPABILITY_ESCALATION_BLOCKED:
    '限权发布令牌禁止静默新增高危能力（数据库 / 存储 / 身份 / AI 网关 / 轻数据 / 轻文件），请由管理员在后台手工上传并确认授权。',
  INSTALLER_EXECUTION_ERROR: '安装执行阶段发生异常，请检查宿主机 installer 容器日志排查具体原因。',
};

function formatInstallerError(code?: string): string {
  if (!code) return '';
  const mapped = errorMessages[code];
  return mapped ? `${mapped}（${code}）` : code;
}

const gib = (x: number) => (x / 1024 ** 3).toFixed(2) + ' GiB';

export default function InstallerPanel({
  catalogApps = [],
  onRefreshCatalog,
  onRegisterExternal,
  onEditApp,
  onToggleVisibility,
  onPrepareDelete,
  onRestoreArchive,
  onArchiveApp,
  onOpenLegacyConfig,
  onReleaseRoute,
}: InstallerPanelProps = {}) {
  const [data, setData] = useState<State | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [trusted, setTrusted] = useState(false);
  const [statefulApproved, setStatefulApproved] = useState(false);
  const [retainedMode, setRetainedMode] = useState<'reuse' | 'fresh'>('reuse');
  const [startMode, setStartMode] = useState<'auto' | 'stopped'>('auto');
  const [dragOver, setDragOver] = useState(false);
  const [progress, setProgress] = useState(0);
  const [intent, setIntent] = useState<Intent>({ operation: 'install' });
  const [showUpload, setShowUpload] = useState(false);

  const [drawerAppId, setDrawerAppId] = useState<string | null>(null);
  const [drawerTab, setDrawerTab] = useState<DrawerTab>('overview');
  const [resMem, setResMem] = useState('256');
  const [resCpu, setResCpu] = useState('0.25');
  const [issuedDeployToken, setIssuedDeployToken] = useState<{ appId: string; token: string; expiresAt: string } | null>(null);
  const [query, setQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('全部');
  const [typeFilter, setTypeFilter] = useState<'all' | 'plugin' | 'external'>('all');

  const running = useRef(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const [preview, setPreview] = useState<UploadPreview | null>(null);
  const [values, setValues] = useState<Record<string, string>>({});
  const [reading, setReading] = useState(false);
  const previewGeneration = useRef(0);

  const [rotationValues, setRotationValues] = useState<Record<string, string>>({});
  const [keepSecrets, setKeepSecrets] = useState(true);

  async function request(action?: string, input: object = {}, chunk?: { id: string; offset: number; body: Blob }) {
    const r = await fetch(
      '/api/installer',
      action
        ? {
            method: 'POST',
            headers: {
              'X-Installer-Action': action,
              ...(chunk
                ? {
                    'X-Upload-Id': chunk.id,
                    'X-Offset': String(chunk.offset),
                    'Content-Type': 'application/octet-stream',
                  }
                : { 'Content-Type': 'application/json' }),
            },
            body: chunk ? chunk.body : JSON.stringify(input),
          }
        : { cache: 'no-store' }
    );
    const j = await r.json();
    if (!r.ok) throw Error(j.error);
    return j;
  }

  async function refresh() {
    try {
      setData(await request());
      setError('');
    } catch (e) {
      setError((e as Error).message);
    }
  }

  useEffect(() => {
    void refresh();
    const t = setInterval(() => {
      if (!running.current) void refresh();
    }, 2500);
    return () => clearInterval(t);
  }, []);

  function choose(next: Intent, openDrawer = true) {
    previewGeneration.current++;
    setReading(false);
    setPreview(null);
    setValues({});
    setIntent(next);
    setFile(null);
    setTrusted(false);
    setStatefulApproved(false);
    setRetainedMode('reuse');
    setStartMode('auto');
    setDragOver(false);
    setProgress(0);
    setShowUpload(openDrawer);
    if (openDrawer) setDrawerAppId(null);
    if (inputRef.current) inputRef.current.value = '';
    setTimeout(() => inputRef.current?.focus(), 0);
  }

  async function selectFile(next: File | null) {
    const generation = ++previewGeneration.current;
    setFile(null);
    setPreview(null);
    setValues({});
    setTrusted(false);
    setStatefulApproved(false);
    setRetainedMode('reuse');
    setProgress(0);
    if (!next) return;
    setReading(true);
    setError('');
    try {
      const p = (await inspectUploadPreview(next)) as unknown as UploadPreview;
      if (generation === previewGeneration.current) {
        setPreview(p);
        setFile(next);
      }
    } catch (e) {
      if (generation === previewGeneration.current) {
        setError((e as Error).message || '安装包声明无法读取，请重新选择。');
      }
    } finally {
      if (generation === previewGeneration.current) setReading(false);
    }
  }

  const locked = ['UPLOADING', 'AWAITING_CONFIG', 'QUEUED', 'RUNNING', 'NEEDS_ATTENTION'].includes(
    data?.job?.status || ''
  );
  const uploadInProgress = data?.job?.status === 'UPLOADING';
  const actualIntent = uploadInProgress ? { operation: data?.job?.operation, appId: data?.job?.appId } : intent;
  const r = data?.resources;
  const uploadVisible = showUpload || uploadInProgress || intent.operation !== 'install';

  const hasConfigDeclarations = (preview?.declarations.length ?? 0) > 0;
  const needsStatefulConsent =
    Boolean(preview?.unsigned) &&
    actualIntent.operation !== 'attach' &&
    Boolean(preview?.capabilities.database || preview?.capabilities.storage);
  const matchedRetained =
    actualIntent.operation === 'install' && preview?.app?.id
      ? (data?.retainedResources ?? []).find((x) => x.appId === preview.app!.id) ?? null
      : null;

  async function upload() {
    if (!file || !trusted || reading || (needsStatefulConsent && !statefulApproved)) return;
    setBusy(true);
    running.current = true;
    setError('');
    try {
      const old = data?.job;
      if (
        old?.status === 'UPLOADING' &&
        (old.size !== file.size ||
          !confirm('确认选择的是原先上传的同一个文件？最终仍将重新验证包结构和文件完整性。'))
      ) {
        throw Error('请选择原文件继续，或取消未完成上传');
      }

      const j: Job =
        old?.status === 'UPLOADING' ? old : await request('begin', { size: file.size, ...intent });

      let offset = j.offset || 0;
      while (offset < file.size) {
        const body = file.slice(offset, offset + 4 * 1024 * 1024);
        const res = await request('chunk', {}, { id: j.id, offset, body });
        offset = res.offset;
        setProgress(offset / file.size);
      }

      const configDigest = preview?.digest ?? null;
      const needsConfig = Boolean(hasConfigDeclarations && configDigest && j.operation !== 'attach');
      const configEnvelope = needsConfig
        ? await encryptApplicationConfiguration(values, j.id, configDigest!, data?.configKey)
        : undefined;

      const approvedCapabilities = needsStatefulConsent
        ? {
            ...(preview?.capabilities.database ? { database: true } : {}),
            ...(preview?.capabilities.storage ? { storage: true } : {}),
          }
        : undefined;

      await request('submit', {
        id: j.id,
        trusted: true,
        ...(approvedCapabilities ? { approvedCapabilities } : {}),
        ...(configEnvelope ? { configEnvelope } : {}),
        ...(matchedRetained && retainedMode === 'reuse' ? { reuseRetainedData: true } : {}),
        ...(matchedRetained && retainedMode === 'fresh' ? { freshRetainedData: true } : {}),
        ...(j.operation === 'install' ? { startMode } : {}),
      });
      choose({ operation: 'install' }, false);
      await refresh();
      await onRefreshCatalog?.();
    } catch (e) {
      setError((e as Error).message);
      await refresh();
    } finally {
      running.current = false;
      setBusy(false);
    }
  }

  async function operation(action: string, input: object) {
    setBusy(true);
    setError('');
    try {
      await request(action, input);
      await refresh();
      await onRefreshCatalog?.();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function requestDiagnostics(appId: string) {
    setError('');
    try {
      await request('diagnostics', { appId });
      await refresh();
    } catch (e) {
      setError((e as Error).message);
    }
  }

  function openDrawer(appId: string, tab: DrawerTab = 'overview', pluginApp?: App) {
    setDrawerAppId(appId);
    setDrawerTab(tab);
    setKeepSecrets(true);
    if (pluginApp) {
      setRotationValues({ ...(pluginApp.publicConfig || {}) });
    } else {
      setRotationValues({});
    }
    if (tab === 'logs' && pluginApp) {
      void requestDiagnostics(appId);
    }
  }

  async function submitRotation(targetApp: App) {
    if (!data?.configKey) return;
    setBusy(true);
    running.current = true;
    setError('');
    let job: Job | undefined;
    try {
      job = await request('rotate-begin', { appId: targetApp.id });
      if (!job?.manifestDigest) throw Error('配置任务缺少绑定摘要');
      const configEnvelope = await encryptApplicationConfiguration(
        rotationValues,
        job.id,
        job.manifestDigest,
        data.configKey
      );
      await request('rotate-submit', {
        id: job.id,
        configEnvelope,
        keepExistingSecrets: keepSecrets,
      });
      setRotationValues({ ...(targetApp.publicConfig || {}) });
    } catch (e) {
      if (job) await request('rotate-cancel', { id: job.id }).catch(() => {});
      setError((e as Error).message);
    } finally {
      running.current = false;
      setBusy(false);
      await refresh();
    }
  }

  const submitDisabled =
    !file ||
    !trusted ||
    busy ||
    reading ||
    (locked && !uploadInProgress) ||
    !data ||
    (needsStatefulConsent && !statefulApproved) ||
    Boolean(
      hasConfigDeclarations &&
        actualIntent.operation !== 'attach' &&
        (!data?.configKey || preview?.declarations.some((c) => c.required && !values[c.name]?.trim()))
    );

  // Merge catalog metadata with live installer state
  const catalogById = new Map(catalogApps.map((c) => [c.id, c]));
  const installerApps = data?.apps || [];
  const installerById = new Map(installerApps.map((a) => [a.id, a]));
  const externalOrLegacyApps = catalogApps.filter((c) => !installerById.has(c.id) && !c.installer);

  const q = query.trim().toLowerCase();
  const matchesFilter = (name: string, id: string, desc: string, cat: string) =>
    (categoryFilter === '全部' || cat === categoryFilter) &&
    (!q || [name, id, desc].some((v) => v.toLowerCase().includes(q)));

  const filteredPlugins =
    typeFilter === 'external'
      ? []
      : installerApps.filter((a) => {
          const cat = catalogById.get(a.id)?.category || a.category || '其他';
          const desc = catalogById.get(a.id)?.description || a.description || '';
          return matchesFilter(a.name, a.id, desc, cat);
        });

  const filteredExternal =
    typeFilter === 'plugin'
      ? []
      : externalOrLegacyApps.filter((a) => matchesFilter(a.name, a.id, a.description || '', a.category || '其他'));

  const showActiveJob = Boolean(
    data?.job &&
      (['UPLOADING', 'AWAITING_CONFIG', 'QUEUED', 'RUNNING', 'NEEDS_ATTENTION', 'FAILED'].includes(data.job.status) ||
        Boolean(data.job.error))
  );

  const drawerPlugin = drawerAppId ? installerById.get(drawerAppId) ?? null : null;
  const drawerCatalog = drawerAppId ? catalogById.get(drawerAppId) ?? null : null;
  const drawerAdminPath = drawerCatalog?.adminPath || drawerPlugin?.adminPath || null;
  const drawerTabs: [DrawerTab, string][] = drawerPlugin
    ? [
        ['overview', '运行控制'],
        ['logs', '运行日志与资源'],
        ...(drawerPlugin.configuration?.length ? ([['config', '运行配置']] as [DrawerTab, string][]) : []),
        ...(drawerPlugin.database || drawerPlugin.storage ? ([['data', '备份与恢复']] as [DrawerTab, string][]) : []),
      ]
    : [];
  const activeDiag =
    drawerPlugin && data?.diagnostics?.appId === drawerPlugin.id ? data.diagnostics : null;

  useEffect(() => {
    if (drawerPlugin) {
      setResMem(String(drawerPlugin.memory));
      setResCpu(String(drawerPlugin.cpu));
    }
  }, [drawerPlugin?.id, drawerPlugin?.memory, drawerPlugin?.cpu]);

  return (
    <section className="panel section installer-section">
      <div className="sectionhead" style={{ flexWrap: 'wrap', gap: 12 }}>
        <div>
          <h2>应用管理</h2>
          <p>
            统一安装插件包（Plugin ZIP 2.0 / <code>ailab.json</code>）、直达应用后台、查看实时日志与管理保留数据。
          </p>
        </div>
        <div className="row-actions" style={{ flexWrap: 'wrap', gap: 8 }}>
          <button
            className="primary"
            disabled={busy || !data}
            onClick={() => {
              if (uploadVisible && !uploadInProgress) {
                choose({ operation: 'install' }, false);
              } else {
                choose({ operation: 'install' }, true);
              }
            }}
          >
            {uploadVisible && !uploadInProgress ? '收起上传面板' : '上传安装插件 (.zip)'}
          </button>
          {onRegisterExternal && (
            <button className="secondary" onClick={onRegisterExternal}>
              登记外部应用
            </button>
          )}
          <button
            className="secondary"
            onClick={() => {
              void refresh();
              void onRefreshCatalog?.();
            }}
          >
            刷新
          </button>
        </div>
      </div>

      {r && (
        <div
          className="release-block"
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            gap: '8px 20px',
            alignItems: 'center',
            padding: '12px 16px',
          }}
        >
          <span>
            <b>运行容器</b> {(r.active ?? r.reserved).containers}
            {r.limit.containers > 0 ? `/${r.limit.containers}` : '（数量不限）'} · 已装 {r.reserved.containers}
          </span>
          <span>
            <b>内存上限总计</b> {(r.active ?? r.reserved).memoryMiB}/{r.limit.memoryMiB} MiB
          </span>
          <span>
            <b>CPU 上限总计</b> {(r.active ?? r.reserved).cpu}/{r.limit.cpu}
          </span>
          {r.hostMemory && (
            <span>
              <b>宿主机可用内存</b> {r.hostMemory.memAvailableMiB} MiB
            </span>
          )}
          <span>
            <b>磁盘可用</b> {gib(r.diskFreeBytes)}
          </span>
          {r.limit.profileLabel && (
            <span className="pill">{r.limit.profileLabel}</span>
          )}
          {r.static > 0 && (
            <span>
              <b>静态应用</b> {r.static}
            </span>
          )}
        </div>
      )}

      {error && (
        <div className="alert error" role="alert">
          {formatInstallerError(error)}
        </div>
      )}

      {uploadVisible && (
        <div
          className="importbox installer-upload"
          style={dragOver ? { borderColor: 'var(--brand)', background: '#edf4ff' } : undefined}
          onDragOver={(e) => {
            e.preventDefault();
            if (!dragOver) setDragOver(true);
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragOver(false);
            if (busy || reading || (locked && !uploadInProgress) || !data) return;
            const dropped = e.dataTransfer.files?.[0] || null;
            if (dropped) void selectFile(dropped);
          }}
        >
          <div className="sectionhead">
            <h3>
              {labels[actualIntent.operation || 'install']}{' '}
              {actualIntent.appId && data?.apps.find((a) => a.id === actualIntent.appId)?.name}
            </h3>
            {!uploadInProgress && (
              <button className="secondary" onClick={() => choose({ operation: 'install' }, false)}>
                取消
              </button>
            )}
          </div>

          <p>
            {actualIntent.operation === 'attach'
              ? '上传与当前安装版本完全匹配的原始制品，不会重新安装。'
              : actualIntent.operation === 'upgrade'
                ? '上传更高版本的同一应用包；更新会短暂中断访问，若健康检查失败将自动恢复原版本。'
                : '开发者通过 ailab pack 打包标准 .zip 插件后，直接拖入或选择上传即可上线；所有包均在容器隔离沙箱内执行。'}
          </p>

          <input
            aria-label="选择 ZIP 或 NPKG 应用包"
            ref={inputRef}
            type="file"
            accept=".zip,.npkg"
            disabled={busy || reading || (locked && !uploadInProgress) || !data}
            onChange={(e) => void selectFile(e.target.files?.[0] || null)}
          />

          {preview?.app && (
            <div className="release-block">
              <h3>
                插件预览：{preview.app.name} <small>v{preview.app.version}</small>
              </h3>
              <p>
                格式：{formatLabels[preview.format] || preview.format} · 路径：<code>{preview.app.basePath}</code> ·
                {preview.app.kind === 'static'
                  ? ' 零内存静态应用（0 MiB / 共享 Nginx）'
                  : ` 配额：${preview.app.memoryMiB} MiB / ${preview.app.cpu} CPU`}
              </p>
              {preview.app.description && <p>{preview.app.description}</p>}
              <p>
                申请能力：
                {!preview.capabilities.database &&
                !preview.capabilities.storage &&
                !preview.capabilities.auth &&
                !preview.capabilities.ai &&
                !preview.capabilities.appData &&
                !preview.capabilities.appFiles
                  ? ' 无状态运行'
                  : [
                      preview.capabilities.database
                        ? ` 独立 PostgreSQL 数据库${preview.capabilities.dbMigrations ? `（含 ${preview.capabilities.dbMigrations} 条迁移）` : ''}`
                        : '',
                      preview.capabilities.storage
                        ? ` 持久化存储 /data（${preview.capabilities.storage.quotaMiB} MiB）`
                        : '',
                      preview.capabilities.auth ? ' 统一身份认证' : '',
                      preview.capabilities.ai ? ' 统一 AI 大模型网关' : '',
                      preview.capabilities.appData ? ' 隔离轻数据存储 (App Data)' : '',
                      preview.capabilities.appFiles ? ' 隔离轻文件存储 (App Files)' : '',
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                {preview.capabilities.spa ? ' · SPA 路由回退' : ''}
                {preview.capabilities.pwa ? ' · 启用 PWA' : ''}
              </p>
            </div>
          )}

          {matchedRetained && (
            <div className="alert warning">
              <b>检测到该应用存在之前卸载保留的数据资源</b>
              <p style={{ margin: '6px 0' }}>
                {matchedRetained.database ? `独立数据库 ${matchedRetained.database.database}` : ''}
                {matchedRetained.database && matchedRetained.storage ? ' · ' : ''}
                {matchedRetained.storage ? `持久存储目录 /data (${matchedRetained.storage.quotaMiB} MiB)` : ''}
              </p>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 8 }}>
                <label style={{ margin: 0 }}>
                  <input
                    type="radio"
                    name="retainedMode"
                    checked={retainedMode === 'reuse'}
                    onChange={() => setRetainedMode('reuse')}
                  />{' '}
                  复用已有历史数据直接恢复上线（推荐）
                </label>
                <label style={{ margin: 0 }}>
                  <input
                    type="radio"
                    name="retainedMode"
                    checked={retainedMode === 'fresh'}
                    onChange={() => setRetainedMode('fresh')}
                  />{' '}
                  清空上述历史数据并全新安装（自动清理旧库/旧文件，无需手动销毁）
                </label>
              </div>
            </div>
          )}

          {hasConfigDeclarations && actualIntent.operation !== 'attach' && (
            <div className="release-block">
              <h3>应用运行配置</h3>
              <p>填写应用声明的服务端配置，提交时自动加密传输，不写入插件包。</p>
              {!data?.configKey ? (
                <p>正在等待安装引擎（installer）就绪，请稍候点击右上角「刷新」或检查 installer 容器状态。</p>
              ) : (
                preview!.declarations.map((c) => {
                  const meta = preview!.configMeta[c.name];
                  return (
                    <label key={c.name}>
                      {meta?.label ? `${meta.label} (${c.name})` : c.name} {c.required ? '（必填）' : ''}
                      {meta?.description && <small style={{ display: 'block' }}>{meta.description}</small>}
                      <input
                        type={c.secret ? 'password' : 'text'}
                        autoComplete="off"
                        spellCheck={false}
                        maxLength={8192}
                        disabled={busy}
                        value={values[c.name] || ''}
                        onChange={(e) => setValues((v) => ({ ...v, [c.name]: e.target.value }))}
                      />
                    </label>
                  );
                })
              )}
            </div>
          )}

          {needsStatefulConsent && (
            <label>
              <input
                type="checkbox"
                checked={statefulApproved}
                onChange={(e) => setStatefulApproved(e.target.checked)}
              />{' '}
              我已确认授权此免签名插件使用
              {[
                preview?.capabilities.database ? '独立隔离 PostgreSQL 数据库' : '',
                preview?.capabilities.storage
                  ? `独立持久化存储目录 /data（${preview.capabilities.storage?.quotaMiB ?? 256} MiB）`
                  : '',
              ]
                .filter(Boolean)
                .join(' 和 ')}
              。
            </label>
          )}

          {actualIntent.operation === 'install' && preview?.app?.kind !== 'static' && (
            <label>
              <input
                type="checkbox"
                checked={startMode === 'stopped'}
                onChange={(e) => setStartMode(e.target.checked ? 'stopped' : 'auto')}
              />{' '}
              安装为冷备待机状态（暂不占用运行内存；不勾选时若宿主机内存已满也会自动冷备落盘）
            </label>
          )}

          <label>
            <input type="checkbox" checked={trusted} onChange={(e) => setTrusted(e.target.checked)} />{' '}
            我已确认应用来源并允许其在 OpenInfinite 隔离运行环境中执行。
          </label>

          {busy && <progress max={1} value={progress} style={{ width: '100%' }} />}

          <button className="primary" disabled={submitDisabled} onClick={() => void upload()}>
            {uploadInProgress ? '继续上传' : `上传并${labels[actualIntent.operation || 'install']}`}
          </button>
        </div>
      )}

      {showActiveJob && data?.job && (
        <div className="release-block" style={{ marginBottom: 14 }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
            <h3 style={{ margin: 0 }}>当前安装 / 运维任务</h3>
            {data.job.status === 'FAILED' && (
              <button
                className="secondary"
                disabled={busy}
                onClick={() => void operation('reset-job', { id: data.job?.id })}
              >
                关闭提示
              </button>
            )}
          </div>
          <p style={{ marginTop: 6 }}>
            <b>{labels[data.job.operation] || data.job.operation}</b> ·{' '}
            {states[data.job.status] || data.job.status} · {data.job.step || '等待'}
          </p>
          {uploadInProgress && (
            <>
              <p>
                {Math.round((data.job.offset || 0) / 1024 / 1024)} / {Math.ceil((data.job.size || 0) / 1024 / 1024)} MiB
              </p>
              <button
                className="secondary"
                disabled={busy}
                onClick={() => void operation('cancel', { id: data.job?.id })}
              >
                取消未完成上传
              </button>
            </>
          )}
          {data.job.status === 'AWAITING_CONFIG' && (
            <button
              className="secondary"
              disabled={busy}
              onClick={() =>
                void operation(data.job?.marketId ? 'reset-job' : 'rotate-cancel', { id: data.job?.id })
              }
            >
              取消待提交配置
            </button>
          )}
          {['NEEDS_ATTENTION', 'QUEUED'].includes(data.job.status) && (
            <button
              className="secondary"
              disabled={busy}
              onClick={() => {
                if (
                  confirm(
                    data.job?.status === 'NEEDS_ATTENTION'
                      ? '确认清理当前异常卡点任务并解锁平台操作？已受损的单个应用可在其管理抽屉中执行「强制卸载」。'
                      : '确认取消当前排队中的任务并解锁？'
                  )
                ) {
                  void operation('reset-job', { id: data.job?.id });
                }
              }}
            >
              {data.job.status === 'NEEDS_ATTENTION' ? '清理卡点并解锁' : '取消排队任务'}
            </button>
          )}
          {data.job.error && (
            <p role="alert">
              {formatInstallerError(data.job.error)}{' '}
              {data.job.status === 'NEEDS_ATTENTION'
                ? '需要运维核对资源后恢复；不会自动重试。'
                : data.job.step === 'RESTORED'
                  ? '已通过健康检查恢复原版本。'
                  : ''}
            </p>
          )}
        </div>
      )}

      <div className="toolbar" style={{ flexWrap: 'wrap', gap: 10 }}>
        <div className="search" style={{ flex: '1 1 220px' }}>
          <input
            placeholder="搜索应用名称、ID 或简介"
            aria-label="搜索应用"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        <select aria-label="按分类筛选" value={categoryFilter} onChange={(e) => setCategoryFilter(e.target.value)}>
          {['全部', ...groups].map((g) => (
            <option key={g} value={g}>
              {g}
            </option>
          ))}
        </select>
        {catalogApps.length > 0 && (
          <select
            aria-label="按接入类型筛选"
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value as 'all' | 'plugin' | 'external')}
          >
            <option value="all">全部类型</option>
            <option value="plugin">托管插件</option>
            <option value="external">外部 / 存量接入</option>
          </select>
        )}
      </div>

      {!filteredPlugins.length && !filteredExternal.length && (
        <p className="muted">暂无符合条件的应用，可点击上方「上传安装插件 (.zip)」或「登记外部应用」。</p>
      )}

      {filteredPlugins.map((a) => {
        const catApp = catalogById.get(a.id);
        const visible = catApp ? catApp.visible : Boolean(a.visible);
        const category = catApp?.category || a.category || '其他';
        const effectiveAdminPath = catApp?.adminPath || a.adminPath || null;
        const adminUrl =
          a.status === 'RUNNING' && effectiveAdminPath
            ? a.basePath + effectiveAdminPath
            : catApp
              ? adminEntry(catApp)
              : null;

        return (
          <div className="release-block" key={a.id} style={{ padding: '14px 16px' }}>
            <div className="app-row" style={{ flexWrap: 'wrap', gap: 12, padding: 0, border: 'none' }}>
              <div className="grow" style={{ minWidth: 220 }}>
                <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
                  <b>{a.name}</b>
                  <span className="pill">v{a.version}</span>
                  <span className="pill">{states[a.status] || a.status}</span>
                  <span className="pill">{visible ? '门户已发布' : '门户已隐藏'}</span>
                  <small className="muted">{category}</small>
                </div>
                <small style={{ display: 'block', marginTop: 4 }}>
                  {a.id} · <code>{a.basePath}/</code>
                  {a.database ? ' · 独立数据库' : ''}
                  {a.storage ? ` · /data ${a.storage.quotaMiB} MiB` : ''}
                  {a.auth ? ' · 统一 SSO' : ''}
                  {a.configuration?.length ? ` · ${a.configuration.length} 项配置` : ''}
                </small>
              </div>

              <div className="row-actions" style={{ flexWrap: 'wrap', gap: 8 }}>
                {a.status === 'RUNNING' && (
                  <a className="button secondary" href={a.basePath + '/'} target="_blank" rel="noreferrer">
                    访问应用
                  </a>
                )}
                {adminUrl && (
                  <a className="button primary" href={adminUrl} target="_blank" rel="noreferrer">
                    应用后台
                  </a>
                )}
                <button className="secondary" onClick={() => openDrawer(a.id, 'overview', a)}>
                  管理
                </button>
              </div>
            </div>
          </div>
        );
      })}

      {filteredExternal.map((a) => {
        const adminUrl = adminEntry(a);
        const badge = a.route || a.managed ? '存量路径接入' : '外部应用';

        return (
          <div className="release-block" key={a.id} style={{ padding: '14px 16px' }}>
            <div className="app-row" style={{ flexWrap: 'wrap', gap: 12, padding: 0, border: 'none' }}>
              <div className="grow" style={{ minWidth: 220 }}>
                <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
                  <b>{a.name}</b>
                  <span className="pill">v{a.version}</span>
                  <span className="pill">{badge}</span>
                  <span className="pill">{a.archived ? '已解绑' : a.visible ? '门户已发布' : '门户已隐藏'}</span>
                  <small className="muted">{a.category || '其他'}</small>
                </div>
                <small style={{ display: 'block', marginTop: 4 }}>
                  {a.id} ·{' '}
                  <a href={a.url} target="_blank" rel="noopener noreferrer">
                    {a.url}
                  </a>
                </small>
              </div>

              <div className="row-actions" style={{ flexWrap: 'wrap', gap: 8 }}>
                {!a.archived && (
                  <a className="button secondary" href={a.url} target="_blank" rel="noopener noreferrer">
                    访问应用
                  </a>
                )}
                {adminUrl && (
                  <a className="button primary" href={adminUrl} target="_blank" rel="noopener noreferrer">
                    应用后台
                  </a>
                )}
                <button className="secondary" onClick={() => openDrawer(a.id, 'overview')}>
                  管理
                </button>
              </div>
            </div>
          </div>
        );
      })}

      {(data?.retainedResources?.length ?? 0) > 0 && (
        <div className="release-block" style={{ marginTop: 18 }}>
          <h3>已保留的数据资源（卸载后安全留存）</h3>
          <p>
            重新上传同一插件包时可勾选「复用已保留数据」直接恢复原业务数据；若确认不再需要或希望全新空库安装，可在此彻底销毁。
          </p>
          {data!.retainedResources!.map((item) => (
            <div className="app-row" key={item.appId} style={{ flexWrap: 'wrap', gap: 12 }}>
              <div className="grow" style={{ minWidth: 220 }}>
                <b>{item.name}</b>
                <small>
                  {item.appId} · 卸载于 {new Date(item.uninstalledAt).toLocaleString('zh-CN', { hour12: false })}
                </small>
                <small>
                  {item.database ? `独立库 ${item.database.database}` : ''}
                  {item.database && item.storage ? ' · ' : ''}
                  {item.storage ? `/data 目录 (${item.storage.quotaMiB} MiB, ${item.storage.mode})` : ''}
                </small>
              </div>
              <div className="row-actions">
                <button
                  className="ghost danger"
                  disabled={busy || locked}
                  onClick={() => {
                    const typed = prompt(
                      `此操作将永久删除「${item.name}」保留的独立数据库与目录存储数据且不可恢复！\n请输入完整应用 ID 确认销毁：\n${item.appId}`
                    );
                    if (typed && typed.trim() === item.appId) {
                      void operation('purge-retained', { appId: item.appId, confirmAppId: item.appId });
                    }
                  }}
                >
                  彻底销毁数据
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      <details style={{ marginTop: 16 }}>
        <summary style={{ cursor: 'pointer', fontWeight: 600 }}>
          安装与运维任务历史（最近 {data?.history.length ?? 0} 条）
        </summary>
        {data?.history.length ? (
          <div className="table-scroll" style={{ marginTop: 10 }}>
            <table>
              <thead>
                <tr>
                  <th>操作</th>
                  <th>应用</th>
                  <th>状态</th>
                  <th>时间</th>
                </tr>
              </thead>
              <tbody>
                {data.history.map((j) => (
                  <tr key={j.id}>
                    <td>{labels[j.operation] || j.operation}</td>
                    <td>{j.appId || '—'}</td>
                    <td>
                      {states[j.status] || j.status}
                      {j.error && <small style={{ display: 'block' }}>{formatInstallerError(j.error)}</small>}
                    </td>
                    <td>{j.createdAt || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="muted" style={{ marginTop: 8 }}>
            暂无历史任务
          </p>
        )}
      </details>

      {drawerAppId && (drawerPlugin || drawerCatalog) && (
        <div className="drawer-backdrop" onClick={() => setDrawerAppId(null)}>
          <aside className="drawer" role="dialog" aria-modal="true" aria-label="应用管理抽屉" onClick={(e) => e.stopPropagation()}>
            <div className="drawer-head">
              <div>
                <h2 style={{ marginBottom: 4 }}>{drawerPlugin?.name || drawerCatalog?.name}</h2>
                <small>
                  {drawerAppId} · v{drawerPlugin?.version || drawerCatalog?.version}
                  {drawerPlugin ? ` · ${states[drawerPlugin.status] || drawerPlugin.status}` : ''}
                </small>
              </div>
              <button className="ghost" aria-label="关闭管理抽屉" onClick={() => setDrawerAppId(null)}>
                ✕
              </button>
            </div>

            {drawerPlugin && (
              <div className="drawer-tabs">
                {drawerTabs.map(([tabKey, tabLabel]) => (
                  <button
                    key={tabKey}
                    className={drawerTab === tabKey ? 'drawer-tab active' : 'drawer-tab'}
                    onClick={() => {
                      setDrawerTab(tabKey);
                      if (tabKey === 'logs') void requestDiagnostics(drawerPlugin.id);
                      if (tabKey === 'config') setRotationValues({ ...(drawerPlugin.publicConfig || {}) });
                    }}
                  >
                    {tabLabel}
                  </button>
                ))}
              </div>
            )}

            <div className="drawer-body">
              {drawerPlugin && drawerTab === 'overview' && (
                <>
                  <div className="release-block" style={{ margin: 0 }}>
                    <h3>快捷入口与门户控制</h3>
                    <div className="row-actions" style={{ marginTop: 10, gap: 8 }}>
                      {drawerPlugin.status === 'RUNNING' && (
                        <a
                          className="button secondary"
                          href={drawerPlugin.basePath + '/'}
                          target="_blank"
                          rel="noreferrer"
                        >
                          访问应用
                        </a>
                      )}
                      {drawerPlugin.status === 'RUNNING' && drawerAdminPath && (
                        <a
                          className="button primary"
                          href={drawerPlugin.basePath + drawerAdminPath}
                          target="_blank"
                          rel="noreferrer"
                        >
                          进入应用后台
                        </a>
                      )}
                      {drawerCatalog && onToggleVisibility && (
                        <button className="secondary" disabled={busy} onClick={() => onToggleVisibility(drawerCatalog)}>
                          {drawerCatalog.visible ? '从门户隐藏' : '发布到门户'}
                        </button>
                      )}
                      {drawerCatalog && onEditApp && (
                        <button className="secondary" disabled={busy} onClick={() => onEditApp(drawerCatalog)}>
                          编辑门户信息 / 后台路径
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="release-block" style={{ margin: 0 }}>
                    <h3>生命周期与版本管理</h3>
                    <p>
                      路径：<code>{drawerPlugin.basePath}/</code> · 配额：{drawerPlugin.memory} MiB /{' '}
                      {drawerPlugin.cpu} CPU
                      {drawerPlugin.previousVersion ? ` · 上一版本 v${drawerPlugin.previousVersion}` : ''}
                    </p>
                    <div className="row-actions" style={{ marginTop: 10, gap: 8 }}>
                      {['RUNNING', 'STOPPED'].includes(drawerPlugin.status) && (
                        <button
                          className="secondary"
                          disabled={busy || locked}
                          onClick={() =>
                            void operation('lifecycle', {
                              id: drawerPlugin.id,
                              operation: drawerPlugin.status === 'RUNNING' ? 'stop' : 'start',
                            })
                          }
                        >
                          {drawerPlugin.status === 'RUNNING' ? '停止容器' : '启动容器'}
                        </button>
                      )}
                      {drawerPlugin.status === 'RUNNING' &&
                        (!drawerPlugin.database || !!drawerPlugin.dbDataVersion) &&
                        (!drawerPlugin.storage || !!drawerPlugin.storage.dataVersion) && (
                          <>
                            <button
                              className="primary"
                              disabled={busy || locked}
                              onClick={() =>
                                choose(
                                  {
                                    operation: drawerPlugin.archivedRelease ? 'upgrade' : 'attach',
                                    appId: drawerPlugin.id,
                                  },
                                  true
                                )
                              }
                            >
                              {drawerPlugin.archivedRelease ? '上传更新包' : '补录原包'}
                            </button>
                            {drawerPlugin.previousVersion &&
                              (!drawerPlugin.database ||
                                drawerPlugin.dbRevision === drawerPlugin.previousDbRevision) && (
                                <button
                                  className="secondary"
                                  disabled={busy || locked}
                                  onClick={() => {
                                    if (confirm(`切换至 v${drawerPlugin.previousVersion}？访问会短暂中断。`)) {
                                      void operation('lifecycle', { id: drawerPlugin.id, operation: 'rollback' });
                                    }
                                  }}
                                >
                                  回滚至 v{drawerPlugin.previousVersion}
                                </button>
                              )}
                            {drawerPlugin.previousVersion && drawerPlugin.canRestorePreviousState && (
                              <button
                                className="secondary"
                                disabled={busy || locked}
                                onClick={() => {
                                  if (confirm(`恢复 v${drawerPlugin.previousVersion} 及其升级前数据？`)) {
                                    void operation('lifecycle', {
                                      id: drawerPlugin.id,
                                      operation: 'rollback-data',
                                      confirmDataRestore: true,
                                    });
                                  }
                                }}
                              >
                                恢复上一版本及数据
                              </button>
                            )}
                          </>
                        )}
                    </div>
                  </div>

                  {drawerPlugin.kind === 'native' && ['RUNNING', 'STOPPED'].includes(drawerPlugin.status) && (
                    <div className="release-block" style={{ margin: 0 }}>
                      <h3>在线调整容器配额（免重启）</h3>
                      <p>
                        当前生效：<b>{drawerPlugin.memory} MiB</b> / <b>{drawerPlugin.cpu} CPU</b>
                        {drawerPlugin.resourceOverride ? '（已覆写）' : '（插件默认声明）'}；宿主机单应用上限{' '}
                        {r?.limit.maxAppMemoryMiB ?? 512} MiB / {r?.limit.maxAppCpu ?? 1.0} CPU。
                      </p>
                      <form
                        className="row-actions"
                        style={{ marginTop: 10, gap: 8, alignItems: 'flex-end', flexWrap: 'wrap' }}
                        onSubmit={(e) => {
                          e.preventDefault();
                          const memory = Number.parseInt(resMem, 10);
                          const cpu = Number.parseFloat(resCpu);
                          void operation('update-resources', { id: drawerPlugin.id, memory, cpu });
                        }}
                      >
                        <label style={{ margin: 0 }}>
                          内存 (MiB)
                          <input
                            type="number"
                            min={128}
                            max={r?.limit.maxAppMemoryMiB ?? 512}
                            step={32}
                            required
                            value={resMem}
                            onChange={(e) => setResMem(e.target.value)}
                            style={{ width: 110 }}
                          />
                        </label>
                        <label style={{ margin: 0 }}>
                          CPU (核)
                          <input
                            type="number"
                            min={0.1}
                            max={r?.limit.maxAppCpu ?? 1.0}
                            step={0.05}
                            required
                            value={resCpu}
                            onChange={(e) => setResCpu(e.target.value)}
                            style={{ width: 100 }}
                          />
                        </label>
                        <button className="secondary" type="submit" disabled={busy || locked}>
                          应用配额
                        </button>
                      </form>
                    </div>
                  )}

                  <div className="release-block" style={{ margin: 0 }}>
                    <h3>CLI 推送部署 &amp; Agent 闭环 MCP（<code>ailab deploy</code> / <code>openinfinite-mcp</code>）</h3>
                    {(() => {
                      const activeTok = (data?.deployTokens ?? []).find((t) => t.appId === drawerPlugin.id);
                      const freshTok = issuedDeployToken?.appId === drawerPlugin.id ? issuedDeployToken : null;
                      const originUrl = typeof window !== 'undefined' ? window.location.origin : 'https://your-openinfinite-domain';
                      const mcpJson = freshTok
                        ? JSON.stringify(
                            {
                              mcpServers: {
                                openinfinite: {
                                  command: 'node',
                                  args: ['/path/to/ccvv-ailab/scripts/openinfinite-mcp.mjs'],
                                  env: {
                                    OPENINFINITE_SERVER: originUrl,
                                    OPENINFINITE_DEPLOY_TOKEN: freshTok.token,
                                  },
                                },
                              },
                            },
                            null,
                            2
                          )
                        : '';
                      return (
                        <>
                          <p>
                            生成单应用限权发布令牌后，本地 CLI 或 AI Coding Agent（Cursor / Claude Code / Antigravity）可闭环完成打包、自检、在线升级、健康探针与只读脱敏日志排错（严格限定当前应用，禁止静默新增权限）。
                          </p>
                          {activeTok && (
                            <small style={{ display: 'block', marginBottom: 8 }}>
                              当前已签发令牌 · 有效期至 {new Date(activeTok.expiresAt).toLocaleString('zh-CN', { hour12: false })}
                            </small>
                          )}
                          {freshTok && (
                            <div className="alert warning" style={{ marginBottom: 10 }}>
                              <b>请立即保存发布令牌（仅显示一次）：</b>
                              <pre style={{ marginTop: 6, whiteSpace: 'pre-wrap', wordBreak: 'break-all', fontSize: 12 }}>
                                {`# 推送部署 / 查看状态 / 拉取脱敏日志\nnode scripts/ailab.mjs deploy . --server ${originUrl} --token ${freshTok.token}\nnode scripts/ailab.mjs status --server ${originUrl} --token ${freshTok.token}\nnode scripts/ailab.mjs logs --server ${originUrl} --token ${freshTok.token}`}
                              </pre>
                              <b style={{ display: 'block', marginTop: 10 }}>Agent MCP 配置（粘贴到 Cursor / Claude Code / Antigravity）：</b>
                              <pre style={{ marginTop: 6, whiteSpace: 'pre-wrap', wordBreak: 'break-all', fontSize: 12 }}>
                                {mcpJson}
                              </pre>
                              <div className="row-actions" style={{ gap: 8, marginTop: 8 }}>
                                <button
                                  className="secondary"
                                  type="button"
                                  onClick={() => {
                                    void navigator.clipboard?.writeText(mcpJson);
                                  }}
                                >
                                  复制 MCP JSON
                                </button>
                                <button className="secondary" type="button" onClick={() => setIssuedDeployToken(null)}>
                                  我已保存，隐藏
                                </button>
                              </div>
                            </div>
                          )}
                          <div className="row-actions" style={{ gap: 8 }}>
                            <button
                              className="secondary"
                              disabled={busy}
                              onClick={async () => {
                                setBusy(true);
                                setError('');
                                try {
                                  const res = await request('deploy-token-create', { appId: drawerPlugin.id, ttlDays: 30 });
                                  setIssuedDeployToken({ appId: drawerPlugin.id, token: res.token, expiresAt: res.expiresAt });
                                  await refresh();
                                } catch (e) {
                                  setError((e as Error).message);
                                } finally {
                                  setBusy(false);
                                }
                              }}
                            >
                              {activeTok ? '轮换发布令牌' : '生成发布令牌（30天）'}
                            </button>
                            {activeTok && (
                              <button
                                className="ghost danger"
                                disabled={busy}
                                onClick={async () => {
                                  if (!confirm('确认吊销该应用的 CLI 发布令牌？')) return;
                                  setIssuedDeployToken(null);
                                  await operation('deploy-token-revoke', { appId: drawerPlugin.id });
                                }}
                              >
                                吊销令牌
                              </button>
                            )}
                          </div>
                        </>
                      );
                    })()}
                  </div>

                  <div className="release-block" style={{ margin: 0 }}>
                    <h3>{['RUNNING', 'STOPPED'].includes(drawerPlugin.status) ? '卸载插件' : '异常清理 / 强制卸载'}</h3>
                    <p>
                      {!['RUNNING', 'STOPPED'].includes(drawerPlugin.status)
                        ? `当前应用处于「${states[drawerPlugin.status] || drawerPlugin.status}」状态。强制卸载会自动跳过丢失的容器/路由并安全清理残留记录，不再锁死。`
                        : drawerPlugin.database
                          ? '卸载将停止并移除容器、路由和目录记录；可选择保留独立 PostgreSQL 数据库以备复用，或直接彻底清理。'
                          : drawerPlugin.storage
                            ? '卸载将停止并移除容器、路由与目录记录；可选择保留 /data 持久化目录或直接彻底清理。'
                            : '卸载将停止并彻底删除容器、路由、发行制品与目录记录。'}
                    </p>
                    <div className="row-actions" style={{ gap: 8, flexWrap: 'wrap' }}>
                      {['RUNNING', 'STOPPED'].includes(drawerPlugin.status) && !locked && (
                        <button
                          className="ghost danger"
                          disabled={busy}
                          onClick={() => {
                            if (drawerPlugin.database) {
                              if (
                                confirm(
                                  `确认卸载「${drawerPlugin.name}」的容器、路由和目录记录？\n独立 PostgreSQL 数据库将安全保留，可在「已保留的数据资源」中复用或销毁。`
                                )
                              ) {
                                setDrawerAppId(null);
                                void operation('lifecycle', {
                                  id: drawerPlugin.id,
                                  operation: 'uninstall',
                                  confirmDatabaseRetain: true,
                                });
                              }
                            } else if (confirm(`确认卸载「${drawerPlugin.name}」？`)) {
                              setDrawerAppId(null);
                              void operation('lifecycle', { id: drawerPlugin.id, operation: 'uninstall' });
                            }
                          }}
                        >
                          卸载插件{drawerPlugin.database || drawerPlugin.storage ? '（保留数据）' : ''}
                        </button>
                      )}
                      <button
                        className="secondary danger"
                        disabled={busy || (data?.job?.status === 'RUNNING' && data.job.appId !== drawerPlugin.id)}
                        onClick={() => {
                          const hasState = Boolean(drawerPlugin.database || drawerPlugin.storage);
                          const msg = hasState
                            ? `确认强制卸载「${drawerPlugin.name}」并保留其数据库/文件数据？\n（会自动清理异常卡点、残留容器与路由）`
                            : `确认强制卸载「${drawerPlugin.name}」？\n（会自动清理异常卡点、残留容器与路由）`;
                          if (confirm(msg)) {
                            setDrawerAppId(null);
                            void operation('force-uninstall', {
                              id: drawerPlugin.id,
                              purgeData: false,
                            });
                          }
                        }}
                      >
                        强制卸载{drawerPlugin.database || drawerPlugin.storage ? '（保留数据）' : ''}
                      </button>
                      {(drawerPlugin.database || drawerPlugin.storage) && (
                        <button
                          className="ghost danger"
                          disabled={busy || (data?.job?.status === 'RUNNING' && data.job.appId !== drawerPlugin.id)}
                          onClick={() => {
                            if (
                              confirm(
                                `高危操作：确认彻底卸载「${drawerPlugin.name}」并同步永久删除其独立数据库与 /data 持久化文件？此操作不可恢复。`
                              )
                            ) {
                              setDrawerAppId(null);
                              void operation('force-uninstall', {
                                id: drawerPlugin.id,
                                purgeData: true,
                              });
                            }
                          }}
                        >
                          彻底卸载并清空数据
                        </button>
                      )}
                    </div>
                  </div>
                </>
              )}

              {drawerPlugin && drawerTab === 'logs' && (
                <>
                  <div className="sectionhead" style={{ marginBottom: 0 }}>
                    <div>
                      <h3>实时资源与容器日志（最近 200 行 · 自动脱敏）</h3>
                      <small>
                        {activeDiag
                          ? `采集时间：${new Date(activeDiag.collectedAt).toLocaleString('zh-CN', { hour12: false })}`
                          : data?.diagnosticPending
                            ? '正在向宿主机采集实时日志…'
                            : '点击右侧按钮采集实时状态与日志'}
                      </small>
                    </div>
                    <button
                      className="secondary"
                      disabled={Boolean(data?.diagnosticPending)}
                      onClick={() => void requestDiagnostics(drawerPlugin.id)}
                    >
                      {data?.diagnosticPending ? '采集中…' : '刷新日志'}
                    </button>
                  </div>

                  {activeDiag && (
                    <>
                      <div className="diag-grid">
                        <div className="diag-card">
                          <small>容器状态</small>
                          <b>{activeDiag.containerStatus}</b>
                        </div>
                        <div className="diag-card">
                          <small>CPU 占用</small>
                          <b>{activeDiag.stats?.cpuPercent ?? '—'}</b>
                        </div>
                        <div className="diag-card">
                          <small>内存占用</small>
                          <b>{activeDiag.stats?.memUsage ?? '—'}</b>
                        </div>
                        <div className="diag-card">
                          <small>重启次数</small>
                          <b>{activeDiag.restartCount}</b>
                        </div>
                      </div>
                      <pre className="log-viewer">{activeDiag.logs}</pre>
                    </>
                  )}
                </>
              )}

              {drawerPlugin && drawerTab === 'config' && drawerPlugin.configuration && (
                <div className="release-block" style={{ margin: 0 }}>
                  <h3>增量更新运行配置</h3>
                  <p>
                    非敏感配置已回显当前值；敏感密钥项留空时自动沿用原密钥，填写新值即覆盖。提交后经浏览器端公钥加密传输并平滑重启生效。
                  </p>
                  <label>
                    <input
                      type="checkbox"
                      checked={keepSecrets}
                      onChange={(e) => setKeepSecrets(e.target.checked)}
                    />{' '}
                    未填写的敏感配置沿用原密钥（推荐）
                  </label>
                  {drawerPlugin.configuration.map((c) => {
                    const alreadySet = drawerPlugin.configuredKeys?.includes(c.name);
                    return (
                      <label key={c.name}>
                        {c.name} {c.required ? '（必填）' : ''}
                        {c.secret && alreadySet && <small> · 已配置原密钥</small>}
                        <input
                          type={c.secret ? 'password' : 'text'}
                          autoComplete="off"
                          spellCheck={false}
                          maxLength={8192}
                          disabled={busy}
                          placeholder={
                            c.secret && alreadySet && keepSecrets
                              ? '留空沿用原密钥，输入新值即覆盖'
                              : c.secret
                                ? '输入新密钥'
                                : '输入配置值'
                          }
                          value={rotationValues[c.name] || ''}
                          onChange={(e) => setRotationValues((v) => ({ ...v, [c.name]: e.target.value }))}
                        />
                      </label>
                    );
                  })}
                  <button
                    className="primary"
                    disabled={
                      busy ||
                      locked ||
                      !drawerPlugin.archivedRelease ||
                      !data?.configKey ||
                      drawerPlugin.configuration.some((c) => {
                        if (!c.required) return false;
                        if (rotationValues[c.name]?.trim()) return false;
                        return !(c.secret && keepSecrets && drawerPlugin.configuredKeys?.includes(c.name));
                      })
                    }
                    onClick={() => void submitRotation(drawerPlugin)}
                  >
                    加密提交并生效
                  </button>
                </div>
              )}

              {drawerPlugin && drawerTab === 'data' && (
                <div className="release-block" style={{ margin: 0 }}>
                  <h3>备份与恢复（需先停止容器）</h3>
                  <p>
                    {drawerPlugin.status === 'STOPPED'
                      ? '当前容器已停止，可执行一致性快照备份或恢复。'
                      : '请先在「运行控制」停止容器，再执行数据快照备份或恢复操作。'}
                  </p>
                  {drawerPlugin.stateSnapshot && (
                    <p>
                      最近完整状态备份：{drawerPlugin.stateSnapshot.createdAt}（
                      {Math.ceil(drawerPlugin.stateSnapshot.bytes / 1024 / 1024)} MiB）
                    </p>
                  )}
                  {drawerPlugin.databaseSnapshot && (
                    <p>
                      最近数据库备份：{drawerPlugin.databaseSnapshot.createdAt}（
                      {Math.ceil(drawerPlugin.databaseSnapshot.bytes / 1024 / 1024)} MiB）
                    </p>
                  )}
                  {drawerPlugin.storageSnapshot && (
                    <p>
                      最近文件备份：{drawerPlugin.storageSnapshot.createdAt}（
                      {Math.ceil(drawerPlugin.storageSnapshot.bytes / 1024 / 1024)} MiB）
                    </p>
                  )}
                  <div className="row-actions" style={{ marginTop: 10, gap: 8 }}>
                    {drawerPlugin.database && drawerPlugin.storage && (
                      <>
                        <button
                          className="secondary"
                          disabled={busy || locked || drawerPlugin.status !== 'STOPPED'}
                          onClick={() => void operation('lifecycle', { id: drawerPlugin.id, operation: 'backup-state' })}
                        >
                          备份完整状态
                        </button>
                        {drawerPlugin.stateSnapshot && (
                          <button
                            className="secondary"
                            disabled={busy || locked || drawerPlugin.status !== 'STOPPED'}
                            onClick={() => {
                              if (confirm('恢复数据库和文件的同一时点备份？')) {
                                void operation('lifecycle', {
                                  id: drawerPlugin.id,
                                  operation: 'restore-state',
                                  confirmDataRestore: true,
                                });
                              }
                            }}
                          >
                            恢复完整状态
                          </button>
                        )}
                      </>
                    )}
                    {drawerPlugin.database && !drawerPlugin.storage && (
                      <>
                        <button
                          className="secondary"
                          disabled={busy || locked || drawerPlugin.status !== 'STOPPED'}
                          onClick={() => void operation('lifecycle', { id: drawerPlugin.id, operation: 'backup-db' })}
                        >
                          备份数据库
                        </button>
                        {drawerPlugin.databaseSnapshot && (
                          <button
                            className="secondary"
                            disabled={busy || locked || drawerPlugin.status !== 'STOPPED'}
                            onClick={() => {
                              if (confirm('恢复最近数据库备份？')) {
                                void operation('lifecycle', {
                                  id: drawerPlugin.id,
                                  operation: 'restore-db',
                                  confirmDataRestore: true,
                                });
                              }
                            }}
                          >
                            恢复数据库
                          </button>
                        )}
                      </>
                    )}
                    {drawerPlugin.storage && !drawerPlugin.database && (
                      <>
                        <button
                          className="secondary"
                          disabled={busy || locked || drawerPlugin.status !== 'STOPPED'}
                          onClick={() => void operation('lifecycle', { id: drawerPlugin.id, operation: 'backup-data' })}
                        >
                          备份文件
                        </button>
                        {drawerPlugin.storageSnapshot && (
                          <button
                            className="secondary"
                            disabled={busy || locked || drawerPlugin.status !== 'STOPPED'}
                            onClick={() => {
                              if (confirm('恢复最近文件备份？')) {
                                void operation('lifecycle', {
                                  id: drawerPlugin.id,
                                  operation: 'restore-data',
                                  confirmDataRestore: true,
                                });
                              }
                            }}
                          >
                            恢复文件
                          </button>
                        )}
                      </>
                    )}
                  </div>
                </div>
              )}

              {!drawerPlugin && drawerCatalog && (
                <>
                  <div className="release-block" style={{ margin: 0 }}>
                    <h3>入口与门户信息</h3>
                    <p>
                      访问地址：
                      <a href={drawerCatalog.url} target="_blank" rel="noopener noreferrer">
                        {drawerCatalog.url}
                      </a>
                    </p>
                    <div className="row-actions" style={{ marginTop: 10, gap: 8 }}>
                      {!drawerCatalog.archived && (
                        <a
                          className="button secondary"
                          href={drawerCatalog.url}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          访问应用
                        </a>
                      )}
                      {adminEntry(drawerCatalog) && (
                        <a
                          className="button primary"
                          href={adminEntry(drawerCatalog) ?? undefined}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          进入应用后台
                        </a>
                      )}
                      {onEditApp && (
                        <button className="secondary" disabled={busy} onClick={() => onEditApp(drawerCatalog)}>
                          编辑信息 / 后台路径
                        </button>
                      )}
                      {drawerCatalog.archived
                        ? onRestoreArchive && (
                            <button
                              className="secondary"
                              disabled={busy}
                              onClick={() => onRestoreArchive(drawerCatalog)}
                            >
                              恢复入口
                            </button>
                          )
                        : onToggleVisibility && (
                            <button
                              className="secondary"
                              disabled={busy}
                              onClick={() => onToggleVisibility(drawerCatalog)}
                            >
                              {drawerCatalog.visible ? '从门户隐藏' : '发布到门户'}
                            </button>
                          )}
                    </div>
                  </div>

                  <div className="release-block" style={{ margin: 0 }}>
                    <h3>维护与清理</h3>
                    <div className="row-actions" style={{ marginTop: 8, gap: 8 }}>
                      {drawerCatalog.route && onReleaseRoute && (
                        <button className="secondary" disabled={busy} onClick={() => onReleaseRoute(drawerCatalog)}>
                          释放旧路由记录 ({drawerCatalog.route.basePath})
                        </button>
                      )}
                      {drawerCatalog.releases.length > 0 && onOpenLegacyConfig && (
                        <button className="secondary" disabled={busy} onClick={() => onOpenLegacyConfig(drawerCatalog)}>
                          旧版平台配置
                        </button>
                      )}
                      {!drawerCatalog.archived && onArchiveApp && (
                        <button className="secondary" disabled={busy} onClick={() => onArchiveApp(drawerCatalog)}>
                          解绑门户入口
                        </button>
                      )}
                      {onPrepareDelete && (
                        <button
                          className="ghost danger"
                          disabled={busy}
                          onClick={() => {
                            setDrawerAppId(null);
                            onPrepareDelete(drawerCatalog);
                          }}
                        >
                          永久删除记录
                        </button>
                      )}
                    </div>
                  </div>
                </>
              )}
            </div>
          </aside>
        </div>
      )}
    </section>
  );
}
