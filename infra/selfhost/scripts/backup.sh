#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../../.."; umask 077
mkdir -p runtime/backups
name="runtime/backups/next-platform-$(date -u +%Y%m%dT%H%M%SZ).dump"
tmp="$name.tmp"; trap 'rm -f "$tmp"' EXIT
docker compose exec -T db pg_dump -U postgres -d next_platform -Fc > "$tmp"
[[ -s "$tmp" ]] || { echo 'Empty dump'; exit 1; }
mv "$tmp" "$name"; sha256sum "$name" > "$name.sha256"; printf 'Backup: %s\nCopy encrypted off-host; test restore on a separate PostgreSQL instance.\n' "$name"
