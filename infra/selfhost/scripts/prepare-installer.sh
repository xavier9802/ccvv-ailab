#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../../.."
[[ -f .env && -f runtime/routes/core.yml ]] || { echo 'Existing configured platform required'; exit 1; }
[[ $(id -u) = 0 ]] || { echo 'Run via sudo from the server, not from the web process'; exit 1; }
[[ $(pwd -P) =~ ^/[a-zA-Z0-9_/-]+$ ]] || { echo 'Unsupported host path'; exit 1; }
install -d -m 0755 runtime/installer runtime/installer/releases runtime/installer/static runtime/installer/static/apps
install -d -m 0700 runtime/installer/staging runtime/installer/archives
install -d -m 0750 -o 1000 -g 1000 runtime/installer/incoming
if [[ ! -e runtime/policy/installer-trust.json ]]; then
  umask 077
  printf '%s\n' '{"keys":[],"runtimes":{}}' > runtime/policy/installer-trust.json
fi
printf 'Set NP_INSTALLER_HOST_ROOT=%s/runtime/installer in .env\n' "$(pwd -P)"
printf '%s\n' 'Set NP_MANAGED_ENABLED=false. Keep NP_INSTALLER_ENABLED=false until trust policy, runtime digest, DB backup and acceptance are ready.'
printf '%s\n' 'Prepare signed packages externally; never copy private signing keys to server.'
