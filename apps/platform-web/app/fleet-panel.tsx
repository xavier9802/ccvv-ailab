'use client';
import { useEffect, useRef, useState } from 'react';

type Report = {
  arch: string;
  cpuCount: number;
  load1Milli: number;
  memoryAvailableMiB: number;
  memoryTotalMiB: number;
  diskFreeMiB: number;
  uptimeSec: number;
  probes: { id: string; status: string; latencyMs: number }[];
};
type Node = {
  id: string;
  name: string;
  fingerprint: string;
  enabled: boolean;
  status: string;
  receivedAt?: number;
  report?: Report;
};
type DispatchJob = {
  id: string;
  appId: string;
  nodeId: string;
  version: string;
  operation: string;
  status: string;
  createdAt: number;
  releasedAt?: number;
  progress?: { step: string; updatedAt: number; sequence: number } | null;
};
type Assignment = { appId: string; nodeId: string; version: string; fence: number };
type Candidate = { id: string; name: string; status: string; eligibleForReview: boolean; reasons: string[] };

const jobLabels: Record<string, string> = {
  QUEUED: '等待领取',
  LEASED: '已领取',
  EXECUTING: '执行中',
  UNCERTAIN: '结果不明确 · 待核对',
  SUCCEEDED: '成功',
  FAILED_RESTORED: '失败 · 已恢复',
  CANCELLED: '已取消',
};

const stepLabels: Record<string, string> = {
  PREFLIGHT: '环境预检',
  PUBLISH_ARTIFACT: '发布制品',
  START_CONTAINER: '启动容器',
  HEALTH_CHECK: '健康检查',
  PUBLISH_ROUTE: '发布路由',
  REMOVE_ROUTE: '撤除路由',
  SWITCH_REMOVE_OLD: '切换旧版本',
  RESTORE_OLD: '恢复旧版本',
  VERIFY_RESULT: '核对执行结果',
};

const labels: Record<string, string> = {
  online: '在线',
  offline: '离线',
  pending: '等待接入',
  disabled: '已停用',
  healthy: '正常',
  unhealthy: '异常',
  unreachable: '无法连接',
  NODE_NOT_ONLINE: '节点未在线',
  NO_REPORT: '没有健康报告',
  RUNTIME_ARCH_UNSUPPORTED: '当前原生运行时仅支持 AMD64',
  MEMORY_HEADROOM: '内存余量不足',
  DISK_HEADROOM: '磁盘余量不足',
  CPU_LOAD_HEADROOM: 'CPU 负载余量不足',
};

