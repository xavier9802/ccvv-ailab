#!/usr/bin/env bash
# Atomic host CLI wrapper for AILAB platform upgrades and rollback.
# Talks directly to the running ailab-updater agent over authenticated Unix IPC
# so CLI upgrades and Web UI upgrades share identical SLSA provenance verification,
# backup, health probing, rollback, and state tracking.
set -euo pipefail
cd "$(dirname "$0")/../../.."

ACTION=""
TARGET_TAG=""
MANIFEST_FILE=""
ATTESTATION_FILE=""
DRY_RUN=false

while [[ $# -gt 0 ]]; do
  case "$1" in
    --latest) ACTION="upgrade"; TARGET_TAG=""; shift ;;
    --version) ACTION="upgrade"; TARGET_TAG="${2:?missing version tag, e.g. v0.9.0}"; shift 2 ;;
    --manifest) ACTION="upgrade"; MANIFEST_FILE="${2:?missing manifest json path}"; shift 2 ;;
    --attestation) ATTESTATION_FILE="${2:?missing attestation jsonl path}"; shift 2 ;;
    --rollback) ACTION="rollback"; shift ;;
    --status) ACTION="status"; shift ;;
    --check-only) DRY_RUN=true; shift ;;
    *) echo "未知参数: $1" >&2; exit 1 ;;
  esac
done

if [[ $(id -u) -ne 0 ]]; then
  echo '请使用 root / sudo 在宿主机上运行此脚本。' >&2
  exit 1
fi

if [[ -z "$ACTION" ]]; then
  cat >&2 <<'USAGE'
CCVV AILAB 宿主机原子升级与回滚工具（基于 ailab-updater 统一状态机 + SLSA 来源验签）

用法：
  sudo bash infra/selfhost/scripts/upgrade-platform.sh --status               # 查看当前版本与任务状态
  sudo bash infra/selfhost/scripts/upgrade-platform.sh --latest --check-only  # 仅预检最新 GitHub Release 及 SLSA 证明
  sudo bash infra/selfhost/scripts/upgrade-platform.sh --latest               # 升级到最新 GitHub Release
  sudo bash infra/selfhost/scripts/upgrade-platform.sh --version v0.9.0       # 升级到指定版本 Tag
  sudo bash infra/selfhost/scripts/upgrade-platform.sh --manifest ./ailab-release.json --attestation ./ailab-release.attestation.jsonl
  sudo bash infra/selfhost/scripts/upgrade-platform.sh --rollback             # 一键回滚到上一版本

前置条件：先执行一次 sudo bash infra/selfhost/scripts/enable-updater.sh --approve
USAGE
  exit 1
fi

SOCK="$(pwd -P)/runtime/updater-ipc/agent.sock"
TOKEN="$(pwd -P)/runtime/updater-ipc/token"
[[ -S "$SOCK" && -f "$TOKEN" ]] || {
  echo '未检测到运行中的 ailab-updater IPC。请先执行：sudo bash infra/selfhost/scripts/enable-updater.sh --approve' >&2
  exit 1
}

SOCK="$SOCK" TOKEN="$TOKEN" ACTION="$ACTION" TARGET_TAG="$TARGET_TAG" MANIFEST_FILE="$MANIFEST_FILE" ATTESTATION_FILE="$ATTESTATION_FILE" DRY_RUN="$DRY_RUN" python3 - <<'PY'
import base64, hashlib, hmac, http.client, json, os, secrets, socket, sys, time
from pathlib import Path

sock_path = os.environ['SOCK']
token = Path(os.environ['TOKEN']).read_bytes()
action = os.environ['ACTION']
target_tag = os.environ.get('TARGET_TAG', '').strip()
manifest_file = os.environ.get('MANIFEST_FILE', '').strip()
attestation_file = os.environ.get('ATTESTATION_FILE', '').strip()
dry_run = os.environ.get('DRY_RUN') == 'true'

class UnixHTTPConnection(http.client.HTTPConnection):
    def __init__(self, path, timeout=90):
        super().__init__('localhost', timeout=timeout)
        self._sock_path = path
    def connect(self):
        self.sock = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        self.sock.settimeout(self.timeout)
        self.sock.connect(self._sock_path)

