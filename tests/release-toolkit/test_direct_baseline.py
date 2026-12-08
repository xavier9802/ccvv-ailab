import importlib.util
import json
from pathlib import Path
import unittest

ROOT=Path(__file__).resolve().parents[2]
spec=importlib.util.spec_from_file_location('platform_image_smoke',ROOT/'infra/release-toolkit/platform-image-smoke.py')
smoke=importlib.util.module_from_spec(spec)
spec.loader.exec_module(smoke)

class DirectBaselineTest(unittest.TestCase):
    def test_reviewed_baseline(self):
        baseline=json.loads((ROOT/'release/direct-deploy.json').read_text())
        self.assertEqual(smoke.validate_baseline(baseline),baseline)
    def test_truncated_digest(self):
        baseline={'version':'0.5.0','core':'ghcr.io/xavier9802/ccvv-ailab-core@sha256:'+'a'*64,'worker':'ghcr.io/xavier9802/ccvv-ailab-worker@sha256:'+'b'*63}
        with self.assertRaisesRegex(smoke.Blocked,'BASELINE_IDENTITY'):
            smoke.validate_baseline(baseline)
        baseline['worker']='ghcr.io/xavier9802/ccvv-ailab-worker@sha256:'+'b'*64
        self.assertEqual(smoke.validate_baseline(baseline),baseline)
        baseline['core']=baseline['worker']
        with self.assertRaisesRegex(smoke.Blocked,'BASELINE_IDENTITY'):
            smoke.validate_baseline(baseline)
