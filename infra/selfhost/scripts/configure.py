#!/usr/bin/env python3
"""Generate a new private .env and core route; never overwrite existing config."""
from __future__ import annotations

import argparse
import getpass
import hashlib
import json
import os
import pathlib
import re
import secrets
import stat
import sys

HOST_RE = re.compile(r'^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$')
EMAIL_RE = re.compile(r'^[A-Za-z0-9_.+%-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$')
IMAGE_RE = re.compile(r'^[a-z0-9][a-z0-9.:-]*/[a-z0-9][a-z0-9._/-]*@sha256:[a-f0-9]{64}$')
HOST_PROFILES = ('lite-2c2g', 'standard-4c8g', 'pro-8c16g')


def detect_host_resources() -> tuple[int, int]:
    """Return (cpu_count, total_memory_mib) using stdlib only."""
    cpus = os.cpu_count() or 2
    mem_mib = 2048
    meminfo = pathlib.Path('/proc/meminfo')
    if meminfo.is_file():
        for line in meminfo.read_text('utf-8', errors='ignore').splitlines():
            if line.startswith('MemTotal:'):
                parts = line.split()
                if len(parts) >= 2 and parts[1].isdigit():
                    mem_mib = int(parts[1]) // 1024
                break
    return cpus, mem_mib


def recommend_host_profile(cpus: int, mem_mib: int) -> str:
    if cpus >= 8 and mem_mib >= 14000:
        return 'pro-8c16g'
    if cpus >= 4 and mem_mib >= 7000:
        return 'standard-4c8g'
    return 'lite-2c2g'


def validate_hostname(value: str) -> str:
    v = value.strip().lower()
    if not HOST_RE.fullmatch(v):
        raise ValueError('Invalid public hostname (expected FQDN without scheme, e.g. ailab.example.com)')
    return v


def validate_email(value: str) -> str:
    v = value.strip()
    if not EMAIL_RE.fullmatch(v):
        raise ValueError('Invalid ACME contact email')
    return v


def validate_image_ref(value: str, label: str = 'image') -> str:
    v = value.strip()
    if not IMAGE_RE.fullmatch(v) or v.endswith('0' * 64) or v.split('/')[0].endswith('.invalid'):
        raise ValueError(f'Invalid or placeholder immutable {label} digest reference')
    return v


def validate_profile(value: str, recommended: str) -> str:
    v = value.strip().lower()
    if not v or v == 'auto':
        return recommended
    if v not in HOST_PROFILES:
        raise ValueError(f'Unsupported host profile: {value!r} (allowed: {", ".join(HOST_PROFILES)})')
    return v


def read_password_file(path_str: str) -> str:
    path = pathlib.Path(path_str)
    if path.is_symlink() or not path.is_file():
        raise ValueError('Password file must be a regular non-symlink file')
    st = path.stat()
    if stat.S_IMODE(st.st_mode) & 0o077:
        raise ValueError('Password file permissions are too broad; require chmod 0600 or 0400')
    password = path.read_text('utf-8').strip('\r\n')
    if len(password) < 12 or len(password) > 128:
        raise ValueError('Initial admin password must be 12-128 characters')
    return password


def hash_password(password: str) -> str:
    salt = secrets.token_hex(16)
    digest = hashlib.scrypt(
        password.encode('utf-8'),
        salt=salt.encode('utf-8'),
        n=16384,
        r=8,
        p=1,
        dklen=64,
        maxmem=64 * 1024 * 1024,
    ).hex()
    return f'{salt}:{digest}'


def prompt_validated(label: str, validator):
    raw = input(label).strip()
    return validator(raw)


