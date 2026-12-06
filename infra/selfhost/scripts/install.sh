#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../../.."
[[ -f .env && -f runtime/routes/core.yml ]] || { echo 'Run configure.py first'; exit 1; }
[[ -f runtime/policy/approved.json ]] || { echo 'Approval policy missing'; exit 1; }
# Never echo compose config: it contains secrets.
docker compose config --quiet
docker compose pull db core gateway
docker compose up -d --wait --wait-timeout 180 db core gateway
docker compose ps
printf '\nCheck DNS, TLS, /api/ready, / and /admin from the configured origin. Managed mode is not started by this script.\n'
