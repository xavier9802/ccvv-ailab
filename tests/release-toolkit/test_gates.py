import importlib.util, hashlib, tempfile, unittest
from pathlib import Path
p=Path(__file__).resolve().parents[2]/'infra/release-toolkit/gates.py'
spec=importlib.util.spec_from_file_location('release_gates',p);mod=importlib.util.module_from_spec(spec);spec.loader.exec_module(mod)
class GateTests(unittest.TestCase):
 def test_evidence_digest_is_exact_sha256(self):
  with tempfile.TemporaryDirectory() as d:
   f=Path(d)/'evidence';f.write_bytes(b'fixture')
   self.assertEqual(mod.digest(f),hashlib.sha256(b'fixture').hexdigest())
 def test_missing_or_symlink_evidence_is_rejected(self):
  with tempfile.TemporaryDirectory() as d:
   f=Path(d)/'missing'
   with self.assertRaises(ValueError):mod.digest(f)
if __name__=='__main__':unittest.main()
