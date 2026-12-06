#!/usr/bin/env bash
# Offline consistent snapshot: operator must quiesce Core/Worker and managed applications first.
set -euo pipefail
cd "$(dirname "$0")/../../.."
[[ $(id -u) = 0 && "${1:-}" == '--confirm-quiescent' ]] || { echo 'Root only; stop Core, workers and business writers before approving --confirm-quiescent'; exit 1; }
[[ -f .env && -d runtime/installer ]] || { echo 'Existing installation required'; exit 1; }
for service in core worker installer; do
 if [[ -n "$(docker compose ps -q --status running "$service")" ]]; then echo "$service must be stopped"; exit 1; fi
done
# Stop only your own applications through authorized maintenance; this script never stops containers.
[[ -z "$(docker ps -q --filter label=np.managed=1)" ]] || { echo 'Managed containers still running'; exit 1; }
[[ -n "$(docker compose ps -q --status running db)" ]] || { echo 'PostgreSQL must be running'; exit 1; }
umask 077
mkdir -p runtime/backups
out="runtime/backups/ailab-$(date -u +%Y%m%dT%H%M%SZ)"
mkdir -m 0700 "$out"; trap 'echo "Snapshot incomplete; preserve for review: $out" >&2' ERR
# Includes cluster role hashes and application data: private, never upload to public storage.
docker compose exec -T db pg_dumpall -U postgres > "$out/postgres.sql"
[[ -s "$out/postgres.sql" ]]
tar -czf "$out/files.tar.gz" .env runtime/installer runtime/routes runtime/policy
(cd "$out" && sha256sum postgres.sql files.tar.gz > SHA256SUMS)
printf 'Snapshot: %s\nContains private credentials and data. Encrypt off-host; test restore in an isolated instance.\n' "$out"
