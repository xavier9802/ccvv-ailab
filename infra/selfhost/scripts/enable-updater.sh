#!/usr/bin/env bash
# Idempotent one-command setup/migration for AILAB Host Update Agent (github-release mode).
# Installs or upgrades /usr/local/lib/ailab-updater/agent.py, switches config.json to
# GitHub Release + immutable GHCR digests (no offline Ed25519 key required), enables
# ailab-updater.service, sets NP_UPDATE_ENABLED=true, and refreshes Core.
set -euo pipefail
# V0.8.5: prevent migration before trusted host verification of GitHub attestations.
echo 'GITHUB_RELEASE_PROVENANCE_REQUIRED: 请继续使用现有部署中心；新通道待宿主来源证明验收。' >&2
exit 1
cd "$(dirname "$0")/../../.."

APPROVE=false
GITHUB_REPO="xavier9802/ccvv-ailab"
TOKEN_FILE=""

while [[ $# -gt 0 ]]; do
  case "$1" in
    --approve) APPROVE=true; shift ;;
    --repo) GITHUB_REPO="${2:?missing repo}"; shift 2 ;;
    --github-token-file) TOKEN_FILE="${2:?missing token file}"; shift 2 ;;
    *) echo "未知参数: $1" >&2; exit 1 ;;
  esac
done

if [[ $(id -u) -ne 0 ]]; then
  echo '请使用 root / sudo 运行：sudo bash infra/selfhost/scripts/enable-updater.sh --approve' >&2
  exit 1
fi

if [[ "$APPROVE" != "true" ]]; then
  cat >&2 <<'USAGE'
此脚本将为当前 CCVV AILAB 宿主机一键安装/切换「GitHub Release + GHCR 不可变镜像」一键更新代理：
  1. 部署最新 infra/updater/agent.py 至 /usr/local/lib/ailab-updater/
  2. 生成或平滑迁移 /var/lib/ailab-updater/config.json 为 github-release 模式（无需离线私钥）
  3. 同步 /var/lib/ailab-updater/state.json 基线版本与当前运行镜像（保留历史与备份）
  4. 启动并启用 systemd 服务 ailab-updater.service
  5. 在 .env 中开启 NP_UPDATE_ENABLED=true 并平滑重建 core 容器（不重启数据库与业务插件）

确认后请运行：
  sudo bash infra/selfhost/scripts/enable-updater.sh --approve [--repo owner/repo] [--github-token-file /path/to/token]
USAGE
  exit 1
fi

[[ -f .env && -f compose.yaml && -f package.json ]] || { echo '未找到 .env / compose.yaml / package.json' >&2; exit 1; }
PROJECT_ROOT="$(pwd -P)"

echo '[1/4] 安装更新代理并配置 github-release 模式...'
PROJECT_ROOT="$PROJECT_ROOT" GITHUB_REPO="$GITHUB_REPO" TOKEN_FILE="$TOKEN_FILE" python3 - <<'PY'
import json, os, re, secrets, subprocess
from pathlib import Path
import sys

root = Path(os.environ['PROJECT_ROOT']).resolve()
sys.path.insert(0, str(root / 'infra/updater'))
from agent import atomic, dump, require, VERSION, IMAGE, GITHUB_REPO as REPO_RE, Host

repo = os.environ['GITHUB_REPO'].strip()
token_file = os.environ.get('TOKEN_FILE', '').strip()
require(REPO_RE.fullmatch(repo), 'GITHUB_REPO_INVALID')
owner = repo.split('/')[0].lower()

env_vals = {}
for line in (root / '.env').read_text('utf-8').splitlines():
    if not line.strip() or line.lstrip().startswith('#'):
        continue
    k, v = line.split('=', 1)
    env_vals[k] = v

origin = env_vals.get('NP_PUBLIC_ORIGIN', '')
core_image = env_vals.get('NP_CORE_IMAGE', '')
require(origin.startswith('https://'), 'ORIGIN_INVALID')
require(IMAGE.fullmatch(core_image) and not core_image.endswith('0' * 64), 'BASELINE_IMAGE_REQUIRED')

pkg_version = json.loads((root / 'package.json').read_text('utf-8'))['version']
require(VERSION.fullmatch(pkg_version), 'VERSION_INVALID')

