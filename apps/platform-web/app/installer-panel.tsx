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
  installer?: { kind: string; adminPath?: string | null; basePath?: string };
  managed?: { status: string; basePath: string; image: string; memory: number; cpu: number };
  route?: { basePath: string; service: string; origin: string; version: string; healthPath: string; status: string };
  id: string;
  name: string;
  description: string;
  category: string;
  url: string;
  version: string;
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
    basePath: string;
    memoryMiB: number;
    cpu: number;
  } | null;
  capabilities: {
    database: boolean;
    dbMigrations: number;
    storage: { quotaMiB: number; cache: boolean } | null;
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
};

type Budget = { containers: number; memoryMiB: number; cpu: number };
type Resources = {
  limit: Budget;
  reserved: Budget;
  running: number;
  static: number;
  diskFreeBytes: number;
  diskReserveBytes: number;
};
type State = {
  job: Job | null;
  history: Job[];
  apps: App[];
  resources: Resources;
  configKey?: ConfigKey | null;
};
type Intent = { operation: 'install' | 'attach' | 'upgrade'; appId?: string };

const groups = ['办公效率', '知识管理', '内容运营', '开发工具', '其他'];

const labels: Record<string, string> = {
  install: '安装',
  upgrade: '更新',
  attach: '补录原版制品',
  rollback: '切换上一个版本',
  start: '启动',
  stop: '停止',
  uninstall: '卸载',
  'backup-data': '备份文件数据',
  'restore-data': '恢复文件数据',
  'backup-db': '备份数据库',
  'restore-db': '恢复数据库',
  'backup-state': '备份完整状态',
  'restore-state': '恢复完整状态',
  'rollback-data': '恢复上一版本及数据',
  'rotate-config': '轮换运行配置',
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
    '宿主机尚未开启免签名有状态插件权限：请在服务器执行 sudo bash infra/selfhost/scripts/enable-plugin-mode.sh --approve（或在 installer-trust.json 中启用 allowAdminUnsignedStateful）。',
  STATEFUL_CAPABILITY_CONFIRMATION_REQUIRED: '请先勾选上方的有状态能力（数据库 / 持久化存储）授权确认框后再上传。',
  APP_STORAGE_NOT_PROVISIONED:
    '宿主机尚未开启目录级自动存储，且未预分配配额卷：请执行 sudo bash infra/selfhost/scripts/enable-plugin-mode.sh --approve，或运行 scripts/provision-app-storage.mjs。',
  DB_PROVISIONING_DISABLED:
    '宿主机尚未启用独立 PostgreSQL 数据库自动分配：请执行 sudo bash infra/selfhost/scripts/enable-plugin-mode.sh --approve。',
  DB_PUBLIC_CONNECT_REQUIRES_REVIEW:
    '宿主机 PostgreSQL 仍存在 PUBLIC CONNECT 权限，已拒绝自动建库：请执行 sudo bash infra/selfhost/scripts/enable-plugin-mode.sh --approve 收紧默认库权限。',
  DB_RESOURCE_EXISTS_REQUIRES_REVIEW:
    '目标应用的独立数据库或角色已存在于 PostgreSQL 中（可能来自早先未清理的安装）：请运维核对数据库状态后再试。',
  NATIVE_V5_HOST_READINESS_REQUIRED:
    '宿主机策略尚未开启 enableNativeV5：请执行 sudo bash infra/selfhost/scripts/enable-plugin-mode.sh --approve。',
  RUNTIME_NOT_APPROVED:
    '宿主机未配置已批准的 Node.js 运行时镜像（runtimes.ailab-node22-v1），请检查 runtime/policy/installer-trust.json。',
  HEALTH_IDENTITY_FAILED:
    '应用容器启动后健康检查或就绪检查（/api/health 或 /api/ready）未通过：请确认接口返回 HTTP 200 且 JSON 包含 status:"ok"、appId、version、basePath，并检查容器日志。',
  LITE_CAPACITY_EXCEEDED: '已达到当前主机 Lite 容量预算上限（容器数、内存或 CPU 配额不足），请先停止或卸载闲置应用。',
  HOST_MEMORY_LOW: '宿主机可用内存不足，无法安全启动新容器。',
  HOST_DISK_LOW: '宿主机上传卷剩余磁盘空间不足（需满足最低预留空间）。',
  APP_OR_ROUTE_CONFLICT: '应用 ID、Slug 或访问路径（/apps/<slug>）与已安装应用冲突。若要更新已有应用，请点击该应用的「上传更新」。',
  APP_CONFIG_INGRESS_DISABLED: '加密配置通道尚未就绪：请重启 installer 容器或检查宿主机配置。',
  APP_CONFIG_REQUIRED: '该应用声明了必填服务端运行配置，请填写完整后再提交。',
  APP_CONFIG_KEY_MISMATCH: '加密配置密钥已更新，请点击右上角「刷新」后重新提交。',
  APP_CONFIG_ENVELOPE_INVALID: '加密配置校验失败，请点击右上角「刷新」后重新填写并提交。',
  APP_ZIP_NON_LINUX_NATIVE_BINARY:
    '安装包包含非 Linux 原生二进制（如 macOS/Windows 编译产物）：请开发者使用 ailab pack --docker 重新打包。',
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
  const [progress, setProgress] = useState(0);
  const [intent, setIntent] = useState<Intent>({ operation: 'install' });
  const [showUpload, setShowUpload] = useState(false);
  const [expandedAppId, setExpandedAppId] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('全部');
  const [typeFilter, setTypeFilter] = useState<'all' | 'plugin' | 'external'>('all');

  const running = useRef(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const [preview, setPreview] = useState<UploadPreview | null>(null);
  const [values, setValues] = useState<Record<string, string>>({});
  const [reading, setReading] = useState(false);
  const previewGeneration = useRef(0);

  const [rotation, setRotation] = useState<App | null>(null);
  const [rotationValues, setRotationValues] = useState<Record<string, string>>({});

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
    }, 3000);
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
    setProgress(0);
    setShowUpload(openDrawer);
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
      });
      choose({ operation: 'install' }, false);
      await refresh();
      await onRefreshCatalog?.();
    } catch (e) {
      setValues({});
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

  async function rotate() {
    if (!rotation || !data?.configKey) return;
    setBusy(true);
    running.current = true;
    setError('');
    let job: Job | undefined;
    try {
      job = await request('rotate-begin', { appId: rotation.id });
      if (!job?.manifestDigest) throw Error('配置任务缺少绑定摘要');
      const configEnvelope = await encryptApplicationConfiguration(
        rotationValues,
        job.id,
        job.manifestDigest,
        data.configKey
      );
      await request('rotate-submit', { id: job.id, configEnvelope });
      setRotation(null);
    } catch (e) {
      if (job) await request('rotate-cancel', { id: job.id }).catch(() => {});
      setError((e as Error).message);
    } finally {
      setRotationValues({});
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
  const installerIds = new Set(installerApps.map((a) => a.id));
  const externalOrLegacyApps = catalogApps.filter((c) => !installerIds.has(c.id) && !c.installer);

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

  return (
    <section className="panel section installer-section">
      <div className="sectionhead" style={{ flexWrap: 'wrap', gap: 12 }}>
        <div>
          <h2>应用管理</h2>
          <p>统一安装插件包（Plugin ZIP 2.0 / <code>ailab.json</code>）、控制门户发布、运行状态与外部应用接入。</p>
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
            <b>动态容器</b> {r.reserved.containers}/{r.limit.containers}（运行中 {r.running}）
          </span>
          <span>
            <b>内存配额</b> {r.reserved.memoryMiB}/{r.limit.memoryMiB} MiB
          </span>
          <span>
            <b>CPU 配额</b> {r.reserved.cpu}/{r.limit.cpu}
          </span>
          <span>
            <b>磁盘可用</b> {gib(r.diskFreeBytes)}
          </span>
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
        <div className="importbox installer-upload">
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
                配额：{preview.app.memoryMiB} MiB / {preview.app.cpu} CPU
              </p>
              {preview.app.description && <p>{preview.app.description}</p>}
              <p>
                申请能力：
                {!preview.capabilities.database && !preview.capabilities.storage
                  ? ' 无状态运行'
                  : [
                      preview.capabilities.database
                        ? ` 独立 PostgreSQL 数据库${preview.capabilities.dbMigrations ? `（含 ${preview.capabilities.dbMigrations} 条迁移）` : ''}`
                        : '',
                      preview.capabilities.storage
                        ? ` 持久化存储 /data（${preview.capabilities.storage.quotaMiB} MiB）`
                        : '',
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                {preview.capabilities.pwa ? ' · 启用 PWA' : ''}
              </p>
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

          <label>
            <input type="checkbox" checked={trusted} onChange={(e) => setTrusted(e.target.checked)} />{' '}
            我已确认应用来源并允许其在 AILAB 隔离运行环境中执行。
          </label>

          {busy && <progress max={1} value={progress} style={{ width: '100%' }} />}

          <button className="primary" disabled={submitDisabled} onClick={() => void upload()}>
            {uploadInProgress ? '继续上传' : `上传并${labels[actualIntent.operation || 'install']}`}
          </button>
        </div>
      )}

      {showActiveJob && data?.job && (
        <div className="release-block">
          <h3>当前安装 / 运维任务</h3>
          <p>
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
          {data.job.status === 'AWAITING_CONFIG' && !data.job.marketId && (
            <button
              className="secondary"
              disabled={busy}
              onClick={() => void operation('rotate-cancel', { id: data.job?.id })}
            >
              取消待提交配置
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

      {rotation && (
        <div className="release-block">
          <h3>轮换 {rotation.name} 的运行配置</h3>
          <p>重新填写所有必填项。未填写的可选配置将移除；运行中的应用会短暂停止并在健康检查失败时恢复原配置。</p>
          {rotation.configuration?.map((c) => (
            <label key={c.name}>
              {c.name} {c.required ? '（必填）' : ''}
              <input
                type={c.secret ? 'password' : 'text'}
                autoComplete="off"
                spellCheck={false}
                maxLength={8192}
                disabled={busy}
                value={rotationValues[c.name] || ''}
                onChange={(e) => setRotationValues((v) => ({ ...v, [c.name]: e.target.value }))}
              />
            </label>
          ))}
          <div className="row-actions" style={{ gap: 8 }}>
            <button
              className="primary"
              disabled={
                busy ||
                locked ||
                !data?.configKey ||
                !!rotation.configuration?.some((c) => c.required && !rotationValues[c.name]?.trim())
              }
              onClick={() => void rotate()}
            >
              加密提交并轮换
            </button>
            <button
              className="secondary"
              disabled={busy}
              onClick={() => {
                setRotation(null);
                setRotationValues({});
              }}
            >
              取消
            </button>
          </div>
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
        const adminUrl =
          a.status === 'RUNNING' && a.adminPath
            ? a.basePath + a.adminPath
            : catApp
              ? adminEntry(catApp)
              : null;
        const expanded = expandedAppId === a.id;

        return (
          <div className="release-block" key={a.id} style={{ padding: '14px 16px' }}>
            <div className="app-row" style={{ flexWrap: 'wrap', gap: 12, padding: 0, border: 'none' }}>
              <div className="grow" style={{ minWidth: 240 }}>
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
                  {a.storage ? ` · 持久存储 ${a.storage.quotaMiB} MiB` : ''}
                  {a.configuration?.length ? ` · ${a.configuration.length} 项加密配置` : ''}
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
                    管理应用
                  </a>
                )}
                {catApp && onToggleVisibility && (
                  <button className="secondary" disabled={busy} onClick={() => onToggleVisibility(catApp)}>
                    {visible ? '隐藏' : '发布'}
                  </button>
                )}
                {['RUNNING', 'STOPPED'].includes(a.status) && (
                  <button
                    className="secondary"
                    disabled={busy || locked}
                    onClick={() =>
                      void operation('lifecycle', { id: a.id, operation: a.status === 'RUNNING' ? 'stop' : 'start' })
                    }
                  >
                    {a.status === 'RUNNING' ? '停止' : '启动'}
                  </button>
                )}
                <button
                  className="ghost"
                  aria-expanded={expanded}
                  onClick={() => setExpandedAppId(expanded ? null : a.id)}
                >
                  {expanded ? '收起' : '更多操作'}
                </button>
              </div>
            </div>

            {expanded && (
              <div
                style={{
                  marginTop: 12,
                  paddingTop: 12,
                  borderTop: '1px solid var(--line)',
                  display: 'flex',
                  flexWrap: 'wrap',
                  gap: 8,
                  alignItems: 'center',
                }}
              >
                {catApp && onEditApp && (
                  <button className="secondary" disabled={busy} onClick={() => onEditApp(catApp)}>
                    编辑门户信息
                  </button>
                )}

                {a.status === 'RUNNING' &&
                  (!a.database || !!a.dbDataVersion) &&
                  (!a.storage || !!a.storage.dataVersion) && (
                    <>
                      <button
                        className="secondary"
                        disabled={busy || locked}
                        onClick={() => choose({ operation: a.archivedRelease ? 'upgrade' : 'attach', appId: a.id }, true)}
                      >
                        {a.archivedRelease ? '上传更新' : '补录原包'}
                      </button>
                      {a.previousVersion && (!a.database || a.dbRevision === a.previousDbRevision) && (
                        <button
                          className="secondary"
                          disabled={busy || locked}
                          onClick={() => {
                            if (confirm(`切换至 v${a.previousVersion}？访问会短暂中断。`)) {
                              void operation('lifecycle', { id: a.id, operation: 'rollback' });
                            }
                          }}
                        >
                          回滚至 v{a.previousVersion}
                        </button>
                      )}
                      {a.previousVersion && a.canRestorePreviousState && (
                        <button
                          className="secondary"
                          disabled={busy || locked}
                          onClick={() => {
                            if (
                              confirm(
                                `恢复 v${a.previousVersion} 及其升级前数据？升级后新增的数据会备份保留供运维恢复。`
                              )
                            ) {
                              void operation('lifecycle', {
                                id: a.id,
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

                {a.configuration && a.archivedRelease && data?.configKey && ['RUNNING', 'STOPPED'].includes(a.status) && (
                  <button
                    className="secondary"
                    disabled={busy || locked}
                    onClick={() => {
                      setRotation(a);
                      setRotationValues({});
                    }}
                  >
                    轮换运行配置
                  </button>
                )}

                {a.database && a.storage && a.status === 'STOPPED' && (
                  <>
                    <button
                      className="secondary"
                      disabled={busy || locked}
                      onClick={() => void operation('lifecycle', { id: a.id, operation: 'backup-state' })}
                    >
                      备份完整状态
                    </button>
                    {a.stateSnapshot && (
                      <button
                        className="secondary"
                        disabled={busy || locked}
                        onClick={() => {
                          if (confirm('恢复数据库和文件的同一时点备份？当前数据将保留为独立备份。')) {
                            void operation('lifecycle', {
                              id: a.id,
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

                {a.database && !a.storage && a.status === 'STOPPED' && (
                  <>
                    <button
                      className="secondary"
                      disabled={busy || locked}
                      onClick={() => void operation('lifecycle', { id: a.id, operation: 'backup-db' })}
                    >
                      备份数据库
                    </button>
                    {a.databaseSnapshot && (
                      <button
                        className="secondary"
                        disabled={busy || locked}
                        onClick={() => {
                          if (confirm('恢复最近数据库备份？当前库将保留为只读恢复库。')) {
                            void operation('lifecycle', {
                              id: a.id,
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

                {a.storage && !a.database && a.status === 'STOPPED' && (
                  <>
                    <button
                      className="secondary"
                      disabled={busy || locked}
                      onClick={() => void operation('lifecycle', { id: a.id, operation: 'backup-data' })}
                    >
                      备份文件
                    </button>
                    {a.storageSnapshot && (
                      <button
                        className="secondary"
                        disabled={busy || locked}
                        onClick={() => {
                          if (confirm('恢复最近文件备份？当前文件将保留于独立恢复目录。')) {
                            void operation('lifecycle', {
                              id: a.id,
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

                {['RUNNING', 'STOPPED'].includes(a.status) && (
                  <button
                    className="ghost danger"
                    disabled={busy || locked}
                    onClick={() => {
                      if (a.database) {
                        if (
                          confirm(
                            `确认卸载「${a.name}」的容器、路由和目录记录？\n\n安全提示：独立 PostgreSQL 数据库将被保留（不会自动 DROP），如需彻底删库请由运维处理。`
                          )
                        ) {
                          void operation('lifecycle', {
                            id: a.id,
                            operation: 'uninstall',
                            confirmDatabaseRetain: true,
                          });
                        }
                      } else if (
                        confirm(
                          a.storage
                            ? `确认卸载「${a.name}」？持久化目录 /data 和备份将被保留。`
                            : `确认卸载「${a.name}」及其发行制品？`
                        )
                      ) {
                        void operation('lifecycle', { id: a.id, operation: 'uninstall' });
                      }
                    }}
                  >
                    卸载插件
                  </button>
                )}

                {(a.stateSnapshot || a.databaseSnapshot || a.storageSnapshot) && (
                  <small className="muted" style={{ width: '100%' }}>
                    {a.stateSnapshot
                      ? `完整状态备份 ${a.stateSnapshot.createdAt} (${Math.ceil(a.stateSnapshot.bytes / 1024 / 1024)} MiB)`
                      : a.databaseSnapshot
                        ? `数据库备份 ${a.databaseSnapshot.createdAt} (${Math.ceil(a.databaseSnapshot.bytes / 1024 / 1024)} MiB)`
                        : a.storageSnapshot
                          ? `文件备份 ${a.storageSnapshot.createdAt} (${Math.ceil(a.storageSnapshot.bytes / 1024 / 1024)} MiB)`
                          : ''}
                  </small>
                )}
              </div>
            )}
          </div>
        );
      })}

      {filteredExternal.map((a) => {
        const adminUrl = adminEntry(a);
        const expanded = expandedAppId === a.id;
        const badge = a.route || a.managed ? '存量路径接入' : '外部应用';
        const hasMore = Boolean(a.route || a.releases.length > 0 || !a.archived);

        return (
          <div className="release-block" key={a.id} style={{ padding: '14px 16px' }}>
            <div className="app-row" style={{ flexWrap: 'wrap', gap: 12, padding: 0, border: 'none' }}>
              <div className="grow" style={{ minWidth: 240 }}>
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
                {adminUrl && (
                  <a className="button primary" href={adminUrl} target="_blank" rel="noopener noreferrer">
                    管理应用
                  </a>
                )}
                {onEditApp && (
                  <button className="secondary" disabled={busy} onClick={() => onEditApp(a)}>
                    编辑
                  </button>
                )}
                {a.archived
                  ? onRestoreArchive && (
                      <button className="secondary" disabled={busy} onClick={() => onRestoreArchive(a)}>
                        恢复
                      </button>
                    )
                  : onToggleVisibility && (
                      <button className="secondary" disabled={busy} onClick={() => onToggleVisibility(a)}>
                        {a.visible ? '隐藏' : '发布'}
                      </button>
                    )}
                {onPrepareDelete && (
                  <button className="ghost danger" disabled={busy} onClick={() => onPrepareDelete(a)}>
                    永久删除
                  </button>
                )}
                {hasMore && (
                  <button
                    className="ghost"
                    aria-expanded={expanded}
                    onClick={() => setExpandedAppId(expanded ? null : a.id)}
                  >
                    {expanded ? '收起' : '更多'}
                  </button>
                )}
              </div>
            </div>

            {expanded && (
              <div
                style={{
                  marginTop: 12,
                  paddingTop: 12,
                  borderTop: '1px solid var(--line)',
                  display: 'flex',
                  flexWrap: 'wrap',
                  gap: 8,
                }}
              >
                {a.route && onReleaseRoute && (
                  <button className="secondary" disabled={busy} onClick={() => onReleaseRoute(a)}>
                    释放旧路由记录 ({a.route.basePath})
                  </button>
                )}
                {a.releases.length > 0 && onOpenLegacyConfig && (
                  <button className="secondary" disabled={busy} onClick={() => onOpenLegacyConfig(a)}>
                    旧版平台配置
                  </button>
                )}
                {!a.archived && onArchiveApp && (
                  <button className="ghost danger" disabled={busy} onClick={() => onArchiveApp(a)}>
                    解绑门户入口
                  </button>
                )}
              </div>
            )}
          </div>
        );
      })}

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
    </section>
  );
}
