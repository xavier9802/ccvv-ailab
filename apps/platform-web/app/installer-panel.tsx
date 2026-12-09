'use client';
import { useEffect, useState, useRef } from 'react';
import { inspectUploadPreview, encryptApplicationConfiguration } from '../lib/config-envelope-browser.mjs';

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
  version: string;
  kind: string;
  status: string;
  basePath: string;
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
    '宿主机尚未启用独立 PostgreSQL 数据库自动分配：请执行 sudo bash infra/selfhost/scripts/enable-plugin-mode.sh --approve（使用 compose.database.yaml 启动 installer）。',
  DB_PUBLIC_CONNECT_REQUIRES_REVIEW:
    '宿主机 PostgreSQL 仍存在 PUBLIC CONNECT 权限，已拒绝自动建库：请执行 sudo bash infra/selfhost/scripts/enable-plugin-mode.sh --approve 收紧默认库权限。',
  DB_RESOURCE_EXISTS_REQUIRES_REVIEW:
    '目标应用的独立数据库或角色已存在于 PostgreSQL 中（可能来自早先未清理的安装）：请运维核对数据库状态后再试。',
  NATIVE_V5_HOST_READINESS_REQUIRED:
    '宿主机策略尚未开启 enableNativeV5：请执行 sudo bash infra/selfhost/scripts/enable-plugin-mode.sh --approve 或升级宿主机配置。',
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

