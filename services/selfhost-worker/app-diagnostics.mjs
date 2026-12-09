// Read-only, redacted container diagnostics (recent logs + live resource stats).
// Runs exclusively in the privileged worker; never executes shell commands or
// returns raw secrets to the catalog or browser.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { containerName } from './docker.mjs';

const exec = promisify(execFile);
const MAX_LOG_BYTES = 24 * 1024;

export function redactDiagnostics(text, secrets = []) {
  let out = String(text ?? '');
  // Scrub database URLs with embedded credentials
  out = out.replace(/postgres(?:ql)?:\/\/[^:@\s/]+:[^@\s/]+@/gi, 'postgresql://[REDACTED]@');
  // Scrub Bearer tokens and common key=value secret patterns
  out = out.replace(/(Bearer\s+)[A-Za-z0-9._~+/=-]{8,}/gi, '$1[REDACTED]');
  out = out.replace(
    /((?:password|passwd|secret|api[_-]?key|access[_-]?token|session[_-]?secret)\s*[:=]\s*["']?)[^\s"',;]{4,}/gi,
    '$1[REDACTED]'
  );
  // Scrub exact declared secret values (longest first to avoid partial matches)
  const uniqueSecrets = [...new Set((secrets || []).filter((s) => typeof s === 'string' && s.length >= 4))].sort(
    (a, b) => b.length - a.length
  );
  for (const secret of uniqueSecrets) {
    out = out.split(secret).join('[REDACTED]');
  }
  const buf = Buffer.from(out, 'utf8');
  if (buf.length > MAX_LOG_BYTES) {
    return '...(truncated)...\n' + buf.subarray(buf.length - MAX_LOG_BYTES).toString('utf8');
  }
  return out;
}

export function parseStatsLine(line) {
  const parts = String(line ?? '')
    .trim()
    .split('\t');
  if (parts.length < 4) return null;
  return {
    cpuPercent: parts[0] || '0.00%',
    memUsage: parts[1] || '—',
    memPercent: parts[2] || '0.00%',
    pids: Number.parseInt(parts[3], 10) || 0,
  };
}

async function execDocker(args, timeout = 12000) {
  const { stdout, stderr } = await exec('docker', args, {
    timeout,
    maxBuffer: 2 * 1024 * 1024,
    env: {
      PATH: process.env.PATH,
      HOME: process.env.HOME || '/root',
      DOCKER_HOST: 'unix:///var/run/docker.sock',
    },
  });
  return { stdout: stdout ?? '', stderr: stderr ?? '' };
}

export async function collectContainerDiagnostics(spec, { call = execDocker, secrets = [] } = {}) {
  const name = containerName(spec);
  let containerStatus = 'missing';
  let startedAt = null;
  let restartCount = 0;

  try {
    const { stdout } = await call([
      'inspect',
      '--format',
      '{{.State.Status}}\t{{.State.StartedAt}}\t{{.RestartCount}}',
      name,
    ]);
    const parts = stdout.trim().split('\t');
    containerStatus = parts[0] || 'unknown';
    startedAt = parts[1] || null;
    restartCount = Number.parseInt(parts[2], 10) || 0;
  } catch {
    return {
      appId: spec.appId,
      collectedAt: new Date().toISOString(),
      containerStatus: 'missing',
      startedAt: null,
      restartCount: 0,
      stats: null,
      logs: '容器当前不存在（可能已停止并移除或尚未启动）。',
    };
  }

  let stats = null;
  if (containerStatus === 'running') {
    try {
      const { stdout } = await call([
        'stats',
        '--no-stream',
        '--format',
        '{{.CPUPerc}}\t{{.MemUsage}}\t{{.MemPerc}}\t{{.PIDs}}',
        name,
      ]);
      stats = parseStatsLine(stdout);
    } catch {}
  }

  let rawLogs = '';
  try {
    const { stdout, stderr } = await call(['logs', '--tail', '200', '--timestamps', name]);
    rawLogs = [stdout, stderr].filter(Boolean).join('\n');
  } catch {
    rawLogs = '(无法读取容器日志)';
  }

  return {
    appId: spec.appId,
    collectedAt: new Date().toISOString(),
    containerStatus,
    startedAt,
    restartCount,
    stats,
    logs: redactDiagnostics(rawLogs.trim() || '(暂无日志输出)', secrets),
  };
}
