'use client';
import { useCallback, useEffect, useState } from 'react';

type Run = {
  id: number;
  runNumber: number;
  status: string;
  conclusion: string | null;
  createdAt: string;
  updatedAt: string;
  url: string;
  actor?: string;
  headSha: string;
  workflow?: 'ota';
};

type State = {
  configured: boolean;
  appConfigured?: boolean;
  publicKeyConfigured?: boolean;
  keyId?: string | null;
  releaseMode?: string;
  deploymentMode?: string;
  repairMode?: string;
  buildWorkflowUrl?: string;
  publishWorkflowUrl?: string;
  runs: Run[];
};

const statusLabel: Record<string, string> = {
  queued: '排队中',
  in_progress: '执行中',
  completed: '已结束',
  success: '成功',
  failure: '失败',
  cancelled: '已取消',
  skipped: '已跳过',
  action_required: '等待审批',
  timed_out: '超时',
};

const formatDate = (v: string) => new Date(v).toLocaleString('zh-CN', { hour12: false });

export default function ReleaseCenterPanel() {
  const [state, setState] = useState<State | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const r = await fetch('/api/releases', { cache: 'no-store' });
      const j = await r.json();
      if (!r.ok) throw Error(j.error || 'RELEASE_CONTROL_UNAVAILABLE');
      setState(j);
      setError('');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
    const timer = setInterval(() => void load(), 30000);
    return () => clearInterval(timer);
  }, [load]);

  return (
    <section style={{ display: 'grid', gap: 18 }}>
      <div className="panel section">
        <div className="sectionhead">
          <div>
            <span className="eyebrow">LEGACY RELEASE CENTER</span>
            <h2>旧发行中心（只读归档）</h2>
          </div>
          <span className="pill">{state?.configured ? '已配置' : '未启用'}</span>
        </div>
        <p>
          当前平台已升级为基于 GitHub Release + SLSA 构建来源证明的一键在线更新（请前往左侧「系统更新」）。本面板仅保留历史发行记录查看。
        </p>
        {error && (
          <div className="alert error" role="alert">
            {error}
          </div>
        )}
        {state && !state.configured && (
          <div className="alert warning">
            {!state.appConfigured
              ? '未配置旧版 GitHub App，无需额外配置（推荐使用「系统更新」中的 GitHub Release 通道）。'
              : !state.publicKeyConfigured
                ? '尚未配置与旧版 Update Agent 信任链一致的 Ed25519 公钥。'
                : '旧版发行记录读取未就绪。'}
          </div>
        )}
        <div className="row-actions">
          <a
            className="button secondary"
            href={state?.buildWorkflowUrl || 'https://github.com/xavier9802/ccvv-ailab/actions/workflows/release-images.yml'}
            target="_blank"
            rel="noopener noreferrer"
          >
            查看 GitHub 构建记录
          </a>
          <button className="secondary" type="button" onClick={() => void load()} disabled={loading}>
            {loading ? '正在刷新…' : '刷新记录'}
          </button>
        </div>
      </div>

      <div className="panel section">
        <div className="sectionhead">
          <h2>最近构建任务</h2>
          <span className="muted">最近 10 次</span>
        </div>
        {state?.runs?.length ? (
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>运行</th>
                  <th>状态</th>
                  <th>发起人</th>
                  <th>时间</th>
                  <th>记录</th>
                </tr>
              </thead>
              <tbody>
                {state.runs.map((run) => (
                  <tr key={run.id}>
                    <td>
                      #{run.runNumber}
                      <small>{run.headSha.slice(0, 10)}</small>
                    </td>
                    <td>
                      <b>{statusLabel[run.status] || run.status}</b>
                      {run.conclusion && <small>{statusLabel[run.conclusion] || run.conclusion}</small>}
                    </td>
                    <td>{run.actor || '—'}</td>
                    <td>{formatDate(run.createdAt)}</td>
                    <td>
                      <a href={run.url} target="_blank" rel="noopener noreferrer">
                        查看详情
                      </a>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="empty">
            <h3>暂无历史构建任务</h3>
            <p>新版本发布请直接推送 Git Tag 触发 release-images.yml，并在「系统更新」中一键部署。</p>
          </div>
        )}
      </div>
    </section>
  );
}