def call(payload):
    body = json.dumps(payload, ensure_ascii=False).encode('utf-8')
    t = str(int(time.time()))
    nonce = secrets.token_hex(16)
    sig = hmac.new(token, (t + '\n' + nonce + '\n').encode() + body, hashlib.sha256).hexdigest()
    conn = UnixHTTPConnection(sock_path)
    try:
        conn.request('POST', '/request', body=body, headers={
            'Content-Type': 'application/json',
            'Content-Length': str(len(body)),
            'X-Time': t,
            'X-Nonce': nonce,
            'X-Signature': sig,
        })
        resp = conn.getresponse()
        data = json.loads(resp.read().decode('utf-8'))
        return resp.status, data
    finally:
        conn.close()

def wait_job(job_id):
    last_step = None
    while True:
        code, st = call({'op': 'status', 'actor': 'host-cli'})
        if code != 200:
            raise SystemExit(f'读取状态失败 ({code}): {st}')
        job = st.get('job') or {}
        step = job.get('step')
        status = job.get('status')
        if step != last_step:
            print(f'  -> [{status}] {step} (target: {job.get("target")})', flush=True)
            last_step = step
        if status in ('SUCCEEDED', 'FAILED', 'ROLLED_BACK', 'NEEDS_ATTENTION'):
            if status == 'SUCCEEDED':
                print(f'完成！当前运行版本：{st.get("version")} ({st.get("deploymentMode")})')
                return
            raise SystemExit(f'任务未成功：{status} · 错误码：{job.get("error")}')
        time.sleep(2)

if action == 'status':
    code, st = call({'op': 'status', 'actor': 'host-cli'})
    print(json.dumps(st, indent=2, ensure_ascii=False))
    sys.exit(0 if code == 200 else 1)

if action == 'rollback':
    print('正在发起一键回滚（仅恢复上一版 Core/Worker，不回退数据库内容）...')
    code, job = call({'op': 'rollback', 'actor': 'host-cli'})
    if code != 200:
        raise SystemExit(f'无法启动回滚 ({code}): {job.get("error", job)}')
    wait_job(job['id'])
    sys.exit(0)

# Upgrade flow
req = {'op': 'check', 'actor': 'host-cli'}
if manifest_file:
    raw_manifest = Path(manifest_file).read_bytes()
    if attestation_file:
        raw_attest = Path(attestation_file).read_bytes()
        req['envelope'] = {
            'manifest': base64.b64encode(raw_manifest).decode('ascii'),
            'attestation': base64.b64encode(raw_attest).decode('ascii'),
        }
    else:
        req['envelope'] = json.loads(raw_manifest.decode('utf-8'))
elif target_tag:
    if not target_tag.startswith('v'):
        target_tag = 'v' + target_tag
    req['tag'] = target_tag

print(f'正在预检目标版本及 SLSA 来源证明（{manifest_file or target_tag or "latest"}）...')
code, plan = call(req)
if code != 200:
    if plan.get('error') == 'NO_RELEASE_FOR_SOURCE':
        print('当前已是最新版本，无需升级。')
        sys.exit(0)
    raise SystemExit(f'预检失败 ({code}): {plan.get("error", plan)}')

rel = plan['release']
print(f'SLSA 来源证明校验通过！发现可升级版本：{rel["version"]} ({plan.get("mode", "ota")})')
print(f'  Core  : {rel["components"].get("core")}')
if 'worker' in rel['components']:
    print(f'  Worker: {rel["components"]["worker"]}')
print(f'  迁移项: {len(rel.get("migrations", []))}')

if dry_run:
    print('已指定 --check-only，预检通过并退出。')
    sys.exit(0)

print('开始执行原子升级（自动备份 → 拉取镜像 → 仅重建 core/installer → 健康探针 → 失败自动回滚）...')
code, job = call({'op': 'apply', 'digest': plan['digest'], 'actor': 'host-cli'})
if code != 200:
    raise SystemExit(f'触发升级失败 ({code}): {job.get("error", job)}')
wait_job(job['id'])
PY