def write_initial_config(
    root: pathlib.Path,
    *,
    host: str,
    email: str,
    core_image: str,
    worker_image: str,
    password: str,
    profile: str,
) -> None:
    os.umask(0o077)
    env_path = root / '.env'
    route_path = root / 'runtime/routes/core.yml'
    approved_path = root / 'runtime/policy/approved.json'

    if env_path.exists() or route_path.exists():
        raise FileExistsError('Existing configuration detected (.env or runtime/routes/core.yml): refusing overwrite')

    host = validate_hostname(host)
    email = validate_email(email)
    core_image = validate_image_ref(core_image, 'core image')
    worker_image = validate_image_ref(worker_image, 'worker image')
    if profile not in HOST_PROFILES:
        raise ValueError(f'Unsupported host profile: {profile}')
    if len(password) < 12 or len(password) > 128:
        raise ValueError('Initial admin password must be 12-128 characters')

    env = {
        'NP_PUBLIC_ORIGIN': f'https://{host}',
        'NP_ACME_EMAIL': email,
        'NP_HOST_PROFILE': profile,
        'NP_INSTANCE_ID': secrets.token_hex(16),
        'NP_ADMIN_NAME': 'admin',
        'NP_ADMIN_PASSWORD_HASH': hash_password(password),
        'NP_SESSION_SECRET': secrets.token_hex(48),
        'NP_DATA_ENCRYPTION_KEY': secrets.token_hex(48),
        'NP_PG_ADMIN_PASSWORD': secrets.token_hex(32),
        'NP_DB_PASSWORD': secrets.token_hex(32),
        'NP_CORE_IMAGE': core_image,
        'NP_WORKER_IMAGE': worker_image,
        'NP_MANAGED_ENABLED': 'false',
    }

    for name in ['runtime', 'runtime/routes', 'runtime/policy', 'runtime/migration', 'runtime/backups', 'runtime/static']:
        p = root / name
        p.mkdir(exist_ok=True)
        p.chmod(0o755 if name in ['runtime', 'runtime/routes', 'runtime/policy', 'runtime/static'] else 0o700)

    rule = f'Host(`{host}`) && !Path(`/apps`) && !PathPrefix(`/apps/`)'
    route = {
        'http': {
            'routers': {
                'platform-core': {
                    'rule': rule,
                    'entryPoints': ['websecure'],
                    'priority': 1,
                    'service': 'platform-core',
                    'tls': {'certResolver': 'le'},
                }
            },
            'services': {
                'platform-core': {
                    'loadBalancer': {'servers': [{'url': 'http://core:3000'}]}
                }
            },
        }
    }

    with route_path.open('x', encoding='utf-8') as f:
        json.dump(route, f, indent=2)
        f.write('\n')
    route_path.chmod(0o644)

    if not approved_path.exists():
        with approved_path.open('x', encoding='utf-8') as f:
            json.dump({'approved': []}, f, indent=2)
            f.write('\n')
        approved_path.chmod(0o644)

    env_tmp = root / '.env.tmp'
    fd = os.open(env_tmp, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    try:
        with os.fdopen(fd, 'w', encoding='utf-8') as f:
            f.write(''.join(f'{k}={v}\n' for k, v in env.items()))
        os.link(env_tmp, env_path)
    finally:
        env_tmp.unlink(missing_ok=True)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description='Generate private .env and Traefik core route for a fresh AILAB host.')
    parser.add_argument('--root', default=str(pathlib.Path(__file__).resolve().parents[3]), help='Project root directory')
    parser.add_argument('--domain', default='', help='Public hostname (FQDN, no scheme)')
    parser.add_argument('--email', default='', help='ACME contact email for HTTPS certificates')
    parser.add_argument('--profile', default='', help='Host profile: lite-2c2g | standard-4c8g | pro-8c16g | auto')
    parser.add_argument('--core-image', default='', help='Immutable Core image reference (... @sha256:...)')
    parser.add_argument('--worker-image', default='', help='Immutable Worker image reference (... @sha256:...)')
    parser.add_argument('--password-file', default='', help='Optional 0400/0600 file containing initial admin password')
    args = parser.parse_args(argv)

    root = pathlib.Path(args.root).resolve()
    os.umask(0o077)
    if (root / '.env').exists() or (root / 'runtime/routes/core.yml').exists():
        sys.exit('Existing configuration: refusing overwrite')

    cpus, mem_mib = detect_host_resources()
    recommended = recommend_host_profile(cpus, mem_mib)

    try:
        host = validate_hostname(args.domain) if args.domain else prompt_validated(
            'Public hostname (DNS A already pointed to this server, no scheme): ', validate_hostname
        )
        email = validate_email(args.email) if args.email else prompt_validated(
            'ACME contact email: ', validate_email
        )
        if args.profile:
            profile = validate_profile(args.profile, recommended)
        else:
            raw_profile = input(
                f'Host capacity profile [lite-2c2g / standard-4c8g / pro-8c16g] (detected {cpus}C/{mem_mib}MiB, default {recommended}): '
            ).strip()
            profile = validate_profile(raw_profile or recommended, recommended)

        core_image = validate_image_ref(args.core_image, 'core image') if args.core_image else prompt_validated(
            'Core image (digest reference from CI): ', lambda v: validate_image_ref(v, 'core image')
        )
        worker_image = validate_image_ref(args.worker_image, 'worker image') if args.worker_image else prompt_validated(
            'Worker image (digest reference from CI): ', lambda v: validate_image_ref(v, 'worker image')
        )

        if args.password_file:
            password = read_password_file(args.password_file)
        else:
            password = getpass.getpass('Initial admin password (12-128 characters): ')
            if len(password) < 12 or len(password) > 128 or password != getpass.getpass('Confirm password: '):
                raise ValueError('Password mismatch or length invalid (12-128 characters required)')

        write_initial_config(
            root,
            host=host,
            email=email,
            core_image=core_image,
            worker_image=worker_image,
            password=password,
            profile=profile,
        )
    except Exception as exc:
        sys.exit(str(exc))

    print(f'Private .env (profile={profile}) and route configuration created; no deployment performed.')
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
