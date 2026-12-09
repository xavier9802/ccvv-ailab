#!/usr/bin/env bash
# Idempotent one-command setup/migration for AILAB Host Update Agent (github-release mode
# with full host-side SLSA Build Provenance verification via /usr/bin/gh + trusted root).
set -euo pipefail
cd "$(dirname "$0")/../../.."

APPROVE=false
GITHUB_REPO="xavier9802/ccvv-ailab"
GITHUB_REPO_ID="1485355549"
TOKEN_FILE=""
REFRESH_ROOT=false

while [[ $# -gt 0 ]]; do
  case "$1" in
    --approve) APPROVE=true; shift ;;
    --repo) GITHUB_REPO="${2:?missing repo}"; shift 2 ;;
    --repo-id) GITHUB_REPO_ID="${2:?missing repo id}"; shift 2 ;;
    --github-token-file) TOKEN_FILE="${2:?missing token file}"; shift 2 ;;
    --refresh-trusted-root) REFRESH_ROOT=true; shift ;;
    *) echo "未知参数: $1" >&2; exit 1 ;;
  esac
done

if [[ $(id -u) -ne 0 ]]; then
  echo '请使用 root / sudo 运行：sudo bash infra/selfhost/scripts/enable-updater.sh --approve' >&2
  exit 1
fi

if [[ "$APPROVE" != "true" ]]; then
  cat >&2 <<'USAGE'
此脚本将为当前 CCVV AILAB 宿主机一键安装/切换「GitHub Release + GHCR 不可变镜像 + SLSA 来源证明验签」更新代理：
  1. 校验 root 拥有的 /usr/bin/gh 及 attestation verify 能力，并初始化/保留 /var/lib/ailab-updater/direct-trusted-root.jsonl
  2. 部署最新 infra/updater/agent.py 至 /usr/local/lib/ailab-updater/
  3. 生成或平滑迁移 /var/lib/ailab-updater/config.json 为 github-release 模式（绑定固定仓库 ID 与工作流验签）
  4. 同步 /var/lib/ailab-updater/state.json 基线版本与当前运行镜像（保留历史与备份）
  5. 开启 NP_UPDATE_ENABLED=true、启动 ailab-updater.service 并平滑重建 core（不重启数据库与业务插件）

确认后请运行：
  sudo bash infra/selfhost/scripts/enable-updater.sh --approve [--repo owner/repo --repo-id ID] [--github-token-file /path/to/token] [--refresh-trusted-root]
USAGE
  exit 1
fi

[[ -f .env && -f compose.yaml && -f package.json ]] || { echo '未找到 .env / compose.yaml / package.json' >&2; exit 1; }
PROJECT_ROOT="$(pwd -P)"

echo '[1/4] 校验 /usr/bin/gh、来源证明信任根并写入更新代理配置...'
PROJECT_ROOT="$PROJECT_ROOT" GITHUB_REPO="$GITHUB_REPO" GITHUB_REPO_ID="$GITHUB_REPO_ID" TOKEN_FILE="$TOKEN_FILE" REFRESH_ROOT="$REFRESH_ROOT" python3 - <<'PY'
import json, os, re, secrets, subprocess, sys
from pathlib import Path

root = Path(os.environ['PROJECT_ROOT']).resolve()
sys.path.insert(0, str(root / 'infra/updater'))
from agent import (
    atomic,
    dump,
    require,
    root_file,
    VERSION,
    IMAGE,
    GITHUB_REPO as REPO_RE,
    GITHUB_REPO_ID_RE,
    DIRECT_REPO,
    DIRECT_REPO_ID,
)

repo = os.environ['GITHUB_REPO'].strip()
repo_id = os.environ['GITHUB_REPO_ID'].strip()
token_file = os.environ.get('TOKEN_FILE', '').strip()
refresh_root = os.environ.get('REFRESH_ROOT') == 'true'

require(REPO_RE.fullmatch(repo), 'GITHUB_REPO_INVALID')
if repo == DIRECT_REPO and not repo_id:
    repo_id = DIRECT_REPO_ID