export default function FleetPanel() {
  const [nodes, setNodes] = useState<Node[]>([]);
  const [name, setName] = useState('');
  const [publicKey, setPublicKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [added, setAdded] = useState('');
  const [plan, setPlan] = useState<Candidate[] | null>(null);
  const [mem, setMem] = useState(256);
  const [cpu, setCpu] = useState(300);
  const [disk, setDisk] = useState(512);
  const [jobs, setJobs] = useState<DispatchJob[]>([]);
  const [assignments, setAssignments] = useState<Assignment[]>([]);
  const [lastSync, setLastSync] = useState(0);
  const [stale, setStale] = useState(false);
  const [pilot, setPilot] = useState(false);
  const [review, setReview] = useState('');
  const running = useRef(false);
  const loading = useRef(false);

  async function request(input?: Record<string, unknown>) {
    const r = await fetch(
      '/api/fleet/admin',
      input
        ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) }
        : { cache: 'no-store' }
    );
    const j = await r.json();
    if (!r.ok) throw Error(j.error || '节点管理暂不可用');
    return j;
  }

  async function load() {
    if (loading.current) return;
    loading.current = true;
    try {
      const r = await request();
      setNodes(r.nodes);
      setPilot(r.mode === 'pilot');
      setJobs(r.dispatch?.jobs ?? []);
      setAssignments(r.dispatch?.assignments ?? []);
      setLastSync(Date.now());
      setStale(false);
    } catch (e) {
      setStale(true);
      throw e;
    } finally {
      loading.current = false;
    }
  }

  useEffect(() => {
    void load().catch((e) => setError((e as Error).message));
    const t = setInterval(() => {
      if (!running.current) void load().catch(() => {});
    }, 3000);
    return () => clearInterval(t);
  }, []);

  async function run(fn: () => Promise<void>) {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setError('');
    try {
      await fn();
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : '操作失败');
    } finally {
      running.current = false;
      setBusy(false);
    }
  }

  return (
    <section className="panel section">
      <div className="sectionhead">
        <div>
          <h2>节点管理</h2>
          <p>可选多节点监控与容量评估 · Fleet Foundation</p>
        </div>
        <button className="secondary" disabled={busy} onClick={() => void run(async () => {})}>
          刷新
        </button>
      </div>

      <div className="alert warning">
        {pilot
          ? '远程部署试点已启用：仅允许已审核无状态签名 NPKG3 制品，不支持自动故障转移。'
          : '当前为观测模式：本机应用安装引擎保持不变，不执行远程部署。'}
      </div>

      {error && (
        <div className="alert error" role="alert">
          {error}
        </div>
      )}

      <div className="stepgrid capacity-grid">
        <div>
          <b>{nodes.length}</b>
          <small>已登记节点</small>
        </div>
        <div>
          <b>{nodes.filter((n) => n.status === 'online').length}</b>
          <small>在线</small>
        </div>
        <div>
          <b>{nodes.filter((n) => n.status === 'offline').length}</b>
          <small>离线</small>
        </div>
        <div>
          <b>12</b>
          <small>轻量节点上限</small>
        </div>
      </div>

      <div className="release-block">
        <h3>接入新节点</h3>
        <p>在远程主机生成独立 Ed25519 密钥，仅将公钥登记到这里。私钥始终保存在该节点。</p>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void run(async () => {
              const v = await request({ action: 'register', name, publicKey: publicKey.trim() });
              setAdded(v.target);
              setName('');
              setPublicKey('');
              setPlan(null);
            });
          }}
        >
          <label>
            节点名称
            <input required maxLength={64} value={name} onChange={(e) => setName(e.target.value)} />
          </label>
          <label>
            Ed25519 SPKI 公钥（Base64）
            <input required maxLength={128} value={publicKey} onChange={(e) => setPublicKey(e.target.value)} />
          </label>
          <button className="primary" disabled={busy}>
            登记节点
          </button>
        </form>
        {added && (
          <p>
            节点 ID：<code>{added}</code>。填入节点本地配置并启动 agent。
          </p>
        )}
        <a href="/developer/fleet-guide.md" download>
          下载节点接入说明
        </a>
      </div>

      <div className="release-block">
        <div className="sectionhead">
          <div>
            <h3>分布式部署任务</h3>
            <p>每 3 秒刷新控制面实际记录 · 不模拟进度</p>
          </div>
          <span className="pill">
            {stale ? '连接异常 · 保留最后快照' : lastSync ? new Date(lastSync).toLocaleTimeString() : '正在连接'}
          </span>
        </div>
        {!jobs.length && <p className="muted">暂无远程部署任务</p>}
        {[...jobs].reverse().map((j) => (
          <div key={j.id} className="release-block">
            <div className="sectionhead">
              <div>
                <b>
                  {j.appId} · {j.version}
                </b>
                <p>
                  {nodes.find((n) => n.id === j.nodeId)?.name ?? j.nodeId} · {j.operation === 'install' ? '安装' : '升级'}
                </p>
              </div>
              <span className="pill">{jobLabels[j.status] ?? j.status}</span>
            </div>
            {j.progress && (
              <p>
                最近实际阶段：{stepLabels[j.progress.step] ?? j.progress.step} ·{' '}
                {new Date(j.progress.updatedAt).toLocaleTimeString()}
              </p>
            )}
            {j.status === 'UNCERTAIN' && <div className="alert warning">禁止自动重试或迁移，须先核对源节点。</div>}
            {['SUCCEEDED', 'FAILED_RESTORED'].includes(j.status) && !j.releasedAt && <p>等待节点确认释放任务锁</p>}
            <small>任务 ID：{j.id}</small>
          </div>
        ))}

        {pilot && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void run(async () => {
                const spec = JSON.parse(review);
                if (!confirm('确认提交已审核的签名制品部署任务？')) return;
                await request({ action: 'queue', confirmed: true, spec });
                setReview('');
              });
            }}
          >
            <h3>提交审核通过的部署任务</h3>
            <p>
              使用受信任构建流程输出的任务规格 JSON，制品必须已进入控制面和目标节点的只读制品目录。服务端将独立验证签名及摘要。
            </p>
            <label>
              任务规格
              <textarea required maxLength={4096} rows={5} value={review} onChange={(e) => setReview(e.target.value)} />
            </label>
            <button className="primary" disabled={busy}>
              验证并提交任务
            </button>
          </form>
        )}

        <h3>应用节点归属</h3>
        {!assignments.length && <p className="muted">暂无已确认的远程应用</p>}
        {assignments.map((a) => (
          <p key={a.appId}>
            {a.appId} · {a.version} · {nodes.find((n) => n.id === a.nodeId)?.name ?? a.nodeId}
          </p>
        ))}
      </div>

      <h3>节点运行状态</h3>
      {!nodes.length && <p className="muted">尚未接入额外节点，当前 OpenInfinite 单机安装能力不受影响。</p>}
      {nodes.map((n) => (
        <div className="release-block" key={n.id}>
          <div className="sectionhead">
            <div>
              <h3>{n.name}</h3>
              <small>{n.id}</small>
            </div>
            <span className="pill">{labels[n.status] || n.status}</span>
          </div>
          <small style={{ overflowWrap: 'anywhere' }}>公钥指纹：{n.fingerprint}</small>
          {n.receivedAt && <p>最近报告：{new Date(n.receivedAt).toLocaleString()}</p>}
          {n.report && (
            <>
              <div className="stepgrid capacity-grid">
                <div>
                  <b>
                    {n.report.memoryAvailableMiB} / {n.report.memoryTotalMiB}
                  </b>
                  <small>可用 / 总内存 MiB</small>
                </div>
                <div>
                  <b>{n.report.cpuCount} 核</b>
                  <small>
                    架构 {n.report.arch} · 1 分钟负载 {(n.report.load1Milli / 1000).toFixed(2)}
                  </small>
                </div>
                <div>
                  <b>{(n.report.diskFreeMiB / 1024).toFixed(2)} GiB</b>
                  <small>节点指定文件系统可用</small>
                </div>
              </div>
              {n.report.probes.map((p) => (
                <p key={p.id}>
                  {p.id} · {labels[p.status]} · {p.latencyMs} ms
                </p>
              ))}
            </>
          )}
          <button
            className="secondary"
            disabled={busy}
            onClick={() =>
              void run(async () => {
                await request({ action: n.enabled ? 'disable' : 'enable', id: n.id });
                setPlan(null);
              })
            }
          >
            {n.enabled ? '停用' : '启用'}
          </button>{' '}
          {!n.enabled && (
            <button
              className="ghost danger"
              disabled={busy}
              onClick={() => {
                if (confirm('删除节点登记？不会停止远程主机或应用。')) {
                  void run(async () => {
                    await request({ action: 'remove', id: n.id });
                    setPlan(null);
                  });
                }
              }}
            >
              删除登记
            </button>
          )}
        </div>
      ))}

      <div className="release-block">
        <h3>部署前容量评估</h3>
        <p>
          按现有 Lite 单实例资源范围评估候选节点，预留 512 MiB 内存和 5 GiB 磁盘。CPU 负载是启发式指标；实际安装仍须独立执行准入检查。
        </p>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void run(async () => {
              const v = await request({
                action: 'plan',
                request: { memoryMiB: mem, cpuMilli: cpu, diskMiB: disk },
              });
              setPlan(v.nodes);
            });
          }}
        >
          <label>
            应用内存 MiB
            <input type="number" min={128} max={320} step={1} value={mem} onChange={(e) => setMem(Number(e.target.value))} required />
          </label>
          <label>
            CPU 毫核
            <input type="number" min={100} max={500} step={1} value={cpu} onChange={(e) => setCpu(Number(e.target.value))} required />
          </label>
          <label>
            部署磁盘 MiB
            <input type="number" min={32} max={4096} step={1} value={disk} onChange={(e) => setDisk(Number(e.target.value))} required />
          </label>
          <button className="primary" disabled={busy}>
            评估候选节点
          </button>
        </form>
        {plan && (
          <div>
            <p>评估快照（非实时资源预留）</p>
            {!plan.length && <p>暂无候选节点</p>}
            {plan.map((n) => (
              <p key={n.id}>
                <b>{n.name}</b> · {n.eligibleForReview ? '可进一步审核' : n.reasons.map((r) => labels[r] || r).join('、')}
              </p>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
