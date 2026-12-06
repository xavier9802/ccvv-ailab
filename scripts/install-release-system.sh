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
: "${NP_RELEASE_KEY_ID:?Set the existing Update Agent key ID}"
: "${RELEASE_SIGNER_PRIVATE_KEY_SOURCE:?Path to the existing trusted Ed25519 private key}"
: "${RELEASE_SIGNER_PUBLIC_KEY_SOURCE:?Path to the matching public key trusted by Update Agent}"
: "${RELEASE_GITHUB_APP_PRIVATE_KEY_SOURCE:?Path to the GitHub App RSA private key}"

for command in openssl install python3 docker curl cmp; do
  command -v "$command" >/dev/null || { echo "Missing required command: $command" >&2; exit 1; }
done

[[ "$NP_RELEASE_GITHUB_APP_ID" =~ ^[0-9]+$ ]] || { echo "Invalid GitHub App ID." >&2; exit 1; }
[[ "$NP_RELEASE_GITHUB_INSTALLATION_ID" =~ ^[0-9]+$ ]] || { echo "Invalid GitHub App installation ID." >&2; exit 1; }
[[ "$NP_RELEASE_KEY_ID" =~ ^[A-Za-z0-9_-]{1,64}$ ]] || { echo "Invalid release key ID." >&2; exit 1; }
[[ -f "$RELEASE_SIGNER_PRIVATE_KEY_SOURCE" && -f "$RELEASE_SIGNER_PUBLIC_KEY_SOURCE" && -f "$RELEASE_GITHUB_APP_PRIVATE_KEY_SOURCE" ]] || {
  echo "A supplied key file does not exist." >&2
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

# Verify that the private key matches the public key already trusted by Update Agent.
openssl pkey -in "$RELEASE_SIGNER_PRIVATE_KEY_SOURCE" -pubout -outform DER > "$TMP/private-public.der"
openssl pkey -pubin -in "$RELEASE_SIGNER_PUBLIC_KEY_SOURCE" -outform DER > "$TMP/configured-public.der"
cmp -s "$TMP/private-public.der" "$TMP/configured-public.der" || {
  echo "The Ed25519 key pair does not match. Refusing to change the Update Agent trust key." >&2
  exit 1
}
[[ "$(wc -c < "$TMP/configured-public.der" | tr -d ' ')" == "44" ]] || {
  echo "The supplied public key is not an Ed25519 SubjectPublicKeyInfo key." >&2
  exit 1
}
openssl pkey -in "$RELEASE_GITHUB_APP_PRIVATE_KEY_SOURCE" -check -noout >/dev/null

SIGNER_DIR="$ROOT/runtime/release-signer"
APP_DIR="$ROOT/runtime/release-app"
REPLAY_DIR="$ROOT/runtime/release-signer-state"
ROUTE_DIR="$ROOT/runtime/routes"
install -d -o 10001 -g 10001 -m 0750 "$SIGNER_DIR"
install -d -o 1000 -g 1000 -m 0750 "$APP_DIR"
install -d -o 10001 -g 10001 -m 0700 "$REPLAY_DIR"
install -d -o root -g root -m 0755 "$ROUTE_DIR"

# Refuse accidental signing-key rotation. Rotation must be a separate, explicit trust migration.
if [[ -e "$SIGNER_DIR/release-private.pem" ]]; then
  openssl pkey -in "$SIGNER_DIR/release-private.pem" -pubout -outform DER > "$TMP/existing-public.der"
  cmp -s "$TMP/existing-public.der" "$configured-public.der" || {
    echo "An existing signer key is different. Refusing silent key rotation." >&2
    exit 1
  }
else
  install -o 10001 -g 10001 -m 0400 "$RELEASE_SIGNER_PRIVATE_KEY_SOURCE" "$SIGNER_DIR/release-private.pem"
fi
install -o root -g root -m 0444 "$RELEASE_SIGNER_PUBLIC_KEY_SOURCE" "$SIGNER_DIR/release-public.pem"
install -o 10001 -g 10001 -m 0400 "$RELEASE_SIGNER_PRIVATE_KEY_SOURCE" "$SIGNER_DIR/release-private.pem"
install -o 1000 -g 1000 -m 0400 "$RELEASE_GITHUB_APP_PRIVATE_KEY_SOURCE" "$APP_DIR/app.pem"

python3 - "$SIGNER_DIR/policy.json" "$NP_RELEASE_KEY_ID" <<'PY'
import json,os,sys,tempfile
path,key_id=sys.argv[1:]
policy={
  'keyId':key_id,
  'repositories':{
    'core':['ghcr.io/xavier9802/ccvv-ailab-core'],
    'worker':['ghcr.io/xavier9802/ccvv-ailab-worker'],
    'runtime':['ghcr.io/xavier9802/ccvv-ailab-runtime']
  }
}
fd,tmp=tempfile.mkstemp(dir=os.path.dirname(path),prefix='.policy-')
with os.fdopen(fd,'w') as f:
    json.dump(policy,f,indent=2);f.write('\n');f.flush();os.fsync(f.fileno())
os.chmod(tmp,0o440);os.replace(tmp,path)
PY
chown root:10001 "$SIGNER_DIR/policy.json"

SIGNER_URL="${NP_PUBLIC_ORIGIN%/}/_release-signer"
python3 - "$ROOT/.env" "$NP_RELEASE_GITHUB_APP_ID" "$NP_RELEASE_GITHUB_INSTALLATION_ID" "$SIGNER_URL" "$NP_RELEASE_KEY_ID" <<'PY'
import os,sys,tempfile
path,app_id,installation_id,signer_url,key_id=sys.argv[1:]
values={
 'NP_RELEASE_GITHUB_APP_ID':app_id,
 'NP_RELEASE_GITHUB_INSTALLATION_ID':installation_id,
 'NP_RELEASE_GITHUB_PRIVATE_KEY_FILE':'/run/release-app/app.pem',
 'NP_RELEASE_SIGNER_URL':signer_url,
 'NP_RELEASE_KEY_ID':key_id,
 'NP_RELEASE_FEED_BASE_URL':'https://xavier9802.github.io/ccvv-ailab-releases'
}
try:
    lines=open(path,encoding='utf-8').read().splitlines()
except FileNotFoundError:
    raise SystemExit('Missing .env. Complete the base Self-Hosted deployment first.')
kept=[line for line in lines if not any(line.startswith(k+'=') for k in values)]
kept += [k+'='+v for k,v in values.items()]
fd,tmp=tempfile.mkstemp(dir=os.path.dirname(path) or '.',prefix='.env-release-')
with os.fdopen(fd,'w',encoding='utf-8') as f:
    f.write('\n'.join(kept)+'\n');f.flush();os.fsync(f.fileno())
os.chmod(tmp,0o600);os.replace(tmp,path)
PY

python3 - "$ROOT/infra/release-signer/traefik.example.yml" "$ROUTE_DIR/release-signer.yml" "$NP_PUBLIC_ORIGIN" <<'PY'
import os,sys,tempfile
from urllib.parse import urlsplit
template,dest,origin=sys.argv[1:]
host=urlsplit(origin).netloc
text=open(template,encoding='utf-8').read().replace('YOUR-PLATFORM-HOST',host)
if 'YOUR-PLATFORM-HOST' in text: raise SystemExit('Failed to render signer gateway host.')
fd,tmp=tempfile.mkstemp(dir=os.path.dirname(dest),prefix='.release-signer-route-')
with os.fdopen(fd,'w',encoding='utf-8') as f:
    f.write(text);f.flush();os.fsync(f.fileno())
os.chmod(tmp,0o644);os.replace(tmp,dest)
PY

docker compose --profile release-signer config --quiet
docker compose --profile release-signer up -d --build release-signer gateway core

for attempt in $(seq 1 30); do
  if curl --fail --silent --show-error "$SIGNER_URL/healthz" >/dev/null 2>&1; then
    break
  fi
  if [[ "$attempt" -eq 30 ]]; then
    echo "Release Signer did not become healthy. Inspect: docker compose logs --tail=100 release-signer gateway" >&2
    exit 1
  fi
  sleep 2
done

curl --fail --silent --show-error "$SIGNER_URL/v1/public-key" > "$TMP/public-key.json"
python3 - "$TMP/public-key.json" "$NP_RELEASE_KEY_ID" "$SIGNER_DIR/release-public.pem" <<'PY'
import json,sys
from pathlib import Path
obj=json.loads(Path(sys.argv[1]).read_text())
if obj.get('keyId')!=sys.argv[2]: raise SystemExit('Signer key ID does not match the existing updater trust ID.')
if obj.get('publicKey')!=Path(sys.argv[3]).read_text(): raise SystemExit('Signer public key does not match the supplied Update Agent key.')
PY

echo "Release Signer is healthy and the public key matches the existing Update Agent trust key."
echo "Core and gateway have been restarted with Release System V2 integration."
echo "Next: configure GitHub Actions variables/secrets and the protected release-signing environment."