# Detect whether the currently running core container used compose.database.yaml overlay
database_overlay = False
try:
    cid = subprocess.run(
        ['docker', 'compose', '--project-directory', str(root), 'ps', '-q', 'core'],
        capture_output=True, text=True, timeout=15
    ).stdout.strip().splitlines()
    if len(cid) == 1:
        labels = json.loads(subprocess.run(
            ['docker', 'inspect', cid[0]], capture_output=True, text=True, check=True, timeout=15
        ).stdout)[0]['Config']['Labels']
        files = labels.get('com.docker.compose.project.config_files', '').split(',')
        database_overlay = any(Path(f).name == 'compose.database.yaml' for f in files if f)
except Exception:
    database_overlay = False

cfg = {
    'project': str(root),
    'origin': origin,
    'feedMode': 'github-release',
    'githubRepo': repo,
    'repositories': {
        'core': [f'ghcr.io/{owner}/ccvv-ailab-core'],
        'worker': [f'ghcr.io/{owner}/ccvv-ailab-worker'],
        'runtime': [f'ghcr.io/{owner}/ailab-node22-v1'],
    },
    'databaseOverlay': database_overlay,
}
if token_file:
    p = Path(token_file)
    require(p.is_file(), 'GITHUB_TOKEN_NOT_FOUND')
    cfg['githubTokenFile'] = str(p.resolve())

home = Path('/var/lib/ailab-updater')
code = Path('/usr/local/lib/ailab-updater')
unit = Path('/etc/systemd/system/ailab-updater.service')
ipc = root / 'runtime/updater-ipc'

os.umask(0o077)
home.mkdir(mode=0o700, exist_ok=True)
(home / 'backups').mkdir(mode=0o700, exist_ok=True)
code.mkdir(mode=0o755, exist_ok=True)
ipc.mkdir(mode=0o750, parents=True, exist_ok=True)
os.chown(ipc, 0, 1000)
os.chmod(ipc, 0o750)

if not (ipc / 'token').exists():
    atomic(ipc / 'token', secrets.token_bytes(32), 0o440)
    os.chown(ipc / 'token', 0, 1000)

state_path = home / 'state.json'
if state_path.exists():
    state = json.loads(state_path.read_text('utf-8'))
else:
    state = {'sequence': 0, 'highest': 0, 'history': []}

state['version'] = pkg_version
state['coreImage'] = core_image
state['deploymentMode'] = 'github-release'
state.setdefault('sequence', 0)
state.setdefault('highest', 0)
state.setdefault('history', [])

dump(home / 'config.json', cfg)
dump(state_path, state)
atomic(code / 'agent.py', (root / 'infra/updater/agent.py').read_bytes(), 0o644)
atomic(unit, ('''[Unit]
Description=CCVV AILAB privileged update agent
After=docker.service network-online.target
Requires=docker.service
[Service]
Type=simple
User=root
ExecStart=/usr/bin/python3 /usr/local/lib/ailab-updater/agent.py --home /var/lib/ailab-updater
Restart=on-failure
RestartSec=5
UMask=0077
NoNewPrivileges=true
MemoryMax=192M
CPUQuota=50%
TimeoutStopSec=35
[Install]
WantedBy=multi-user.target
''').encode(), 0o644)
print(f'已写入更新代理配置：repo={repo}, version={pkg_version}, databaseOverlay={database_overlay}')
PY

echo '[2/4] 同步 .env 开启 NP_UPDATE_ENABLED=true...'
python3 - <<'PY'
import os
from pathlib import Path

env_path = Path('.env')
lines = env_path.read_text('utf-8').splitlines()
found = False
out = []
for line in lines:
    if line.startswith('NP_UPDATE_ENABLED='):
        out.append('NP_UPDATE_ENABLED=true')
        found = True
    else:
        out.append(line)
if not found:
    out.append('NP_UPDATE_ENABLED=true')

tmp = env_path.with_name('.env.tmp')
fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
with os.fdopen(fd, 'w', encoding='utf-8') as f:
    f.write('\n'.join(out) + '\n')
os.replace(tmp, env_path)
PY

echo '[3/4] 启动/重启 systemd 服务 ailab-updater...'
systemctl daemon-reload
systemctl enable ailab-updater
systemctl restart ailab-updater
systemctl is-active --quiet ailab-updater

echo '[4/4] 平滑重建 core 容器以启用后台「系统更新」面板（不影响数据库和业务插件）...'
docker compose up -d --no-deps --force-recreate core

cat <<'DONE'
完成！AILAB 宿主机已切换至 GitHub Release + GHCR 不可变镜像更新模式：
  - 管理后台「系统更新」可直接检查新版本、一键升级与一键回滚
  - 宿主机命令行也可随时运行：
      sudo bash infra/selfhost/scripts/upgrade-platform.sh --latest
      sudo bash infra/selfhost/scripts/upgrade-platform.sh --rollback
DONE
