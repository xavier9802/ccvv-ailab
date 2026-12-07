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
 def test_structural_root_is_bound_to_exact_image_and_children(self):
  image='ghcr.io/xavier9802/ccvv-ailab-core@sha256:'+'a'*64
  name,version=image.rsplit('@',1)
  rid='SPDXRef-DocumentRoot-Image-fixture'
  child='SPDXRef-Package-fixture'
  sbom={'SPDXID':'SPDXRef-DOCUMENT','packages':[{'SPDXID':rid,'name':name,'versionInfo':version,'primaryPackagePurpose':'CONTAINER','filesAnalyzed':True,'packageVerificationCode':{'packageVerificationCodeValue':'a'*40}},{'SPDXID':child,'name':'fixture','licenseDeclared':'NOASSERTION'}],'relationships':[{'spdxElementId':'SPDXRef-DOCUMENT','relatedSpdxElement':rid,'relationshipType':'DESCRIBES'},{'spdxElementId':rid,'relatedSpdxElement':child,'relationshipType':'CONTAINS'}]}
  self.assertEqual(mod.verified_container_root(sbom,image),rid)
  self.assertIsNone(mod.verified_container_root(sbom,image.replace('a'*64,'b'*64)))
  self.assertIsNone(mod.verified_container_root(dict(sbom,relationships=sbom['relationships'][:1]),image))
  self.assertIsNone(mod.verified_container_root(dict(sbom,packages=sbom['packages']+[dict(sbom['packages'][0])]),image))
  self.assertIsNone(mod.verified_container_root(dict(sbom,packages=[dict(sbom['packages'][0],name='other'),sbom['packages'][1]]),image))
  self.assertEqual([g['name'] for g in mod.license_gaps(sbom,image)],['fixture'])
  self.assertEqual(len(mod.license_gaps(sbom,image.replace('a'*64,'b'*64))),2)
 def test_pinned_binary_metadata_fails_closed_on_tampering(self):
  image='ghcr.io/xavier9802/ccvv-ailab-core@sha256:'+'a'*64
  name,version=image.rsplit('@',1);rid='SPDXRef-DocumentRoot-Image-fixture';nid='SPDXRef-Package-binary-node-fixture'
  e=mod.BINARY_IDENTITIES['node']
  p={'SPDXID':nid,'name':e['name'],'versionInfo':e['versionInfo'],'sourceInfo':e['sourceInfo'],'externalRefs':[{'referenceType':'purl','referenceLocator':e['purl']}],'licenseDeclared':'NOASSERTION','licenseConcluded':'NOASSERTION'}
  root={'SPDXID':rid,'name':name,'versionInfo':version,'primaryPackagePurpose':'CONTAINER','filesAnalyzed':True,'packageVerificationCode':{'packageVerificationCodeValue':'a'*40}}
  sbom={'SPDXID':'SPDXRef-DOCUMENT','packages':[root,p],'relationships':[{'spdxElementId':'SPDXRef-DOCUMENT','relatedSpdxElement':rid,'relationshipType':'DESCRIBES'},{'spdxElementId':rid,'relatedSpdxElement':nid,'relationshipType':'CONTAINS'}]}
  import json,copy
  record={k:e[k] for k in ('version','sha256','upstreamLicense','upstreamCommit')}
  record.update({'spdxId':nid,'binary':'/usr/local/bin/node','notices':{n:{'path':mod.BINARY_NOTICE_ROOT+n,'upstreamGitBlob':b,'sha256':h} for n,(b,h) in e['notices'].items()}})
  report={'format':1,'image':image,'scope':'upstream-license-metadata','records':{'node':record}}
  sbom['annotations']=[{'annotator':mod.BINARY_ANNOTATOR,'annotationType':'OTHER','comment':json.dumps(report)}]
  self.assertEqual(mod.verified_binary_metadata(sbom,image),{nid})
  self.assertEqual(mod.verified_binary_metadata(sbom,image.replace('a'*64,'b'*64)),set())
  for key,value in [('sha256','0'*64),('spdxId',rid),('version','999')]:
   bad=copy.deepcopy(report);bad['records']['node'][key]=value
   altered=copy.deepcopy(sbom);altered['annotations'][0]['comment']=json.dumps(bad)
   self.assertEqual(mod.verified_binary_metadata(altered,image),set())
  altered=copy.deepcopy(sbom);altered['annotations']=[]
  self.assertEqual(mod.verified_binary_metadata(altered,image),set())
  altered=copy.deepcopy(sbom);altered['packages'][1]['sourceInfo']='other'
  self.assertEqual(mod.verified_binary_metadata(altered,image),set())
if __name__=='__main__':unittest.main()
