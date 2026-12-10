#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "$SCRIPT_DIR/../../.." && pwd)"

usage() {
  cat <<'EOF'
CCVV AILAB Host Operations CLI (v1.0)

Usage:
  bash infra/selfhost/scripts/ailab-host.sh <command> [options]

Commands:
  init [--with-plugin-mode] [--approve]
      Run configure.py (if .env is missing) and install.sh.
      Optionally run enable-plugin-mode.sh when --with-plugin-mode --approve is passed.

  doctor
      Run host diagnostics (OS, memory, disk, Docker, containers, listeners, clock)
      and verify AILAB Core / Installer / Policy / Profile readiness.

  backup
      Run PostgreSQL full backup (runtime/backups/*.dump + .sha256) and print
      off-host backup checklist.

  plugin-mode [--approve]
      Delegate to infra/selfhost/scripts/enable-plugin-mode.sh.

  updater
      Delegate to infra/selfhost/scripts/enable-updater.sh.

  help
      Show this usage summary.
EOF
}

cmd="${1:-help}"
shift || true

case "$cmd" in
  init)
    with_plugin=0
    approve_flag=""
    for arg in "$@"; do
      case "$arg" in
        --with-plugin-mode) with_plugin=1 ;;
        --approve) approve_flag="--approve" ;;
        *) echo "Unknown option for init: $arg" >&2; exit 2 ;;
      esac
    done
    cd "$ROOT_DIR"
    if [[ ! -f .env || ! -f runtime/routes/core.yml ]]; then
      echo "[ailab-host] Running configure.py ..."
      python3 "$SCRIPT_DIR/configure.py"
    else
      echo "[ailab-host] Existing .env and runtime/routes/core.yml detected; skipping configure.py."
    fi
    echo "[ailab-host] Starting core stack via install.sh ..."
    bash "$SCRIPT_DIR/install.sh"
    if [[ "$with_plugin" -eq 1 ]]; then
      if [[ -z "$approve_flag" ]]; then
        echo "[ailab-host] --with-plugin-mode requires explicit --approve confirmation." >&2
        exit 2
      fi
      echo "[ailab-host] Enabling plugin mode ..."
      bash "$SCRIPT_DIR/enable-plugin-mode.sh" --approve
    fi
    ;;

  doctor)
    bash "$SCRIPT_DIR/doctor.sh"
    cd "$ROOT_DIR"
    printf '\n--- AILAB Self-Host Checks ---\n'
    [[ -f .env ]] && echo "env: OK (.env present)" || echo "env: MISSING (.env)"
    [[ -f runtime/routes/core.yml ]] && echo "core route: OK" || echo "core route: MISSING"
    [[ -f runtime/policy/installer-trust.json ]] && echo "installer trust policy: OK" || echo "installer trust policy: NOT CONFIGURED"
    if [[ -f .env ]]; then
      profile="$(grep -E '^NP_HOST_PROFILE=' .env | tail -n 1 | cut -d= -f2- || true)"
      echo "host profile: ${profile:-lite-2c2g (default)}"
    fi
    if command -v curl >/dev/null 2>&1; then
      if curl -fsS --max-time 3 http://127.0.0.1:3000/api/health >/dev/null 2>&1; then
        echo "local core health: OK"
      else
        echo "local core health: unreachable on 127.0.0.1:3000 (normal if core is container-internal)"
      fi
    fi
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
