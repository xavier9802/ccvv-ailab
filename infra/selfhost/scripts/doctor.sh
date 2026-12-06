#!/usr/bin/env bash
set -euo pipefail
printf '\n--- Host ---\n'; uname -m; cat /etc/os-release; nproc; free -h; df -h /; swapon --show
printf '\n--- Docker ---\n'; docker --version; docker compose version; docker info --format '{{.ServerVersion}} {{.Architecture}} {{.CgroupVersion}}'; docker ps --format 'table {{.Names}}\t{{.Status}}\t{{.Ports}}'; docker system df
printf '\n--- Listeners ---\n'; ss -lnt
printf '\n--- Clock ---\n'; timedatectl status || true
