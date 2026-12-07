import hashlib, json, os, subprocess, sys, tempfile, time, unittest
from pathlib import Path
from unittest.mock import patch
ROOT=Path(__file__).resolve().parents[2]
sys.path.insert(0,str(ROOT/'infra/release-toolkit'))
import ota
import release as rt

class OtaTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory(); self.addCleanup(self.tmp.cleanup)
        self.d=Path(self.tmp.name); self.site=self.d/'site';self.site.mkdir()
        (self.site/'.ccvv-release-site').touch()
        subprocess.run(['git','init','-q',str(self.site)],check=True)
        subprocess.run(['git','-C',str(self.site),'-c','user.name=Fixture','-c','user.email=fixture@example.invalid','commit','--allow-empty','-qm','fixture'],check=True)
        self.key=self.d/'key.pem';self.pub=self.d/'pub.pem'
        subprocess.run(['openssl','genpkey','-algorithm','ED25519','-out',str(self.key)],check=True);self.key.chmod(0o600)
        subprocess.run(['openssl','pkey','-in',str(self.key),'-pubout','-out',str(self.pub)],check=True)
        self.policy=ota.make_policy('stable','fixture')
        self.image=self.policy['repositories']['core'][0]+'@sha256:'+'a'*64
        now=int(time.time())
        m={'format':1,'product':'ccvv-ailab','version':'0.4.0-alpha.3','sequence':4,'fromSequence':3,'channel':'stable','issuedAt':now-5,'expiresAt':now+600,'components':{'core':self.image},'migrations':[],'notes':'Fixture baseline','rollbackCompatible':True}
        raw=self.d/'baseline.json';raw.write_bytes(rt.encode(m))
        subprocess.run([sys.executable,str(ROOT/'infra/updater/release-sign.py'),str(raw),str(self.key),str(self.site/'stable.json'),'--key-id','fixture'],check=True)
        self.request={'version':'0.4.0-alpha.5','channel':'stable','stage':'alpha','worker':False,'notes':'Fixture OTA release notes','rollbackCompatible':True,'catchupCompatibility':'Synthetic fixture attestation of direct Core-only compatibility.','waivers':{k:'Synthetic test only: manual validation was not performed.' for k in ota.MANUAL_GATES}}
        evidence={'ci-tests.log':b'fixture','license-report.json':rt.encode({'status':'PASS','blockedCount':0}),'sbom.spdx.json':b'{}','THIRD_PARTY_NOTICES.txt':b'fixture','core.spdx.json':rt.encode({'spdxVersion':'SPDX-2.3','packages':[{'name':'fixture'}]}),'core.image.json':rt.encode({'ref':self.image,'platform':'linux/amd64','manifestType':'application/vnd.oci.image.manifest.v1+json'})}
        for name,content in evidence.items():(self.d/name).write_bytes(content)
        self.candidate=self.d/'candidate.json';self.candidate.write_bytes(rt.encode({'format':1,'version':self.request['version'],'sourceCommit':'a'*40,'run':'123-1','components':{'core':self.image},'evidence':{k:rt.sha(v) for k,v in evidence.items()}}))
        self.env={'RELEASE_KEY_ID':'fixture','RELEASE_PUBLIC_KEY_SHA256':hashlib.sha256(self.pub.read_bytes()).hexdigest(),'OTA_ED25519_PRIVATE_KEY':self.key.read_text(),'GITHUB_SHA':'a'*40,'GITHUB_RUN_ID':'123','GITHUB_RUN_ATTEMPT':'1'}
    def test_sign_and_stage(self):
        bundle=self.d/'bundle'
        with patch.dict(os.environ,self.env):
            ota.sign_bundle(self.site,bundle,self.candidate,self.request)
            self.assertNotIn('OTA_ED25519_PRIVATE_KEY',os.environ)
            result=ota.stage_bundle(self.site,bundle,self.request)
        self.assertEqual((result['source'],result['sequence']),(4,5))
        self.assertEqual((self.site/'stable/from-4.json').read_bytes(),(bundle/'signed.json').read_bytes())
        self.assertTrue((self.site/'releases/stable-index.json').exists())
        self.assertEqual(result['sources'],[4,3])
        old,_,_=rt.checked(self.site/'stable/from-3.json',self.policy,self.pub,3,4)
        self.assertEqual(old['sequence'],5)
        self.assertEqual((self.site/'stable.json').read_bytes(),(bundle/'signed.json').read_bytes())
        self.assertEqual(len(list((self.site/'releases/stable/5').glob('*.json'))),2)
        self.assertFalse(any('private' in p.name for p in bundle.iterdir()))
    def test_worker_boundary_blocks_catchup(self):
        m,_,_=rt.historical(self.site/'stable.json',self.policy,self.pub)
        m['components']['worker']=self.policy['repositories']['worker'][0]+'@sha256:'+'b'*64
        raw=self.d/'worker-baseline.json';raw.write_bytes(rt.encode(m))
        (self.site/'stable.json').unlink()
        subprocess.run([sys.executable,str(ROOT/'infra/updater/release-sign.py'),str(raw),str(self.key),str(self.site/'stable.json'),'--key-id','fixture'],check=True)
        self.assertEqual(ota.compatible_sources(self.site,self.policy,self.pub,self.request['version']),[4])
    def test_missing_signed_route_blocks_publication(self):
        bundle=self.d/'bundle'
        with patch.dict(os.environ,self.env):
            ota.sign_bundle(self.site,bundle,self.candidate,self.request)
            (bundle/'from-3.json').unlink()
            with self.assertRaisesRegex(rt.Reject,'OTA_ROUTE_SET_MISMATCH'):
                ota.stage_bundle(self.site,bundle,self.request)
        self.assertFalse((self.site/'stable/from-4.json').exists())
    def test_no_attestation_limits_release_to_immediate_source(self):
        bundle=self.d/'bundle';self.request['catchupCompatibility']=None
        with patch.dict(os.environ,self.env):
            ota.sign_bundle(self.site,bundle,self.candidate,self.request)
            result=ota.stage_bundle(self.site,bundle,self.request)
        self.assertEqual(result['sources'],[4])
        self.assertFalse((self.site/'stable/from-3.json').exists())
    def test_wrong_fingerprint_rejected(self):
        with patch.dict(os.environ,{**self.env,'RELEASE_PUBLIC_KEY_SHA256':'0'*64}):
            with self.assertRaisesRegex(rt.Reject,'TRUSTED_PUBLIC_KEY_FINGERPRINT_MISMATCH'):
                ota.sign_bundle(self.site,self.d/'bad',self.candidate,self.request)
    def test_signed_history_rejects_duplicate_and_downgrade(self):
        for version,error in [('0.4.0-alpha.3','OTA_VERSION_ALREADY_EXISTS'),('0.4.0-alpha.2','OTA_VERSION_NOT_ADVANCING')]:
            with self.assertRaisesRegex(rt.Reject,error):
                ota.verified_history(self.site,self.policy,self.pub,version)
    def test_sample_waiver_rejected(self):
        req=self.d/'request.json';pkg=self.d/'package.json'
        pkg.write_bytes(rt.encode({'version':self.request['version']}))
        req.write_bytes(rt.encode(self.request));self.assertEqual(ota.request(req,pkg),self.request)
        self.request['waivers']['pwa']='EXAMPLE ONLY: replace before publishing';req.write_bytes(rt.encode(self.request))
        with self.assertRaisesRegex(rt.Reject,'OTA_EXPLICIT_WAIVERS_REQUIRED'):ota.request(req,pkg)

    def test_final_release_requires_bound_review_and_disallows_waivers(self):
        r=dict(self.request,version='0.5.0',stage='stable',waivers={},catchupCompatibility=None)
        self.assertEqual(ota.validate_request(r,'0.5.0'),r)
        with self.assertRaisesRegex(rt.Reject,'OTA_FINAL_NO_WAIVERS_OR_CATCHUP'):ota.validate_request(dict(r,waivers={'pwa':'fixture'}),'0.5.0')
        candidate=rt.load(self.candidate);candidate['version']='0.5.0';self.candidate.write_bytes(rt.encode(candidate));candidate_sha=rt.sha(self.candidate.read_bytes())
        now=int(time.time());review={'format':1,'sourceCommit':candidate['sourceCommit'],'candidateSha256':candidate_sha,'reviewer':'fixture','reviewedAt':now-1,'expiresAt':now+600,'checks':{k:{'status':'PASS','evidenceSha256':'d'*64} for k in ota.FINAL_GATES}}
        with patch.dict(os.environ,self.env):
            with self.assertRaisesRegex(rt.Reject,'OTA_FINAL_REVIEW_REQUIRED'):ota.sign_bundle(self.site,self.d/'unreviewed',self.candidate,r)
            with self.assertRaisesRegex(rt.Reject,'OTA_FINAL_REVIEW_BINDING'):ota.sign_bundle(self.site,self.d/'mismatched',self.candidate,r,dict(review,candidateSha256='e'*64))
            bundle=self.d/'final';ota.sign_bundle(self.site,bundle,self.candidate,r,review)
            self.assertEqual(rt.load(bundle/'approval.json')['releaseStage'],'stable')
            self.assertTrue(all(v=='PASS' for v in rt.load(bundle/'approval.json')['checks'].values()))
            self.assertEqual(rt.load(bundle/'report.json')['finalReview'],review)
            self.assertEqual(ota.stage_bundle(self.site,bundle,r)['sources'],[4])
        self.assertEqual(ota.verified_history(self.site,self.policy,self.pub,'0.5.1-alpha.1'),5)
        with self.assertRaisesRegex(rt.Reject,'OTA_VERSION_NOT_ADVANCING'):ota.verified_history(self.site,self.policy,self.pub,'0.5.0-alpha.99')

if __name__=='__main__':unittest.main()
