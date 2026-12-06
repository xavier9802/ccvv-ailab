#!/usr/bin/env bash
# Explicit operator-only setup. Does not change unrelated databases or create app DBs.
set -euo pipefail
cd "$(dirname "$0")/../../.."
[[ $(id -u) = 0 ]] || { echo 'Run as root after DB backup and operator approval'; exit 1; }
[[ "${1:-}" == '--approve-dedicated-instance' ]] || { echo 'Review the dedicated PG instance and back up; pass --approve-dedicated-instance only after approval'; exit 1; }
[[ -f .env && -d runtime/policy && -d runtime/installer ]] || { echo 'Installer preparation required'; exit 1; }
# Read the existing DB password without sourcing shell code or printing it.
python3 - <<'PY'
from pathlib import Path
import re, os
values=[x.split('=',1)[1] for x in Path('.env').read_text().splitlines() if x.startswith('NP_PG_ADMIN_PASSWORD=')]
if len(values)!=1 or not re.fullmatch(r'[a-fA-F0-9]{32,128}',values[0]): raise SystemExit('Review existing password format and create root-only db-admin-url manually')
p=Path('runtime/policy/db-admin-url')
fd=os.open(p,os.O_WRONLY|os.O_CREAT|os.O_EXCL,0o400)
with os.fdopen(fd,'w') as f: f.write('postgresql://postgres:'+values[0]+'@db:5432/postgres\n')
PY
# This intentionally modifies only the standard maintenance DBs after explicit approval.
docker compose exec -T db psql -X -v ON_ERROR_STOP=1 -U postgres -d postgres <<'SQL'
REVOKE CONNECT, TEMPORARY ON DATABASE postgres FROM PUBLIC;
REVOKE CONNECT, TEMPORARY ON DATABASE template1 FROM PUBLIC;
SELECT datname FROM pg_database d CROSS JOIN LATERAL aclexplode(COALESCE(d.datacl,acldefault('d',d.datdba))) a WHERE d.datallowconn AND a.grantee=0 AND a.privilege_type='CONNECT';
SQL
install -d -m 0700 runtime/installer/db-secrets
printf '%s\n' 'Inspect remaining PUBLIC CONNECT rows; provisioning refuses if any remain. Use compose.database.yaml only after security and readiness tests. Keep DB admin URL and backups private.'
