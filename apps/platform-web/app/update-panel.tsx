'use client';
import { useEffect, useRef, useState } from 'react';
import { readUpdateResponse } from '../lib/update-response.mjs';

type Job = {
  id: string;
  status: string;
  step: string;
  target: string;
  mode?: string;
  error?: string;
  startedAt: number;
  finishedAt?: number;
};

type State = {
  version: string;
  sequence: number;
  highest: number;
  feedMode?: string;
  githubRepo?: string;
  deploymentMode?: string;
  job?: Job;
  previous?: { version: string; runtimeChanged: boolean };
  rolledBack?: boolean;
  history?: Job[];
};

type Plan = {
  digest: string;
  offline: boolean;
  mode?: string;
  release: {
    version: string;
    sequence?: number;
    tag?: string;
    sourceCommit?: string;
    notes: string;
    components: Record<string, string>;
    migrations: unknown[];
  };
};

const labels: Record<string, string> = {
  UPDATE_HTTP_502: '网关暂时无法连接平台服务（HTTP 502），请刷新状态后重试。',
  UPDATE_HTTP_503: '平台服务暂不可用（HTTP 503），请刷新状态后重试。',
  UPDATE_HTTP_504: '网关等待更新服务超时（HTTP 504），请刷新状态后重试。',
  UPDATE_RESPONSE_INVALID: '更新接口返回了无效响应，请检查平台网关及服务日志。',
  UPDATER_TIMEOUT: '更新代理请求超时，请检查宿主机 ailab-updater 服务状态。',
  UPDATE_HTTP_401: '登录已失效，请重新登录。',
  FORBIDDEN: '当前账号无权执行此操作。',
  PREFLIGHT: '环境预检',
  PULL: '预拉取镜像层',
  QUIESCE: '暂停平台写入',
  BACKUP: '备份平台库与配置',
  SWITCH: '切换版本及迁移',
  HEALTH: '健康探针验收',
  RESTORE: '失败自动恢复原版本',
  QUEUED: '等待执行',
  RUNNING: '执行中',
  SUCCEEDED: '成功',
  ROLLED_BACK: '已自动恢复原程序',
  FAILED: '失败',
  NEEDS_ATTENTION: '需运维核对',
  UPDATE_DISABLED: '尚未启用宿主机更新代理（请在服务器执行 sudo bash infra/selfhost/scripts/enable-updater.sh --approve）。',
  UPDATER_UNAVAILABLE: '更新代理暂不可用（平台重启期间请稍候刷新）。',
  APP_TASK_ACTIVE: '存在未完成的应用安装或维护任务，请等待结束后再升级。',
  RUNTIME_HISTORY_LIMIT: '运行时历史达到上限，请运维核对后清理。',
  RUNTIME_REQUIRES_COMPATIBLE_WORKER: '运行时更新必须同时提供兼容 Worker。',
  APP_RUNTIME_NOT_APPROVED: '现有应用的运行时未获授权。',
  NO_RELEASE_FOR_SOURCE: '当前已是最新版本，暂无更高版本的可用发布。',
  RELEASE_SEQUENCE: '没有适用的新版本，或发行序号不符合升级路径。',
  SIGNATURE_INVALID: '发行签名无效。',
  GITHUB_ASSET_MISSING: '该 GitHub Release 缺少 ailab-release.json 清单附件，请等待发布流水线完成。',
  GITHUB_ATTESTATION_MISSING: '该 GitHub Release 缺少 ailab-release.attestation.jsonl 来源证明附件，已拒绝未验签版本。',
  GITHUB_RELEASE_TRUST_NOT_CONFIGURED: '宿主机缺少 /usr/bin/gh 或本地信任根（direct-trusted-root.jsonl），请先运行 enable-updater.sh 初始化。',
  GITHUB_RELEASE_ATTESTATION_INVALID: 'GitHub SLSA 构建来源证明验签失败（非官方工作流或文件被篡改），已拒绝升级。',
  GITHUB_RELEASE_REPOSITORY_IDENTITY: '来源证明的仓库数字 ID 与宿主机锁定配置不一致，已拒绝升级。',
  GITHUB_RELEASE_PACKAGE_FIELDS: '离线更新包必须同时包含 base64 编码的 manifest 与 attestation 来源证明。',
  SOURCE_REF_INVALID: '发布清单的 sourceRef 不在允许范围（仅允许 refs/heads/main 或对应 refs/tags/<tag>）。',
  GITHUB_REPO_MISMATCH: '发布清单中的仓库地址与宿主机信任配置不一致。',
  RELEASE_TAG_INVALID: '版本标签格式无效（需形如 v0.9.0）。',
  BASELINE_STATE_MISMATCH: '宿主机当前运行的 Core 镜像与更新代理记录不一致，请重新运行 enable-updater.sh 同步基线。',
  COMPOSE_OVERLAY_MISMATCH: '宿主机当前 Compose 叠加文件与更新代理配置不一致，请重新运行 enable-updater.sh 同步。',
  CORE_OR_DB_DOWN: 'Core 或 PostgreSQL 容器未处于运行状态，已拒绝升级。',
  DISK_LOW: '宿主机项目卷磁盘空间不足（需保留至少 5 GiB）。',
  BACKUP_DISK_LOW: '宿主机备份目录（/var/lib/ailab-updater）空间不足（需保留至少 5 GiB）。',
  DOCKER_DISK_LOW: 'Docker 存储空间不足（需保留至少 5 GiB）。',
};