require(GITHUB_REPO_ID_RE.fullmatch(repo_id), 'GITHUB_REPO_ID_REQUIRED')
owner = repo.split('/')[0].lower()

gh = Path('/usr/bin/gh')
require(gh.is_file() and root_file(gh), 'GITHUB_CLI_REQUIRED')
helptext = subprocess.run(
    [str(gh), 'attestation', 'verify', '--help'],
    capture_output=True, text=True, check=True, timeout=15
).stdout
require(
    all(flag in helptext for flag in ('--source-digest', '--source-ref', '--custom-trusted-root', '--cert-identity', '--deny-self-hosted-runners')),
    'GH_ATTESTATION_VERSION_REQUIRED',
)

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

# Detect whether the currently running core container uses compose.database.yaml overlay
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
    'githubRepoId': repo_id,
    'repositories': {
        'core': [f'ghcr.io/{owner}/ccvv-ailab-core'],
        'worker': [f'ghcr.io/{owner}/ccvv-ailab-worker'],
        'runtime': [f'ghcr.io/{owner}/ailab-node22-v1'],
    },
    'databaseOverlay': database_overlay,
}
if token_file:
    p = Path(token_file)
    require(p.is_file() and root_file(p), 'GITHUB_TOKEN_UNSAFE')
    cfg['githubTokenFile'] = str(p.resolve())

home = Path('/var/lib/ailab-updater')
code = Path('/usr/local/lib/ailab-updater')
unit = Path('/etc/systemd/system/ailab-updater.service')
ipc = root / 'runtime/updater-ipc'
trust_root = home / 'direct-trusted-root.jsonl'

os.umask(0o077)
home.mkdir(mode=0o700, exist_ok=True)
(home / 'backups').mkdir(mode=0o700, exist_ok=True)
code.mkdir(mode=0o755, exist_ok=True)
ipc.mkdir(mode=0o750, parents=True, exist_ok=True)
os.chown(ipc, 0, 1000)
os.chmod(ipc, 0o750)

if refresh_root or not trust_root.exists():
    roots = subprocess.run([str(gh), 'attestation', 'trusted-root'], capture_output=True, check=True, timeout=120).stdout
    require(0 < len(roots) <= 2 * 1024 * 1024, 'TRUSTED_ROOT_SIZE')
    for line in roots.splitlines():
        require(isinstance(json.loads(line), dict), 'TRUSTED_ROOT_FORMAT')
    atomic(trust_root, roots, 0o600)
    print('已刷新 GitHub Attestation 本地信任根：/var/lib/ailab-updater/direct-trusted-root.jsonl')
else:
    require(root_file(trust_root), 'TRUSTED_ROOT_UNSAFE')
    print('已复用现有 root 信任根：/var/lib/ailab-updater/direct-trusted-root.jsonl')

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
print(f'已写入更新代理配置：repo={repo} (id={repo_id}), version={pkg_version}, databaseOverlay={database_overlay}')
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

echo '[4/4] 按当前 Compose 配置平滑重建 core 容器以启用后台「系统更新」面板...'
USE_DB_OVERLAY="$(python3 -c 'import json; print("true" if json.loads(open("/var/lib/ailab-updater/config.json").read()).get("databaseOverlay") else "false")')"
if [[ "$USE_DB_OVERLAY" == "true" ]]; then
  docker compose -f compose.yaml -f compose.database.yaml up -d --no-deps --force-recreate core
else
  docker compose -f compose.yaml up -d --no-deps --force-recreate core
fi

cat <<'DONE'
完成！AILAB 宿主机已切换至「GitHub Release + GHCR 不可变镜像 + SLSA 来源证明验签」更新模式：
  - 每次更新均在宿主机通过 /usr/bin/gh 与本地信任根校验 SLSA Build Provenance（绑定固定仓库 ID 与 release-images.yml）
  - 管理后台「系统更新」可直接检查新版本、一键升级与一键回滚
  - 宿主机命令行也可随时运行：
      sudo bash infra/selfhost/scripts/upgrade-platform.sh --latest
      sudo bash infra/selfhost/scripts/upgrade-platform.sh --rollback
DONE
