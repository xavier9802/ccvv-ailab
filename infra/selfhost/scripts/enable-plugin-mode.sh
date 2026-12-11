#!/usr/bin/env bash
# Idempotent one-command setup for AILAB zero-code Plugin ZIP 2.0 mode
# (including stateful PostgreSQL provisioning, automatic directory /data storage,
# automatic encrypted app configuration ingress, and optional Runtime image binding).
set -euo pipefail
cd "$(dirname "$0")/../../.."

APPROVE=false
RUNTIME_IMAGE=""

while [[ $# -gt 0 ]]; do
  case "$1" in
    --approve) APPROVE=true; shift ;;
    --runtime-image)
      RUNTIME_IMAGE="${2:?--runtime-image 需要传入不可变镜像摘要 (... @sha256:...)}"
      shift 2
      ;;
    -h|--help)
      APPROVE=false
      break
      ;;
    *)
      echo "未知参数: $1" >&2
      exit 2
      ;;
  esac
done

if [[ $(id -u) -ne 0 ]]; then
  echo '请使用 root / sudo 在宿主机上运行此脚本：sudo bash infra/selfhost/scripts/enable-plugin-mode.sh --approve' >&2
  exit 1
fi

if [[ "$APPROVE" != 'true' ]]; then
  cat >&2 <<'USAGE'
此脚本将为当前 CCVV AILAB 自托管实例一键开启免签名插件直装模式（Plugin ZIP 2.0）：
  1. 初始化 runtime/installer 目录结构与权限
  2. 在 runtime/policy/installer-trust.json 中开启：
     - enableNativeV5
     - enableConfigIngress
     - allowAdminUnsignedStateful
     - allowAdminUnsignedStorageDirectory
     （传入 --runtime-image 时同步拉取并绑定受信任的 ailab-node22-v1 运行底座）
  3. 在 .env 中开启 NP_INSTALLER_ENABLED=true / NP_APP_CONFIG_UI_ENABLED=true 与 NP_INSTALLER_HOST_ROOT
  4. 初始化 runtime/policy/db-admin-url (0400) 并收紧 PostgreSQL 默认库 PUBLIC CONNECT 权限
  5. 以统一 compose.yaml + --profile installer 启动/刷新 db、core、installer 容器

确认操作前建议先备份数据库；确认后请运行：
  sudo bash infra/selfhost/scripts/enable-plugin-mode.sh --approve [--runtime-image ghcr.io/.../ailab-node22-v1@sha256:...]
USAGE
  exit 1
fi

[[ -f .env && -f compose.yaml ]] || { echo '未找到 .env 或 compose.yaml，请先完成平台基础初始化。' >&2; exit 1; }
HOST_ROOT="$(pwd -P)/runtime/installer"
[[ "$HOST_ROOT" =~ ^/[a-zA-Z0-9._/-]+$ ]] || { echo "不支持的宿主机路径: $HOST_ROOT" >&2; exit 1; }

if [[ -n "$RUNTIME_IMAGE" ]]; then
  RUNTIME_IMAGE="$RUNTIME_IMAGE" python3 - <<'PY'
import os, re
ref = os.environ['RUNTIME_IMAGE'].strip()
pat = re.compile(r'^[a-z0-9][a-z0-9.:-]*/[a-z0-9][a-z0-9._/-]*@sha256:[a-f0-9]{64}$')
if not pat.fullmatch(ref) or ref.endswith('0' * 64) or ref.split('/')[0].endswith('.invalid'):
    raise SystemExit(f'非法的不可变 Runtime 镜像摘要: {ref}')
PY
  echo "[0/5] 拉取受信任的 Node.js 22 插件运行底座：${RUNTIME_IMAGE}"
  docker pull --platform linux/amd64 "$RUNTIME_IMAGE"
fi

echo '[1/5] 初始化宿主机 installer 目录权限...'
install -d -m 0755 runtime/policy runtime/installer runtime/installer/releases runtime/installer/static runtime/installer/static/apps
install -d -m 0700 runtime/installer/staging runtime/installer/archives runtime/installer/db-secrets runtime/installer/app-config
install -d -m 0750 -o 1000 -g 1000 runtime/installer/incoming

echo '[2/5] 更新 runtime/policy/installer-trust.json 策略...'
RUNTIME_IMAGE="$RUNTIME_IMAGE" python3 - <<'PY'
import json, os
from pathlib import Path

p = Path('runtime/policy/installer-trust.json')
if p.exists():
    data = json.loads(p.read_text('utf-8'))
    if not isinstance(data, dict):
        raise SystemExit('installer-trust.json 必须是 JSON 对象')
else:
    data = {}

data.setdefault('keys', [])
data.setdefault('runtimes', {})
data['enableNativeV5'] = True
data['enableConfigIngress'] = True
data['allowAdminUnsignedStateful'] = True
data['allowAdminUnsignedStorageDirectory'] = True