const msg = (s: string) => labels[s] || s;

export default function UpdatePanel({ onVersion }: { onVersion?: (version: string) => void }) {
  const polling = useRef(false);
  const mutation = useRef(false);
  const generation = useRef(0);
  const lastAutoCheck = useRef('');

  const [recovering, setRecovering] = useState(false);
  const [statusError, setStatusError] = useState('');
  const [notice, setNotice] = useState('');
  const [state, setState] = useState<State | null>(null);
  const [plan, setPlan] = useState<Plan | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [confirm, setConfirm] = useState(false);
  const [rollback, setRollback] = useState(false);
  const [targetTag, setTargetTag] = useState('');

  const isGitHubMode = state?.feedMode === 'github-release' || state?.deploymentMode === 'github-release';

  async function status() {
    if (polling.current || mutation.current) return;
    polling.current = true;
    const epoch = generation.current;
    try {
      const r = await fetch('/api/updates', { cache: 'no-store', signal: AbortSignal.timeout(15000) });
      const j = await readUpdateResponse(r);
      if (typeof j.version !== 'string' || !Number.isInteger(j.sequence)) {
        throw Error('UPDATE_RESPONSE_INVALID');
      }
      if (epoch !== generation.current) return;
      setState(j);
      onVersion?.(j.version);
      setStatusError('');
      if (!['UPLOADING', 'QUEUED', 'RUNNING', 'NEEDS_ATTENTION'].includes(j.job?.status || '')) {
        setRecovering(false);
      }
    } catch (e) {
      if (epoch === generation.current) setStatusError((e as Error).message);
    } finally {
      polling.current = false;
    }
  }

  useEffect(() => {
    void status();
    const t = setInterval(() => void status(), 5000);
    return () => clearInterval(t);
  }, []);

  async function call(body: { op: string; [key: string]: unknown }) {
    if (mutation.current) return null;
    mutation.current = true;
    generation.current++;
    const changesState = body.op === 'apply' || body.op === 'rollback';
    if (changesState) setRecovering(true);
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const r = await fetch('/api/updates', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      return await readUpdateResponse(r);
    } catch (e) {
      setError((e as Error).message);
      return null;
    } finally {
      mutation.current = false;
      setBusy(false);
      if (changesState) void status();
    }
  }

  async function check(options?: { envelope?: unknown; tag?: string }) {
    setPlan(null);
    setConfirm(false);
    const payload: { op: string; envelope?: unknown; tag?: string } = { op: 'check' };
    if (options?.envelope !== undefined) payload.envelope = options.envelope;
    if (options?.tag) payload.tag = options.tag;
    const result = await call(payload);
    if (result?.noUpdate) {
      setNotice('当前已是最新版本，暂无更高版本的在线更新。');
    } else if (result) {
      setPlan(result);
    }
  }

  const locked =
    busy ||
    recovering ||
    !state ||
    !!statusError ||
    ['UPLOADING', 'QUEUED', 'RUNNING', 'NEEDS_ATTENTION'].includes(state.job?.status || '');
  const canAutoCheck = !!state && !locked && !plan;
  const identity = state ? `${state.version}:${state.sequence}:${state.feedMode || ''}` : '';

  useEffect(() => {
    if (!canAutoCheck) return;
    const detect = () => {
      if (!mutation.current && !polling.current) void check();
    };
    if (lastAutoCheck.current !== identity) {
      lastAutoCheck.current = identity;
      void check();
    }
    const timer = setInterval(detect, 5 * 60 * 1000);
    return () => clearInterval(timer);
  }, [canAutoCheck, identity]);

  return (
    <section style={{ display: 'grid', gap: 16 }} aria-label="系统更新中心">
      <div className="panel" style={{ padding: 24, minWidth: 0 }}>
        <span className="eyebrow">
          {isGitHubMode ? 'GITHUB RELEASE · IMMUTABLE GHCR' : 'OTA ENGINE 3.0 / BLUE ORBIT'}
        </span>
        <h2>系统更新</h2>
        <p>
          {isGitHubMode
            ? '自动检查 GitHub Release 并通过宿主机本地 gh 与信任根校验 SLSA 构建来源证明；升级仅重建 Core 与 Installer，不重启数据库、网关与已安装的业务插件，失败自动回滚。'
            : '自动检查新版本。更新由独立代理完成下载、校验、备份、版本切换及健康检查。'}
        </p>
        <h3>
          当前版本：{state?.version ? `v${state.version}` : '正在连接'}{' '}
          {state && !isGitHubMode && <small>发行序号 {state.sequence}</small>}
          {isGitHubMode && state?.githubRepo && <small>来源仓库 {state.githubRepo}</small>}
        </h3>

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center' }}>
          <button className="primary" disabled={locked} onClick={() => void check()}>
            检查最新版本
          </button>
          <button className="secondary" disabled={busy} onClick={() => void status()}>
            刷新状态
          </button>

          {isGitHubMode && (
            <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <input
                aria-label="指定版本标签"
                placeholder="指定 Tag（如 v0.9.0）"
                value={targetTag}
                onChange={(e) => setTargetTag(e.target.value)}
                disabled={locked}
                style={{ width: 170 }}
              />
              <button
                className="secondary"
                disabled={locked || !targetTag.trim()}
                onClick={() => {
                  const clean = targetTag.trim().startsWith('v') ? targetTag.trim() : `v${targetTag.trim()}`;
                  void check({ tag: clean });
                }}
              >
                检查指定版本
              </button>
            </div>
          )}

          <details>
            <summary>高级恢复选项</summary>
            <label>
              {isGitHubMode
                ? '离线预载证明包（含 manifest + attestation 的 JSON，镜像须已预拉）'
                : '离线签名发行清单（镜像须预载）'}
              <input
                type="file"
                style={{ maxWidth: '100%' }}
                accept=".json,application/json"
                disabled={locked}
                onChange={async (e) => {
                  const f = e.target.files?.[0];
                  if (!f) return;
                  if (f.size > 256 * 1024) {
                    setError('文件超过 256 KiB');
                    return;
                  }
                  try {
                    await check({ envelope: JSON.parse(await f.text()) });
                  } catch {
                    setError('无效 JSON');
                  }
                  e.target.value = '';
                }}
              />
            </label>
          </details>
        </div>

        {recovering && <p role="status">正在核对升级任务与服务恢复状态，请勿重复提交。</p>}
        {statusError && (
          <div className="alert error" role="alert">
            状态读取：{msg(statusError)}（下方保留最近一次成功读取的记录）
          </div>
        )}
        {error && (
          <div className="alert error" role="alert">
            {msg(error)}
          </div>
        )}
        {notice && (
          <div className="alert success" role="status">
            {notice}
          </div>
        )}
      </div>

      {plan && (
        <div className="panel" style={{ padding: 24 }}>
          <span className="eyebrow">UPDATE AVAILABLE</span>
          <h2>新版本 v{plan.release.version}</h2>
          <p>
            {plan.offline ? '离线预载模式' : plan.mode === 'github-release' ? 'GitHub Release 不可变镜像' : '在线镜像模式'}
            {plan.release.tag ? ` · ${plan.release.tag}` : ''}
            {plan.release.sourceCommit ? ` · ${plan.release.sourceCommit.slice(0, 12)}` : ''}
            {plan.release.sequence !== undefined ? ` · 发行序号 ${plan.release.sequence}` : ''}
          </p>
          <p style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{plan.release.notes}</p>
          <p>
            更新组件：{Object.keys(plan.release.components).join('、')}；增量数据库迁移 {plan.release.migrations.length} 项。
          </p>
          <details>
            <summary>不可变镜像摘要（@sha256）</summary>
            {Object.entries(plan.release.components).map(([k, v]) => (
              <p key={k} style={{ overflowWrap: 'anywhere' }}>
                {k}: {v}
              </p>
            ))}
          </details>
          <p>点击立即更新即开始自动备份并切换 Core / Installer（业务插件容器不受影响，失败自动回滚）。</p>
          {plan.offline && (
            <label>
              <input type="checkbox" checked={confirm} onChange={(e) => setConfirm(e.target.checked)} /> 确认离线恢复操作
            </label>
          )}
          <button
            className="primary"
            disabled={locked || (plan.offline && !confirm)}
            onClick={async () => {
              const j = await call({ op: 'apply', digest: plan.digest, confirm: true });
              if (j && !j.noUpdate) {
                setPlan(null);
                setConfirm(false);
                void status();
              }
            }}
          >
            立即更新
          </button>
        </div>
      )}

      <div className="panel" style={{ padding: 24 }}>
        <h3>升级任务</h3>
        {state?.job ? (
          <>
            <p role="status">
              {msg(state.job.status)} · {msg(state.job.step)} · v{state.job.target}
            </p>
            {state.job.error && <p>{msg(state.job.error)}</p>}
            {state.job.status === 'NEEDS_ATTENTION' && (
              <p>升级异常中断。已保留备份与任务状态，禁止自动重试，请按运维手册核对。</p>
            )}
          </>
        ) : (
          <p>尚无任务。</p>
        )}
      </div>

      <div className="panel" style={{ padding: 24 }}>
        <h3>版本恢复与历史</h3>
        {state?.previous && !state.rolledBack && (
          <>
            <p>上一版本：v{state.previous.version}。程序恢复不回退数据库内容。</p>
            {state.previous.runtimeChanged ? (
              <p>本次升级涉及运行时切换，需运维核对后恢复。</p>
            ) : (
              <>
                <label>
                  <input type="checkbox" checked={rollback} onChange={(e) => setRollback(e.target.checked)} /> 确认恢复上一程序版本
                </label>
                <button
                  className="secondary"
                  disabled={locked || !rollback}
                  onClick={async () => {
                    const result = await call({ op: 'rollback', confirm: true });
                    if (result && !result.noUpdate) {
                      setRollback(false);
                      void status();
                    }
                  }}
                >
                  恢复上一版本
                </button>
              </>
            )}
          </>
        )}
        {state?.history?.map((j) => (
          <div key={j.id} style={{ borderTop: '1px solid var(--line)', padding: '10px 0' }}>
            {new Date(j.startedAt * 1000).toLocaleString()} · v{j.target} · {msg(j.status)}{' '}
            {j.error && `· ${msg(j.error)}`}
          </div>
        ))}
      </div>
    </section>
  );
}
