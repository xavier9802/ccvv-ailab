#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

if [[ "${EUID:-$(id -u)}" -ne 0 ]]; then
  echo "Run this one-time installer as root." >&2
  exit 1
fi

: "${NP_PUBLIC_ORIGIN:?Set NP_PUBLIC_ORIGIN to the platform HTTPS origin}"
: "${NP_RELEASE_GITHUB_APP_ID:?Set the GitHub App ID}"
: "${NP_RELEASE_GITHUB_INSTALLATION_ID:?Set the GitHub App installation ID}"
: "${NP_RELEASE_KEY_ID:?Set the existing Update Agent trusted key ID}"
: "${RELEASE_PUBLIC_KEY_SOURCE:?Path to the matching public Ed25519 key already trusted by Update Agent}"
: "${RELEASE_GITHUB_APP_PRIVATE_KEY_SOURCE:?Path to the GitHub App RSA private key}"

for command in openssl install python3 docker curl sha256sum; do
  command -v "$command" >/dev/null || { echo "Missing required command: $command" >&2; exit 1; }
done

[[ "$NP_RELEASE_GITHUB_APP_ID" =~ ^[0-9]+$ ]] || { echo "Invalid GitHub App ID." >&2; exit 1; }
[[ "$NP_RELEASE_GITHUB_INSTALLATION_ID" =~ ^[0-9]+$ ]] || { echo "Invalid GitHub App installation ID." >&2; exit 1; }
[[ "$NP_RELEASE_KEY_ID" =~ ^[A-Za-z0-9_-]{1,64}$ ]] || { echo "Invalid release key ID." >&2; exit 1; }
[[ -f "$RELEASE_PUBLIC_KEY_SOURCE" && -f "$RELEASE_GITHUB_APP_PRIVATE_KEY_SOURCE" ]] || {
  echo "A supplied public-key or GitHub App key file does not exist." >&2
  exit 1
}

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

python3 - "$NP_PUBLIC_ORIGIN" <<'PY'
import sys
from urllib.parse import urlsplit
u=urlsplit(sys.argv[1])
if u.scheme!='https' or not u.hostname or u.username or u.password or u.path not in ('','/') or u.query or u.fragment:
    raise SystemExit('NP_PUBLIC_ORIGIN must be an HTTPS origin without a path, query, or fragment.')
PY

# The release-signing private key must never exist on this server.
if [[ -e "$ROOT/runtime/release-signer/release-private.pem" ]]; then
  echo "A release private key was found under runtime/release-signer. Refusing deployment; preserve offline custody and securely investigate that file first." >&2
  exit 1
fi

openssl pkey -pubin -in "$RELEASE_PUBLIC_KEY_SOURCE" -outform DER > "$TMP/release-public.der"
python3 - "$TMP/release-public.der" <<'PY'
import sys
from pathlib import Path
der=Path(sys.argv[1]).read_bytes()
if len(der)!=44 or not der.startswith(bytes.fromhex('302a300506032b6570032100')):
    raise SystemExit('RELEASE_PUBLIC_KEY_MUST_BE_ED25519')
PY
openssl pkey -in "$RELEASE_GITHUB_APP_PRIVATE_KEY_SOURCE" -check -noout >/dev/null

APP_DIR="$ROOT/runtime/release-app"
install -d -o 1000 -g 1000 -m 0750 "$APP_DIR"
install -o 1000 -g 1000 -m 0400 "$RELEASE_GITHUB_APP_PRIVATE_KEY_SOURCE" "$APP_DIR/app.pem"
install -o root -g 1000 -m 0440 "$RELEASE_PUBLIC_KEY_SOURCE" "$APP_DIR/release-public.pem"

# Preserve the live configuration before changing only the release-system keys.
[[ -f "$ROOT/.env" ]] || { echo "Missing .env. Complete the base Self-Hosted deployment first." >&2; exit 1; }
BACKUP="$ROOT/.env.release-backup.$(date -u +%Y%m%dT%H%M%SZ)"
cp -a "$ROOT/.env" "$BACKUP"

python3 - "$ROOT/.env" "$NP_RELEASE_GITHUB_APP_ID" "$NP_RELEASE_GITHUB_INSTALLATION_ID" "$NP_RELEASE_KEY_ID" <<'PY'
import os,sys,tempfile
path,app_id,installation_id,key_id=sys.argv[1:]
values={
 'NP_RELEASE_GITHUB_APP_ID':app_id,
 'NP_RELEASE_GITHUB_INSTALLATION_ID':installation_id,
 'NP_RELEASE_GITHUB_PRIVATE_KEY_FILE':'/run/release-app/app.pem',
 'NP_RELEASE_PUBLIC_KEY_FILE':'/run/release-app/release-public.pem',
 'NP_RELEASE_KEY_ID':key_id
}
lines=open(path,encoding='utf-8').read().splitlines()
kept=[line for line in lines if not any(line.startswith(k+'=') for k in values)]
kept += [k+'='+v for k,v in values.items()]
fd,tmp=tempfile.mkstemp(dir=os.path.dirname(path) or '.',prefix='.env-release-')
with os.fdopen(fd,'w',encoding='utf-8') as f:
    f.write('\n'.join(kept)+'\n');f.flush();os.fsync(f.fileno())
os.chmod(tmp,0o600);os.replace(tmp,path)
PY

docker compose config --quiet
docker compose up -d --no-deps --force-recreate core

for attempt in $(seq 1 30); do
  if curl --fail --silent --show-error "${NP_PUBLIC_ORIGIN%/}/api/ready" >/dev/null 2>&1; then
    break
  fi
  if [[ "$attempt" -eq 30 ]]; then
    echo "Core did not become healthy. Inspect: docker compose logs --tail=100 core" >&2
    exit 1
  fi
  sleep 2
done

echo "Release API configuration installed. Only the public Ed25519 key is mounted into Core."
echo "The Ed25519 private key remains on the offline signing workstation and was neither read nor copied."
echo "GitHub App RSA credentials are installed separately for GitHub API access."
echo "Set GitHub Actions variable RELEASE_PUBLIC_KEY_SHA256 to this public-key fingerprint:"
sha256sum "$APP_DIR/release-public.pem"
echo "Configuration backup: $BACKUP"
echo "Next: configure GitHub Actions variables/secrets and protect the release-publishing environment."
