#!/usr/bin/env python3
"""Fetch and SLSA-verify an official CCVV AILAB GitHub Release for fresh host installation.

Reuses infra/updater/agent.py verification primitives (fixed repo, redirect Host-header strip,
immutable @sha256 image digests, and gh attestation verify against GitHub trusted root).
"""
from __future__ import annotations

import argparse
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT_DIR / 'infra/updater'))

import agent  # noqa: E402

DEFAULT_REPO = agent.DIRECT_REPO
DEFAULT_REPO_ID = agent.DIRECT_REPO_ID
TAG_RE = re.compile(r'^v\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$')


def build_verify_config(repo: str, repo_id: str, token_file: str = '') -> dict:
    repo = repo.strip()
    repo_id = repo_id.strip()
    agent.require(agent.GITHUB_REPO.fullmatch(repo), 'GITHUB_REPO_INVALID')
    if repo == agent.DIRECT_REPO and not repo_id:
        repo_id = agent.DIRECT_REPO_ID
    agent.require(agent.GITHUB_REPO_ID_RE.fullmatch(repo_id), 'GITHUB_REPO_ID_REQUIRED')
    owner = repo.split('/')[0].lower()
    cfg = {
        'feedMode': 'github-release',
        'githubRepo': repo,
        'githubRepoId': repo_id,
        'repositories': {
            'core': [f'ghcr.io/{owner}/ccvv-ailab-core'],
            'worker': [f'ghcr.io/{owner}/ccvv-ailab-worker'],
            'runtime': [f'ghcr.io/{owner}/ailab-node22-v1'],
        },
    }
    if token_file:
        cfg['githubTokenFile'] = token_file
    return cfg


def ensure_trusted_root(target_home: Path, existing_root: Path | None = None) -> Path:
    dest = target_home / 'direct-trusted-root.jsonl'
    if existing_root and existing_root.is_file():
        data = existing_root.read_bytes()
        agent.require(0 < len(data) <= 2 * 1024 * 1024, 'TRUSTED_ROOT_INVALID')
        dest.write_bytes(data)
        os.chmod(dest, 0o600)
        return dest

    gh_bin = '/usr/bin/gh' if Path('/usr/bin/gh').is_file() else shutil.which('gh')
    agent.require(bool(gh_bin), 'GITHUB_CLI_REQUIRED')
    proc = subprocess.run(
        [gh_bin, 'attestation', 'trusted-root'],
        capture_output=True,
        text=True,
        timeout=30,
    )
    if proc.returncode != 0 or not proc.stdout.strip():
        raise agent.Reject('TRUSTED_ROOT_FETCH_FAILED')
    data = proc.stdout.encode('utf-8')
    agent.require(0 < len(data) <= 2 * 1024 * 1024, 'TRUSTED_ROOT_INVALID')
    dest.write_bytes(data)
    os.chmod(dest, 0o600)
    return dest


def normalize_tag_arg(version_arg: str | None) -> str | None:
    if not version_arg:
        return None
    raw = version_arg.strip()
    if not raw or raw.lower() == 'latest':
        return None
    tag = raw if raw.startswith('v') else f'v{raw}'
    agent.require(TAG_RE.fullmatch(tag), 'RELEASE_TAG_INVALID')
    return tag


def resolve_verified_release(
    *,
    version: str | None = None,
    repo: str = DEFAULT_REPO,
    repo_id: str = DEFAULT_REPO_ID,
    token_file: str = '',
    trusted_root: Path | None = None,
) -> dict:
    cfg = build_verify_config(repo, repo_id, token_file)
    tag = normalize_tag_arg(version)
    state = {'version': '0.0.0', 'sequence': 0, 'highest': 0}

    # Reuse existing updater trusted root if present on host and readable.
    candidate_root = trusted_root
    if candidate_root is None:
        default_root = Path('/var/lib/ailab-updater/direct-trusted-root.jsonl')
        if default_root.is_file() and os.access(default_root, os.R_OK):
            candidate_root = default_root

    with tempfile.TemporaryDirectory(prefix='ailab-release-verify-') as tmp:
        home = Path(tmp)
        os.chmod(home, 0o700)
        ensure_trusted_root(home, candidate_root)
        raw, bundle = agent.fetch_github_release(cfg, tag=tag)
        manifest, manifest_sha = agent.verify_github_release(
            raw,
            bundle,
            cfg,
            state,
            home,
            allow_same_or_older=True,
        )

    components = manifest.get('components') or {}
    return {
        'version': manifest['version'],
        'tag': manifest['tag'],
        'repository': manifest['repository'],
        'sourceCommit': manifest['sourceCommit'],
        'manifestSha256': manifest_sha,
        'components': {
            'core': components.get('core', ''),
            'worker': components.get('worker', ''),
            'runtime': components.get('runtime', ''),
        },
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description='Resolve and SLSA-verify an official CCVV AILAB release.')
    parser.add_argument('--version', default='latest', help='Target version or tag (e.g. v1.0.1 or latest)')
    parser.add_argument('--repo', default=DEFAULT_REPO, help='GitHub repository owner/name')
    parser.add_argument('--repo-id', default=DEFAULT_REPO_ID, help='Numeric GitHub repository ID')
    parser.add_argument('--github-token-file', default='', help='Optional path to a 0400/0600 GitHub token file')
    parser.add_argument('--trusted-root', default='', help='Optional path to local Sigstore trusted-root JSONL')
    args = parser.parse_args(argv)

    os.umask(0o077)
    try:
        result = resolve_verified_release(
            version=args.version,
            repo=args.repo,
            repo_id=args.repo_id,
            token_file=args.github_token_file,
            trusted_root=Path(args.trusted_root) if args.trusted_root else None,
        )
    except agent.Reject as exc:
        print(f'ERROR:{exc}', file=sys.stderr)
        return 1
    except Exception as exc:
        print(f'ERROR:RELEASE_FETCH_FAILED:{type(exc).__name__}: {exc}', file=sys.stderr)
        return 1

    print(json.dumps(result, indent=2, ensure_ascii=False))
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