new_runtime = os.environ.get('RUNTIME_IMAGE', '').strip()
if new_runtime:
    prev_runtime = data['runtimes'].get('ailab-node22-v1')
    if prev_runtime and prev_runtime != new_runtime:
        history = data.setdefault('runtimeHistory', {}).setdefault('ailab-node22-v1', [])
        if prev_runtime not in history:
            history.append(prev_runtime)
        history = [r for r in history if r != new_runtime]
        if len(history) > 8:
            raise SystemExit('runtimeHistory["ailab-node22-v1"] 超过 8 条历史上限，请先清理无用旧插件底座')
        data['runtimeHistory']['ailab-node22-v1'] = sorted(set(history))
    data['runtimes']['ailab-node22-v1'] = new_runtime

tmp = p.with_suffix('.json.tmp')
fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
with os.fdopen(fd, 'w', encoding='utf-8') as f:
    json.dump(data, f, indent=2, ensure_ascii=False)
    f.write('\n')
os.replace(tmp, p)

runtime_ref = data.get('runtimes', {}).get('ailab-node22-v1')
if not runtime_ref:
    print('警告：runtime/policy/installer-trust.json 尚未配置 runtimes["ailab-node22-v1"]，请补充已批准的 Node.js 22 不可变镜像摘要（...@sha256:...）。')
else:
    print(f'已绑定 Node.js 22 运行时镜像：{runtime_ref}')
PY

echo '[3/5] 同步 .env 安装器开关与宿主目录...'
HOST_ROOT="$HOST_ROOT" python3 - <<'PY'
import os
from pathlib import Path

host_root = os.environ['HOST_ROOT']
env_path = Path('.env')
lines = env_path.read_text('utf-8').splitlines()
updates = {
    'NP_INSTALLER_ENABLED': 'true',
    'NP_APP_CONFIG_UI_ENABLED': 'true',
    'NP_DATABASE_PROVISIONING': 'true',
    'NP_INSTALLER_HOST_ROOT': host_root,
}
seen = set()
out = []
for line in lines:
    matched = False
    for k, v in updates.items():
        if line.startswith(k + '='):
            out.append(f'{k}={v}')
            seen.add(k)
            matched = True
            break
    if not matched:
        out.append(line)
for k, v in updates.items():
    if k not in seen:
        out.append(f'{k}={v}')

tmp = env_path.with_name('.env.tmp')
fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
with os.fdopen(fd, 'w', encoding='utf-8') as f:
    f.write('\n'.join(out) + '\n')
os.replace(tmp, env_path)
PY

echo '[4/5] 准备独立数据库自动分配凭据并收紧 PUBLIC CONNECT...'
python3 - <<'PY'
import os, re
from pathlib import Path

p = Path('runtime/policy/db-admin-url')
if p.exists():
    os.chmod(p, 0o400)
    print('已存在 runtime/policy/db-admin-url，保持原有凭据并确认 0400 权限。')
else:
    values = [x.split('=', 1)[1].strip() for x in Path('.env').read_text('utf-8').splitlines() if x.startswith('NP_PG_ADMIN_PASSWORD=')]
    if len(values) != 1 or not re.fullmatch(r'[a-fA-F0-9]{32,128}', values[0]):
        raise SystemExit('请核对 .env 中的 NP_PG_ADMIN_PASSWORD 格式（32-128 位十六进制），或手动创建 0400 权限的 runtime/policy/db-admin-url。')
    fd = os.open(p, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o400)
    with os.fdopen(fd, 'w', encoding='utf-8') as f:
        f.write('postgresql://postgres:' + values[0] + '@db:5432/postgres\n')
    print('已生成 runtime/policy/db-admin-url (0400)。')
PY

docker compose up -d db
docker compose exec -T db psql -X -v ON_ERROR_STOP=1 -U postgres -d postgres <<'SQL'
REVOKE CONNECT, TEMPORARY ON DATABASE postgres FROM PUBLIC;
REVOKE CONNECT, TEMPORARY ON DATABASE template1 FROM PUBLIC;
DO $$
DECLARE
  db_name text;
BEGIN
  FOR db_name IN SELECT datname FROM pg_database WHERE datname IN ('next_platform', 'ailab') LOOP
    EXECUTE format('REVOKE CONNECT, TEMPORARY ON DATABASE %I FROM PUBLIC', db_name);
  END LOOP;
END $$;
SELECT datname AS remaining_public_connect_db
FROM pg_database d
CROSS JOIN LATERAL aclexplode(COALESCE(d.datacl, acldefault('d', d.datdba))) a
WHERE d.datallowconn AND a.grantee = 0 AND a.privilege_type = 'CONNECT';
SQL

echo '[5/5] 启动/刷新 db、core 与 installer（已统一使用主 compose.yaml）...'
docker compose --profile installer up -d db core installer

cat <<'DONE'
完成！当前实例已开启 AILAB 极简插件直装模式（Plugin ZIP 2.0）：
  - 免签名 Plugin ZIP 2.0 直装（含自动加密配置通道）
  - 有状态插件支持：独立 PostgreSQL 数据库自动创建 + 目录级持久化存储 /data 自动创建
下一步：刷新 AILAB 管理后台「应用管理」，直接上传插件 .zip 即可。
注意：若上面提示剩余 remaining_public_connect_db 非空，请先人工核对并收紧对应数据库的 PUBLIC CONNECT 权限。
DONE
