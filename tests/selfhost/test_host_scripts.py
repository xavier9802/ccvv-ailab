import contextlib
import hashlib
import importlib.util
import json
import os
import stat
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parents[2]
SCRIPTS_DIR = ROOT / 'infra/selfhost/scripts'


def load_module(name: str, path: Path):
    spec = importlib.util.spec_from_file_location(name, path)
    mod = importlib.util.module_from_spec(spec)
    assert spec and spec.loader
    spec.loader.exec_module(mod)
    return mod


configure = load_module('ailab_configure', SCRIPTS_DIR / 'configure.py')
resolve_release = load_module('ailab_resolve_release', SCRIPTS_DIR / 'resolve-release.py')


class ConfigureTests(unittest.TestCase):
    def test_recommend_host_profile_tiers(self):
        self.assertEqual(configure.recommend_host_profile(2, 2048), 'lite-2c2g')
        self.assertEqual(configure.recommend_host_profile(2, 4096), 'lite-2c2g')
        self.assertEqual(configure.recommend_host_profile(4, 7800), 'standard-4c8g')
        self.assertEqual(configure.recommend_host_profile(4, 8192), 'standard-4c8g')
        self.assertEqual(configure.recommend_host_profile(8, 15500), 'pro-8c16g')
        self.assertEqual(configure.recommend_host_profile(8, 8192), 'standard-4c8g')

    def test_validators_reject_unsafe_inputs(self):
        self.assertEqual(configure.validate_hostname('AILAB.Example.com'), 'ailab.example.com')
        with self.assertRaises(ValueError):
            configure.validate_hostname('https://ailab.example.com')
        with self.assertRaises(ValueError):
            configure.validate_hostname('bad host;rm -rf')

        good_digest = 'ghcr.io/xavier9802/ccvv-ailab-core@sha256:' + 'a' * 64
        self.assertEqual(configure.validate_image_ref(good_digest), good_digest)
        with self.assertRaises(ValueError):
            configure.validate_image_ref('ghcr.io/xavier9802/ccvv-ailab-core:latest')
        with self.assertRaises(ValueError):
            configure.validate_image_ref('ghcr.io/xavier9802/ccvv-ailab-core@sha256:' + '0' * 64)
        with self.assertRaises(ValueError):
            configure.validate_image_ref('registry.example.invalid/core@sha256:' + 'a' * 64)

    def test_password_file_permission_and_symlink_checks(self):
        with tempfile.TemporaryDirectory() as tmp:
            p = Path(tmp) / 'pw'
            p.write_text('SuperSecretPassword123!\n', encoding='utf-8')
            os.chmod(p, 0o644)
            with self.assertRaises(ValueError):
                configure.read_password_file(str(p))

            os.chmod(p, 0o600)
            self.assertEqual(configure.read_password_file(str(p)), 'SuperSecretPassword123!')

            link = Path(tmp) / 'pw-link'
            link.symlink_to(p)
            with self.assertRaises(ValueError):
                configure.read_password_file(str(link))

    def test_write_initial_config_creates_env_and_refuses_overwrite(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            core = 'ghcr.io/xavier9802/ccvv-ailab-core@sha256:' + 'a' * 64
            worker = 'ghcr.io/xavier9802/ccvv-ailab-worker@sha256:' + 'b' * 64

            def fallback_scrypt(password: str) -> str:
                out = subprocess.check_output(
                    [
                        'node',
                        '-e',
                        'const c=require("crypto");const s=c.randomBytes(16).toString("hex");'
                        'console.log(s+":"+c.scryptSync(process.argv[1],s,64,{N:16384,r:8,p:1}).toString("hex"));',
                        password,
                    ],
                    text=True,
                ).strip()
                return out

            ctx = (
                mock.patch.object(configure, 'hash_password', side_effect=fallback_scrypt)
                if not hasattr(hashlib, 'scrypt')
                else contextlib.nullcontext()
            )
            with ctx:
                configure.write_initial_config(
                    root,
                    host='ailab.example.com',
                    email='ops@example.com',
                    core_image=core,
                    worker_image=worker,
                    password='StrongPassword1234',
                    profile='standard-4c8g',
                )

                env_file = root / '.env'
                self.assertTrue(env_file.is_file())
                self.assertEqual(stat.S_IMODE(env_file.stat().st_mode), 0o600)
                env_text = env_file.read_text('utf-8')
                self.assertIn('NP_PUBLIC_ORIGIN=https://ailab.example.com\n', env_text)
                self.assertIn('NP_HOST_PROFILE=standard-4c8g\n', env_text)
                self.assertIn(f'NP_CORE_IMAGE={core}\n', env_text)
                self.assertIn(f'NP_WORKER_IMAGE={worker}\n', env_text)
                self.assertNotIn('StrongPassword1234', env_text)

                route = json.loads((root / 'runtime/routes/core.yml').read_text('utf-8'))
                self.assertIn('Host(`ailab.example.com`)', route['http']['routers']['platform-core']['rule'])

                with self.assertRaises(FileExistsError):
                    configure.write_initial_config(
                        root,
                        host='other.example.com',
                        email='ops@example.com',
                        core_image=core,
                        worker_image=worker,
                        password='StrongPassword1234',
                        profile='lite-2c2g',
                    )


class ResolveReleaseTests(unittest.TestCase):
    def test_tag_normalization(self):
        self.assertIsNone(resolve_release.normalize_tag_arg('latest'))
        self.assertIsNone(resolve_release.normalize_tag_arg(''))
        self.assertEqual(resolve_release.normalize_tag_arg('1.0.1'), 'v1.0.1')
        self.assertEqual(resolve_release.normalize_tag_arg('v1.0.1-rc.1'), 'v1.0.1-rc.1')
        with self.assertRaises(resolve_release.agent.Reject):
            resolve_release.normalize_tag_arg('../../etc/passwd')

    def test_build_verify_config_binds_core_worker_runtime_repos(self):
        cfg = resolve_release.build_verify_config('xavier9802/ccvv-ailab', '1485355549')
        self.assertEqual(cfg['feedMode'], 'github-release')
        self.assertEqual(cfg['repositories']['core'], ['ghcr.io/xavier9802/ccvv-ailab-core'])
        self.assertEqual(cfg['repositories']['worker'], ['ghcr.io/xavier9802/ccvv-ailab-worker'])
        self.assertEqual(cfg['repositories']['runtime'], ['ghcr.io/xavier9802/ailab-node22-v1'])

    def test_resolve_verified_release_delegates_to_agent_verifier(self):
        fake_manifest = {
            'format': 2,
            'product': 'ccvv-ailab',
            'version': '1.0.1',
            'tag': 'v1.0.1',
            'repository': 'xavier9802/ccvv-ailab',
            'sourceCommit': 'c' * 40,
            'sourceRef': 'refs/tags/v1.0.1',
            'publishedAt': 1796950000,
            'components': {
                'core': 'ghcr.io/xavier9802/ccvv-ailab-core@sha256:' + '1' * 64,
                'worker': 'ghcr.io/xavier9802/ccvv-ailab-worker@sha256:' + '2' * 64,
                'runtime': 'ghcr.io/xavier9802/ailab-node22-v1@sha256:' + '3' * 64,
            },
            'migrations': [],
            'notes': 'test',
            'rollbackCompatible': True,
        }
        with tempfile.TemporaryDirectory() as tmp:
            root_file = Path(tmp) / 'trusted-root.jsonl'
            root_file.write_text('{"mediaType":"application/vnd.dev.sigstore.trustedroot+json"}\n', encoding='utf-8')
            with (
                mock.patch.object(resolve_release.agent, 'fetch_github_release', return_value=(b'raw', b'bundle')) as fetch_mock,
                mock.patch.object(resolve_release.agent, 'verify_github_release', return_value=(fake_manifest, 'd' * 64)) as verify_mock,
            ):
                out = resolve_release.resolve_verified_release(version='v1.0.1', trusted_root=root_file)
                self.assertEqual(out['tag'], 'v1.0.1')
                self.assertEqual(out['components']['runtime'], fake_manifest['components']['runtime'])
                fetch_mock.assert_called_once()
                verify_mock.assert_called_once()


if __name__ == '__main__':
    unittest.main()
