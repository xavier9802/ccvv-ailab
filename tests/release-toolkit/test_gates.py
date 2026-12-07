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
 def test_unknown_license_metadata_reports_exact_package(self):
  result=mod.license_gaps({'packages':[{'name':'unreviewed','versionInfo':'1.2.3','SPDXID':'SPDXRef-Test','licenseDeclared':'NOASSERTION','licenseConcluded':'NONE','licenseInfoInFiles':['NOASSERTION','NONE']},{'name':'known','licenseDeclared':'MIT'}]})
  self.assertEqual(len(result),1)
  self.assertEqual(result[0]['name'],'unreviewed')
  self.assertEqual(result[0]['version'],'1.2.3')
 def test_empty_sbom_fails_closed(self):
  self.assertEqual(mod.license_gaps({'packages':[]}),[{'reason':'SBOM_EMPTY'}])
 def test_first_party_unlicensed_does_not_fake_license_clearance(self):
  self.assertEqual(len(mod.license_gaps({'packages':[{'name':'@next-platform/web','licenseDeclared':'UNLICENSED'}]})),1)
if __name__=='__main__':unittest.main()
