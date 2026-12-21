#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "$SCRIPT_DIR/../../.." && pwd)"

usage() {
  cat <<'EOF'
CCVV AILAB Host Operations & Installer CLI (v1.0.2+)

Usage:
  sudo bash infra/selfhost/scripts/ailab-host.sh <command> [options]

Commands:
  preflight
      Read-only check of OS/arch, CPU/RAM/disk, recommended host profile,
      Docker/Compose/Python3/gh availability, ports 80/443, and existing config.

  init [options]
      Idempotent one-command setup for a fresh Linux AMD64 server:
        1. Run preflight checks
        2. Fetch & SLSA-verify official GitHub Release digests (Core/Worker/Runtime)
        3. Generate .env (auto-detecting NP_HOST_PROFILE) & Traefik HTTPS route
        4. Start DB, Core & HTTPS Gateway
        5. Enable Plugin ZIP 2.0 + Runtime (ailab-node22-v1) + System Updater
           (pass --core-only to install DB/Core/Gateway only)
      Safe to re-run after fixing network/DNS/ports: never overwrites existing .env.

      Options:
        --version <vX.Y.Z|latest>   Target release tag (default: v<package.json version>)
        --domain <fqdn>             Public hostname (DNS A already pointed to host)
        --email <email>             ACME contact email for HTTPS certificate
        --profile <profile>         lite-2c2g | standard-4c8g | pro-8c16g | auto
        --password-file <path>      0400/0600 file containing initial admin password
        --github-token-file <path>  Optional 0400/0600 GitHub token file
        --core-only                 Install Core/DB/Gateway only (skip plugin & updater)
        --skip-updater              Skip enabling ailab-updater.service
        --with-plugin-mode          Backward-compatible alias (plugin mode is default)
        --approve, --yes            Skip interactive confirmation prompt

  doctor
      Run host & AILAB diagnostics (system, Docker, .env, profile, runtime,
      containers, updater service, HTTPS /api/ready, Docker disk usage).

  backup
      Run PostgreSQL full backup (runtime/backups/*.dump + .sha256) and print
      off-host backup checklist.

  plugin-mode [--approve] [--runtime-image <repo@sha256:...>]
      Delegate to infra/selfhost/scripts/enable-plugin-mode.sh.

  updater [--approve] [options]
      Delegate to infra/selfhost/scripts/enable-updater.sh.

  help
      Show this usage summary.
EOF
}

detect_package_version() {
  python3 - "$ROOT_DIR/package.json" <<'PY'
import json, sys
print(json.loads(open(sys.argv[1], encoding='utf-8').read())['version'])
PY
}

read_env_value() {
  local key="$1"
  local file="$2"
  [[ -f "$file" ]] || return 0
  grep -E "^${key}=" "$file" | tail -n 1 | cut -d= -f2- || true
}

run_preflight() {
  local fail=0
  local os_name arch cpus mem_mib disk_gb profile
  os_name="$(uname -s)"
  arch="$(uname -m)"

  echo '=== CCVV AILAB Host Preflight ==='
  if [[ "$os_name" == 'Linux' && ( "$arch" == 'x86_64' || "$arch" == 'amd64' ) ]]; then
    echo "OS/Arch: OK ($os_name $arch)"
  else
    echo "OS/Arch: UNSUPPORTED ($os_name $arch; Linux x86_64 required)" >&2
    fail=1
  fi

  read -r cpus mem_mib profile < <(python3 - "$SCRIPT_DIR/configure.py" <<'PY'
import importlib.util, sys
spec = importlib.util.spec_from_file_location('cfg', sys.argv[1])
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)
c, m = mod.detect_host_resources()
print(c, m, mod.recommend_host_profile(c, m))
PY
  )
  echo "Hardware: ${cpus} vCPU / ${mem_mib} MiB RAM -> recommended profile: ${profile}"
  if (( mem_mib < 1500 )); then
    echo "Memory: WARN (< 1.5 GiB detected; 2C2G minimum recommended)" >&2
  fi

  disk_gb="$(df -BG "$ROOT_DIR" 2>/dev/null | awk 'NR==2 {gsub(/G/,"",$4); print $4}' || echo '0')"
  if [[ "$disk_gb" =~ ^[0-9]+$ ]] && (( disk_gb >= 10 )); then
    echo "Disk free: OK (${disk_gb} GiB available at $ROOT_DIR)"
  else
    echo "Disk free: LOW (${disk_gb} GiB available; >= 10 GiB free recommended)" >&2
    fail=1
  fi

  if command -v docker >/dev/null 2>&1 && docker info >/dev/null 2>&1; then
    echo "Docker: OK ($(docker --version | head -n 1))"
  else
    echo 'Docker: MISSING or daemon not running (install Docker Engine first: https://docs.docker.com/engine/install/ubuntu/)' >&2
    fail=1
  fi

  if docker compose version >/dev/null 2>&1; then
    echo "Docker Compose: OK ($(docker compose version | head -n 1))"
  else
    echo 'Docker Compose v2: MISSING (install docker-compose-plugin)' >&2
    fail=1
  fi

  if command -v python3 >/dev/null 2>&1; then
    echo "Python 3: OK ($(python3 --version))"
  else
    echo 'Python 3: MISSING' >&2
    fail=1
  fi

  if [[ -x /usr/bin/gh ]] && /usr/bin/gh attestation --help >/dev/null 2>&1; then
    echo "GitHub CLI (/usr/bin/gh): OK ($(/usr/bin/gh --version | head -n 1))"
  else
    echo 'GitHub CLI (/usr/bin/gh): MISSING or too old (required for SLSA provenance verification; install official gh package via apt)' >&2
    fail=1
  fi

  if [[ -f "$ROOT_DIR/.env" ]]; then
    echo "Existing config: DETECTED ($ROOT_DIR/.env will be preserved; init will resume idempotently)"
  else
    echo 'Existing config: CLEAN (fresh installation)'
    if command -v ss >/dev/null 2>&1; then
      local busy_ports
      busy_ports="$(ss -lntH 2>/dev/null | awk '{print $4}' | grep -E ':(80|443)$' || true)"
      if [[ -n "$busy_ports" ]]; then
        echo "Ports 80/443: CONFLICT detected:" >&2
        printf '%s\n' "$busy_ports" >&2
        fail=1
      else
        echo 'Ports 80/443: OK (free)'
      fi
    fi
  fi

  return "$fail"
}

run_doctor() {
  if [[ -f "$SCRIPT_DIR/doctor.sh" ]]; then
    bash "$SCRIPT_DIR/doctor.sh" || true
  fi
  cd "$ROOT_DIR"
  printf '\n--- AILAB Self-Host Checks ---\n'
  [[ -f .env ]] && echo 'env: OK (.env present)' || echo 'env: MISSING (.env)'
  [[ -f runtime/routes/core.yml ]] && echo 'core route: OK' || echo 'core route: MISSING'
  [[ -f runtime/policy/installer-trust.json ]] && echo 'installer trust policy: OK' || echo 'installer trust policy: NOT CONFIGURED'

  if [[ -f .env ]]; then
    local profile origin data_key
    profile="$(read_env_value NP_HOST_PROFILE .env)"
    origin="$(read_env_value NP_PUBLIC_ORIGIN .env)"
    data_key="$(read_env_value NP_DATA_ENCRYPTION_KEY .env)"
    echo "host profile: ${profile:-lite-2c2g (default)}"
    echo "public origin: ${origin:-UNSET}"
    if [[ -n "$data_key" ]]; then
      echo "data encryption key: DEDICATED (NP_DATA_ENCRYPTION_KEY)"
    else
      echo "data encryption key: FALLBACK (NP_SESSION_SECRET; set NP_DATA_ENCRYPTION_KEY to decouple session rotation)"
    fi
  fi

  if [[ -f runtime/policy/installer-trust.json ]]; then
    python3 - <<'PY'
import json
from pathlib import Path
try:
    data = json.loads(Path('runtime/policy/installer-trust.json').read_text('utf-8'))
    rt = (data.get('runtimes') or {}).get('ailab-node22-v1', '')
    hist = (data.get('runtimeHistory') or {}).get('ailab-node22-v1', [])
    print(f"plugin runtime (ailab-node22-v1): {rt or 'MISSING'}")
    if hist:
        print(f"plugin runtime history count: {len(hist)}/8")
except Exception as exc:
    print(f"plugin runtime: ERROR ({exc})")
PY
  fi

  if command -v systemctl >/dev/null 2>&1; then
    local updater_state
    updater_state="$(systemctl is-active ailab-updater.service 2>/dev/null || echo 'not-installed')"
    echo "ailab-updater.service: ${updater_state}"
  fi

  if [[ -f .env ]] && command -v docker >/dev/null 2>&1; then
    printf '\n--- Compose Services ---\n'
    docker compose --profile installer ps 2>/dev/null || docker compose ps 2>/dev/null || true
  fi

  if [[ -f .env ]] && command -v curl >/dev/null 2>&1; then
    local origin
    origin="$(read_env_value NP_PUBLIC_ORIGIN .env)"
    if [[ -n "$origin" ]]; then
      if curl -fsS --max-time 5 "${origin}/api/ready" >/dev/null 2>&1; then
        echo "public HTTPS /api/ready: OK (${origin}/api/ready)"
      else
        echo "public HTTPS /api/ready: UNREACHABLE (${origin}/api/ready — check DNS/80/443/TLS)"
      fi
    fi
  fi
}

run_init() {
  local version=""
  local domain=""
  local email=""
  local profile=""
  local password_file=""
  local token_file=""
  local core_only=0
  local skip_updater=0
  local approve=0

  while [[ $# -gt 0 ]]; do
    case "$1" in
      --version) version="${2:?--version requires a value}"; shift 2 ;;
      --domain) domain="${2:?--domain requires a value}"; shift 2 ;;
      --email) email="${2:?--email requires a value}"; shift 2 ;;
      --profile) profile="${2:?--profile requires a value}"; shift 2 ;;
      --password-file) password_file="${2:?--password-file requires a value}"; shift 2 ;;
      --github-token-file) token_file="${2:?--github-token-file requires a value}"; shift 2 ;;
      --core-only) core_only=1; shift ;;
      --skip-updater) skip_updater=1; shift ;;
      --with-plugin-mode) core_only=0; shift ;;
      --approve|--yes) approve=1; shift ;;
      -h|--help) usage; exit 0 ;;
      *) echo "Unknown option for init: $1" >&2; exit 2 ;;
    esac
  done

  if [[ $(id -u) -ne 0 ]]; then
    echo '请使用 root / sudo 运行首装命令：sudo bash infra/selfhost/scripts/ailab-host.sh init' >&2
    exit 1
  fi

  cd "$ROOT_DIR"

  if [[ -z "$version" ]]; then
    version="v$(detect_package_version)"
  fi

  echo '[1/6] 执行宿主机装机预检...'
  if ! run_preflight; then
    echo '预检未通过，请先按上方提示补齐环境或解决端口/磁盘问题后再重试（已安全退出，未改动任何配置）。' >&2
    exit 1
  fi

  echo "[2/6] 获取并校验官方 Release 来源证明（target=${version}）..."
  local resolve_args=(--version "$version")
  [[ -n "$token_file" ]] && resolve_args+=(--github-token-file "$token_file")

  local release_json
  if ! release_json="$(python3 "$SCRIPT_DIR/resolve-release.py" "${resolve_args[@]}")"; then
    echo '官方 Release 获取或 SLSA 来源证明校验失败，已中止安装。' >&2
    exit 1
  fi

  local rel_version rel_tag core_img worker_img runtime_img
  read -r rel_version rel_tag core_img worker_img runtime_img < <(
    RELEASE_JSON="$release_json" python3 - <<'PY'
import json, os
d = json.loads(os.environ['RELEASE_JSON'])
c = d.get('components') or {}
print(d['version'], d['tag'], c.get('core') or '-', c.get('worker') or '-', c.get('runtime') or '-')
PY
  )
  [[ "$runtime_img" == '-' ]] && runtime_img=""
  if [[ "$core_img" == '-' || "$worker_img" == '-' ]]; then
    echo '官方 Release 缺少 Core 或 Worker 不可变镜像摘要，已中止安装。' >&2
    exit 1
  fi

  local mode_desc
  if [[ "$core_only" -eq 1 ]]; then
    mode_desc='CORE_ONLY（仅 DB + Core + HTTPS 网关）'
  elif [[ "$skip_updater" -eq 1 ]]; then
    mode_desc='FULL（DB + Core + HTTPS + Plugin ZIP 2.0，跳过系统更新代理）'
  else
    mode_desc='FULL（DB + Core + HTTPS + Plugin ZIP 2.0 + 系统更新代理）'
  fi

  echo ''
  echo '=== 即将执行的安装计划 ==='
  echo "  项目目录:      $ROOT_DIR"
  echo "  官方版本:      $rel_tag (SLSA 来源证明已通过)"
  echo "  Core 镜像:     $core_img"
  echo "  Worker 镜像:   $worker_img"
  echo "  Runtime 底座:  ${runtime_img:-未包含（将仅保留现有策略）}"
  echo "  安装模式:      $mode_desc"
  echo '=========================='

  if [[ "$approve" -ne 1 ]]; then
    local confirm=""
    read -r -p '确认开始安装？[y/N] ' confirm
    if [[ ! "$confirm" =~ ^[Yy]$ ]]; then
      echo '已取消安装，未做任何更改。'
      exit 0
    fi
  fi

  echo '[3/6] 初始化 .env 与 HTTPS 路由配置...'
  if [[ ! -f .env || ! -f runtime/routes/core.yml ]]; then
    local cfg_args=(--core-image "$core_img" --worker-image "$worker_img")
    [[ -n "$domain" ]] && cfg_args+=(--domain "$domain")
    [[ -n "$email" ]] && cfg_args+=(--email "$email")
    [[ -n "$profile" ]] && cfg_args+=(--profile "$profile")
    [[ -n "$password_file" ]] && cfg_args+=(--password-file "$password_file")
    python3 "$SCRIPT_DIR/configure.py" "${cfg_args[@]}"
  else
    echo '检测到已有 .env 和 runtime/routes/core.yml，保留原配置与凭据，继续幂等续装。'
  fi

  echo '[4/6] 启动数据库、Core 与 HTTPS 网关...'
  bash "$SCRIPT_DIR/install.sh"

  if [[ "$core_only" -eq 0 ]]; then
    echo '[5/6] 启用 Plugin ZIP 2.0 插件直装模式并绑定 Runtime 底座...'
    local plugin_args=(--approve)
    [[ -n "$runtime_img" ]] && plugin_args+=(--runtime-image "$runtime_img")
    bash "$SCRIPT_DIR/enable-plugin-mode.sh" "${plugin_args[@]}"

    if [[ "$skip_updater" -eq 0 ]]; then
      echo '[6/6] 启用系统在线更新代理（SLSA 验签）...'
      local updater_args=(--approve)
      [[ -n "$token_file" ]] && updater_args+=(--github-token-file "$token_file")
      bash "$SCRIPT_DIR/enable-updater.sh" "${updater_args[@]}"
    else
      echo '[6/6] 已按 --skip-updater 跳过更新代理配置（后续可运行 ailab-host.sh updater --approve 启用）。'
    fi
  else
    echo '[5/6] 已按 --core-only 跳过插件模式与更新代理配置。'
  fi

  echo ''
  echo '=== 安装完成，执行最终诊断 ==='
  run_doctor || true

  local final_origin final_profile
  final_origin="$(read_env_value NP_PUBLIC_ORIGIN .env)"
  final_profile="$(read_env_value NP_HOST_PROFILE .env)"
  cat <<EOF

CCVV AILAB ${rel_tag} 部署流程已结束：
  - 门户地址:  ${final_origin}/
  - 管理后台:  ${final_origin}/admin
  - 宿主档位:  ${final_profile:-lite-2c2g}
  - 后续更新:  登录管理后台 -> 系统更新 -> 检查最新版本
  - 备份命令:  sudo bash ${SCRIPT_DIR}/ailab-host.sh backup
EOF
}

cmd="${1:-help}"
shift || true

case "$cmd" in
  preflight)
    run_preflight
    ;;
  init)
    run_init "$@"
    ;;
  doctor)
    run_doctor
    ;;
  backup)
    bash "$SCRIPT_DIR/backup.sh"
    ;;
  plugin-mode)
    bash "$SCRIPT_DIR/enable-plugin-mode.sh" "$@"
    ;;
  updater)
    bash "$SCRIPT_DIR/enable-updater.sh" "$@"
    ;;
  help|-h|--help)
    usage
    ;;
  *)
    echo "Unknown command: $cmd" >&2
    usage >&2
    exit 2
    ;;
esac
