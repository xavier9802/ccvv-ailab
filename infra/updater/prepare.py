#!/usr/bin/env python3
"""Run once as root on the actual server, after reviewing source and approved config.

Supports both:
  - GitHub Release mode (feedMode: "github-release", verifies SLSA Build Provenance
    via root-owned /usr/bin/gh + /var/lib/ailab-updater/direct-trusted-root.jsonl)
  - Legacy OTA Signed Feed mode (feedMode: "legacy" | "by-source", requires --public-key)
"""
import argparse, json, os, re, secrets, subprocess
from pathlib import Path
from urllib.parse import urlsplit
from agent import (
    atomic,
    dump,
    require,
    root_file,
    VERSION,
    IMAGE,
    GITHUB_REPO,
    GITHUB_REPO_ID_RE,
    DIRECT_REPO,
    DIRECT_REPO_ID,
    Host,
    release_feed,
)

p = argparse.ArgumentParser()
p.add_argument('--config', required=True)
p.add_argument('--public-key', required=False)
p.add_argument('--current-version', required=True)
p.add_argument('--current-sequence', type=int, default=0)
a = p.parse_args()

require(os.geteuid() == 0, 'ROOT_REQUIRED')
os.umask(0o077)
c = json.loads(Path(a.config).read_text('utf-8'))
feed_mode = c.get('feedMode', 'legacy')
require(feed_mode in ['legacy', 'by-source', 'github-release'], 'FEED_MODE_INVALID')

if feed_mode == 'github-release':
    allowed = {'project', 'origin', 'githubRepo', 'githubRepoId', 'githubTokenFile', 'repositories', 'databaseOverlay', 'feedMode'}
    required = {'project', 'origin', 'githubRepo', 'repositories', 'databaseOverlay', 'feedMode'}
    require(required <= set(c) <= allowed, 'CONFIG_FIELDS')
    require(isinstance(c['githubRepo'], str) and GITHUB_REPO.fullmatch(c['githubRepo']), 'GITHUB_REPO_INVALID')
    repo_id = c.get('githubRepoId') or (DIRECT_REPO_ID if c['githubRepo'] == DIRECT_REPO else None)
    require(isinstance(repo_id, str) and GITHUB_REPO_ID_RE.fullmatch(repo_id), 'GITHUB_REPO_ID_REQUIRED')
    c['githubRepoId'] = repo_id
    gh = Path('/usr/bin/gh')
    require(gh.is_file() and root_file(gh), 'GITHUB_CLI_REQUIRED')
    helptext = subprocess.run([str(gh), 'attestation', 'verify', '--help'], capture_output=True, text=True, check=True, timeout=15).stdout
    require(
        all(flag in helptext for flag in ('--source-digest', '--source-ref', '--custom-trusted-root', '--cert-identity', '--deny-self-hosted-runners')),
        'GH_ATTESTATION_VERSION_REQUIRED',
    )
else:
    require(set(c) - {'feedMode'} == {'project', 'origin', 'feed', 'keyId', 'channel', 'repositories', 'databaseOverlay'}, 'CONFIG_FIELDS')
    require(a.public_key, 'PUBLIC_KEY_REQUIRED')

root = Path(c['project']).resolve()
c['project'] = str(root)
require(re.fullmatch(r'/[A-Za-z0-9._/-]+', str(root)) and root.is_dir(), 'PROJECT_PATH')
require(len(str(root / 'runtime/updater-ipc/agent.sock').encode()) < 104, 'SOCKET_PATH_TOO_LONG')

for f in ['.env', 'compose.yaml'] + (['compose.database.yaml'] if c['databaseOverlay'] else []):
    q = root / f
    require(q.is_file() and not q.is_symlink() and not q.stat().st_mode & 0o022, 'UNSAFE_PROJECT_CONFIG')
require(type(c['databaseOverlay']) is bool, 'OVERLAY_INVALID')

u = urlsplit(c['origin'])
require(u.scheme == 'https' and u.hostname and not u.hostname.endswith('.invalid') and not u.username and not u.password and not u.fragment and not u.path and not u.query, 'ORIGIN_INVALID')
require(f"NP_PUBLIC_ORIGIN={c['origin']}" in (root / '.env').read_text('utf-8').splitlines(), 'ORIGIN_MISMATCH')