export default function InstallerPanel() {
  const [data, setData] = useState<State | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [trusted, setTrusted] = useState(false);
  const [statefulApproved, setStatefulApproved] = useState(false);
  const [progress, setProgress] = useState(0);
  const [intent, setIntent] = useState<Intent>({ operation: 'install' });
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

  function choose(next: Intent) {
    previewGeneration.current++;
    setReading(false);
    setPreview(null);
    setValues({});
    setIntent(next);
    setFile(null);
    setTrusted(false);
    setStatefulApproved(false);
    setProgress(0);
    if (inputRef.current) inputRef.current.value = '';
    inputRef.current?.focus();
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
      choose({ operation: 'install' });
      await refresh();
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

  return (
    <section className="panel section installer-section">
      <div className="sectionhead">
        <div>
          <h2>应用安装与插件中心</h2>
          <p>
            支持直接上传极简插件 ZIP（Plugin ZIP 2.0 / <code>ailab.json</code>，免签名，自动绑定平台运行时），并完全兼容
            App ZIP 1.0 与签名 NPKG2/V3。
          </p>
        </div>
        <button className="secondary" onClick={() => void refresh()}>
          刷新
        </button>
      </div>

      {error && (
        <div className="alert error" role="alert">
          {formatInstallerError(error)}
        </div>
      )}

      {r && (
        <div className="release-block">
          <h3>Lite 容量预算</h3>
          <p>动态应用登记配额（含停止的容器；不是实测内存）</p>
          <div className="stepgrid capacity-grid">
            <div>
              <b>
                {r.reserved.containers}/{r.limit.containers}
              </b>
              <small>动态容器</small>
            </div>
            <div>
              <b>
                {r.reserved.memoryMiB}/{r.limit.memoryMiB} MiB
              </b>
              <small>内存配额</small>
            </div>
            <div>
              <b>
                {r.reserved.cpu}/{r.limit.cpu}
              </b>
              <small>CPU 配额</small>
            </div>
            <div>
              <b>{gib(r.diskFreeBytes)}</b>
              <small>上传卷可用空间</small>
            </div>
          </div>
          <p>
            静态应用 {r.static} 个 · 动态运行 {r.running} 个 · 磁盘最低预留 {gib(r.diskReserveBytes)}
          </p>
        </div>
      )}

      <div className="importbox installer-upload">
        <div className="sectionhead">
          <h3>
            {labels[actualIntent.operation || 'install']}{' '}
            {actualIntent.appId && data?.apps.find((a) => a.id === actualIntent.appId)?.name}
          </h3>
          {intent.operation !== 'install' && !locked && (
            <button className="secondary" onClick={() => choose({ operation: 'install' })}>
              取消选择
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
            （需宿主机策略开启 allowAdminUnsignedStateful）。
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

      {data?.job && (
        <div className="release-block">
          <h3>最近安装任务</h3>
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
          {data.job.status === 'AWAITING_CONFIG' && data.job.marketId && (
            <p>请返回应用市场提交配置或取消在线安装任务。</p>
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
      )}

      <h3 className="installer-subhead">已安装应用</h3>
      {!data?.apps.length && <p className="muted">暂无通过安装引擎接入的应用。</p>}
      {data?.apps.map((a) => (
        <div className="app-row" key={a.id}>
          <div className="grow">
            <b>{a.name}</b>
            <small>
              {a.version} · {a.kind} · {states[a.status] || a.status}
            </small>
            <small>
              {a.database
                ? `独立数据库 · ${a.dbDataVersion ? `兼容版本可更新${a.dbRevision ? ' · Schema ' + a.dbRevision : ''}` : '更新需运维处理'} · 卸载保留数据库需运维处理`
                : a.storage
                  ? `持久存储 · ${a.storage.quotaMiB} MiB · ${a.storage.dataVersion ? '兼容版本可更新' : '更新暂不可用'}`
                  : a.previousVersion
                    ? `上一版本 ${a.previousVersion}`
                    : a.archivedRelease
                      ? '已归档当前发行制品'
                      : '旧版安装：须补录原始制品后才能更新'}
            </small>
            {a.status === 'RUNNING' && (
              <a href={a.basePath + '/'} target="_blank" rel="noreferrer">
                访问应用
              </a>
            )}
          </div>

          <div className="row-actions">
            {a.stateSnapshot && (
              <small>
                完整状态备份 {a.stateSnapshot.createdAt} · {Math.ceil(a.stateSnapshot.bytes / 1024 / 1024)} MiB
              </small>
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
                      if (confirm('恢复数据库和文件的同一时点备份？当前数据将保留，但不再作为应用活动数据。')) {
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

            {a.databaseSnapshot && (
              <small>
                数据库备份 {a.databaseSnapshot.createdAt} · {Math.ceil(a.databaseSnapshot.bytes / 1024 / 1024)} MiB
              </small>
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
                      if (confirm('恢复最近数据库备份？当前数据库将保留为禁止连接的独立恢复库。')) {
                        void operation('lifecycle', { id: a.id, operation: 'restore-db', confirmDataRestore: true });
                      }
                    }}
                  >
                    恢复数据库
                  </button>
                )}
              </>
            )}

            {a.storageSnapshot && (
              <small>
                文件备份 {a.storageSnapshot.createdAt} · {Math.ceil(a.storageSnapshot.bytes / 1024 / 1024)} MiB
              </small>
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
                      if (confirm('恢复最近文件备份？当前数据将保留于独立恢复目录，可能需要额外磁盘空间。')) {
                        void operation('lifecycle', { id: a.id, operation: 'restore-data', confirmDataRestore: true });
                      }
                    }}
                  >
                    恢复文件
                  </button>
                )}
              </>
            )}

            {a.configuration && (
              <small>运行配置：{a.configuration.map((c) => c.name).join('、')}（不显示配置值）</small>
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
                轮换配置
              </button>
            )}

            {a.status === 'RUNNING' &&
              (!a.database || !!a.dbDataVersion) &&
              (!a.storage || !!a.storage.dataVersion) && (
                <>
                  <button
                    className="secondary"
                    disabled={busy || locked}
                    onClick={() => choose({ operation: a.archivedRelease ? 'upgrade' : 'attach', appId: a.id })}
                  >
                    {a.archivedRelease ? '上传更新' : '补录原包'}
                  </button>
                  {a.previousVersion && (!a.database || a.dbRevision === a.previousDbRevision) && (
                    <button
                      className="secondary"
                      disabled={busy || locked}
                      onClick={() => {
                        if (confirm(`切换至 ${a.previousVersion}？访问会短暂中断。`)) {
                          void operation('lifecycle', { id: a.id, operation: 'rollback' });
                        }
                      }}
                    >
                      回滚
                    </button>
                  )}
                  {a.previousVersion && a.canRestorePreviousState && (
                    <button
                      className="secondary"
                      disabled={busy || locked}
                      onClick={() => {
                        if (
                          confirm(
                            `恢复 ${a.previousVersion} 及其升级前数据？升级后新增或修改的数据不会保留在恢复后的活动状态中，但会备份保留供运维恢复。`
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

            {['RUNNING', 'STOPPED'].includes(a.status) && (
              <>
                <button
                  className="secondary"
                  disabled={busy || locked}
                  onClick={() =>
                    void operation('lifecycle', { id: a.id, operation: a.status === 'RUNNING' ? 'stop' : 'start' })
                  }
                >
                  {a.status === 'RUNNING' ? '停止' : '启动'}
                </button>
                {!a.database && (
                  <button
                    className="ghost danger"
                    disabled={busy || locked}
                    onClick={() => {
                      if (
                        confirm(
                          a.storage
                            ? '卸载应用及发行制品？持久化文件和备份将保留。'
                            : '卸载此应用及其发行制品？'
                        )
                      ) {
                        void operation('lifecycle', { id: a.id, operation: 'uninstall' });
                      }
                    }}
                  >
                    卸载
                  </button>
                )}
              </>
            )}
          </div>
        </div>
      ))}

      <h3 className="installer-subhead">任务历史（最近 50 条）</h3>
      {data?.history.length ? (
        <div className="table-scroll">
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
                    {j.error && <small>{formatInstallerError(j.error)}</small>}
                  </td>
                  <td>{j.createdAt || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="muted">暂无历史任务</p>
      )}
    </section>
  );
}