if feed_mode != 'github-release':
    fu = urlsplit(c['feed'])
    require(fu.scheme == 'https' and fu.hostname and not fu.hostname.endswith('.invalid') and not fu.username and not fu.password and not fu.fragment, 'HTTPS_REQUIRED')
    require(c['channel'] in ['stable', 'beta', 'nightly'] and re.fullmatch(r'[A-Za-z0-9_-]{1,64}', c['keyId']), 'CHANNEL_OR_KEY')

release_feed(c, {'sequence': a.current_sequence})
require(isinstance(c['repositories'], dict) and 'core' in c['repositories'] and set(c['repositories']) <= {'core', 'worker', 'runtime'}, 'REPOSITORIES_INVALID')
for v in c['repositories'].values():
    require(isinstance(v, list) and len(v) > 0 and all(isinstance(x, str) and IMAGE.fullmatch(x + '@sha256:' + 'a' * 64) for x in v), 'REPOSITORY_INVALID')

_, vals = Host(c).envdata()
require(IMAGE.fullmatch(vals.get('NP_CORE_IMAGE', '')) and not vals['NP_CORE_IMAGE'].endswith('0' * 64), 'BASELINE_IMAGE_REQUIRED')
require(VERSION.fullmatch(a.current_version) and a.current_sequence >= 0, 'BASELINE_INVALID')

key = None
if a.public_key:
    key = Path(a.public_key).read_bytes()
    der = subprocess.run(['openssl', 'pkey', '-pubin', '-outform', 'DER'], input=key, capture_output=True, check=True).stdout
    require(len(der) == 44 and der.startswith(bytes.fromhex('302a300506032b6570032100')), 'ED25519_REQUIRED')

roots = None
if feed_mode == 'github-release':
    roots = subprocess.run(['/usr/bin/gh', 'attestation', 'trusted-root'], capture_output=True, check=True, timeout=120).stdout
    require(0 < len(roots) <= 2 * 1024 * 1024, 'TRUSTED_ROOT_SIZE')
    for line in roots.splitlines():
        require(isinstance(json.loads(line), dict), 'TRUSTED_ROOT_FORMAT')

home = Path('/var/lib/ailab-updater')
code = Path('/usr/local/lib/ailab-updater')
unit = Path('/etc/systemd/system/ailab-updater.service')
ipc = root / 'runtime/updater-ipc'
require(not home.exists() and not code.exists() and not unit.exists(), 'ALREADY_CONFIGURED_DO_NOT_OVERWRITE')
require(not ipc.is_symlink() and (not ipc.exists() or not any(ipc.iterdir())), 'IPC_NOT_EMPTY')

home.mkdir(mode=0o700)
(home / 'backups').mkdir(mode=0o700)
code.mkdir(mode=0o755)
ipc.mkdir(mode=0o750, parents=True, exist_ok=True)
os.chown(ipc, 0, 1000)
os.chmod(ipc, 0o750)

dump(home / 'config.json', c)
dump(home / 'state.json', {
    'version': a.current_version,
    'sequence': a.current_sequence,
    'highest': a.current_sequence,
    'deploymentMode': 'github-release' if feed_mode == 'github-release' else 'ota',
    'coreImage': vals['NP_CORE_IMAGE'],
    'history': [],
})
if key is not None:
    atomic(home / 'release-public.pem', key)
if roots is not None:
    atomic(home / 'direct-trusted-root.jsonl', roots, 0o600)
atomic(ipc / 'token', secrets.token_bytes(32), 0o440)
os.chown(ipc / 'token', 0, 1000)
atomic(code / 'agent.py', Path(__file__).with_name('agent.py').read_bytes(), 0o644)
atomic(unit, ('''[Unit]
Description=CCVV AILAB privileged update agent
After=docker.service network-online.target
Requires=docker.service
[Service]
Type=simple
User=root
ExecStart=/usr/bin/python3 /usr/local/lib/ailab-updater/agent.py --home /var/lib/ailab-updater
Restart=on-failure
RestartSec=5
UMask=0077
NoNewPrivileges=true
MemoryMax=192M
CPUQuota=50%
TimeoutStopSec=35
[Install]
WantedBy=multi-user.target
''').encode(), 0o644)
print('Prepared root-only config and service. Run: systemctl daemon-reload && systemctl enable --now ailab-updater.')
