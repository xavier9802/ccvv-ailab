import base64, copy, hashlib, json, os, subprocess, sys, tempfile, time, unittest
from pathlib import Path
from unittest.mock import patch
ROOT=Path(__file__).resolve().parents[2];sys.path.insert(0,str(ROOT/'infra/release-toolkit'))
from release import candidate,check_manifest,encode,sha,policy,stage,checked,Reject
from agent import release_feed,fetch_release
from types import SimpleNamespace
from urllib.error import HTTPError
CLI=ROOT/'infra/release-toolkit/release.py';SIGN=ROOT/'infra/updater/release-sign.py'
CORE='ghcr.io/example-owner/ccvv-ailab-core@sha256:'+'a'*64
class ReleaseTests(unittest.TestCase):
 @classmethod
 def setUpClass(cls):
  cls.tmp=tempfile.TemporaryDirectory();cls.root=Path(cls.tmp.name);cls.priv=cls.root/'key.pem';cls.pub=cls.root/'pub.pem'
  subprocess.run(['openssl','genpkey','-algorithm','ED25519','-out',str(cls.priv)],check=True);cls.priv.chmod(0o600)
  subprocess.run(['openssl','pkey','-in',str(cls.priv),'-pubout','-out',str(cls.pub)],check=True)
 @classmethod
 def tearDownClass(cls):cls.tmp.cleanup()
 def setUp(self):
  self.d=Path(tempfile.mkdtemp(dir=self.root));self.c={'channel':'stable','keyId':'owner','repositories':{'core':[CORE.split('@')[0]],'worker':['ghcr.io/example-owner/ccvv-ailab-worker'],'runtime':['ghcr.io/example-owner/ccvv-ailab-runtime']}};self.p=self.d/'policy.json';self.p.write_bytes(encode(self.c));self.site=self.d/'site';self.site.mkdir();(self.site/'.ccvv-release-site').touch();self.notes=self.d/'notes.md';self.notes.write_text('Test notes only');self.report=self.d/'report.md';self.report.write_text('Synthetic test fixture, not real staging approval.');self.make_candidate()
 def make_candidate(self):
  files={'ci-tests.log':b'test fixture','license-report.json':encode({'status':'PASS','blockedCount':0}),'sbom.spdx.json':b'{}','THIRD_PARTY_NOTICES.txt':b'test fixture','core.spdx.json':encode({'spdxVersion':'SPDX-2.3','packages':[{'name':'fixture'}]}),'core.image.json':encode({'ref':CORE,'platform':'linux/amd64','manifestType':'application/vnd.oci.image.manifest.v1+json'})}
  for n,b in files.items():(self.d/n).write_bytes(b)
  self.b=self.d/'candidate.json';self.b.write_bytes(encode({'format':1,'version':'5.0.0-rc.2','sourceCommit':'a'*40,'run':'123-1','components':{'core':CORE},'evidence':{n:sha(b) for n,b in files.items()}}))
 def manifest(self,sequence=2,source=1):
  now=int(time.time());return {'format':1,'product':'ccvv-ailab','version':'5.0.0-rc.2','sequence':sequence,'fromSequence':source,'channel':'stable','issuedAt':now-1,'expiresAt':now+600,'components':{'core':CORE},'migrations':[],'notes':'Test notes only','rollbackCompatible':True}
 def envelope(self,m,name='signed.json'):
  p=self.d/(name+'.raw');p.write_bytes(encode(m));out=self.d/name;subprocess.run([sys.executable,str(SIGN),str(p),str(self.priv),str(out),'--key-id','owner'],check=True);return out
 def cli(self,name,*args,source=1,highest=1,ok=True):
  r=subprocess.run([sys.executable,str(CLI),name,'--policy',str(self.p),'--source',str(source),'--highest',str(highest),*map(str,args)],capture_output=True,text=True);self.assertEqual(r.returncode==0,ok,r.stdout+r.stderr);return r
 def stage(self,m,name,highest=None):
  p=self.envelope(m,name);return stage(SimpleNamespace(policy=self.p,public_key=self.pub,envelope=p,source=m['fromSequence'],highest=m['fromSequence'] if highest is None else highest,site=self.site))
 def test_roundtrip_cli(self):
  raw=self.d/'release.json';ap=self.d/'review.json';signed=self.d/'signed.json'
  self.cli('prepare','--candidate',self.b,'--sequence',2,'--notes',self.notes,'--rollback-compatible','--output',raw)
  self.cli('review-template','--candidate',self.b,'--manifest',raw,'--report',self.report,'--output',ap)
  r=json.loads(ap.read_text());self.assertTrue(all(v=='NOT_RUN' for v in r['checks'].values()));r['reviewer']='TEST ONLY';r['approvalSource']='https://github.com/xavier9802/ccvv-ailab/actions/runs/12345';r['releaseStage']='stable';r['checks']={k:'PASS' for k in r['checks']};r['waivers']={};ap.write_bytes(encode(r))
  args=['--candidate',self.b,'--manifest',raw,'--approval',ap,'--report',self.report,'--private-key',self.priv,'--public-key',self.pub,'--output',signed]
  self.cli('sign',*args);self.cli('verify','--envelope',signed,'--public-key',self.pub);self.cli('stage','--envelope',signed,'--public-key',self.pub,'--site',self.site)
  self.assertEqual((self.site/'stable.json').read_bytes(),signed.read_bytes());self.assertEqual((self.site/'stable/from-1.json').read_bytes(),signed.read_bytes());self.assertEqual(len(list(self.site.glob('releases/stable/2/*.json'))),1);idx=json.loads((self.site/'releases/stable-index.json').read_text());self.assertEqual(idx['channel'],'stable');self.assertEqual(idx['releases'][0]['sequence'],2);self.assertEqual(idx['releases'][0]['fromSequence'],1);self.assertTrue((self.site/idx['releases'][0]['path']).exists())
 def test_candidate_tamper(self):
  (self.d/'core.spdx.json').write_text('{}');self.assertRaisesRegex(Reject,'EVIDENCE_HASH',candidate,self.b)
 def test_policy_placeholder(self):
  self.p.write_bytes(encode({'keyId':'owner','channel':'stable','repositories':{'core':['ghcr.io/replace-owner/ccvv-ailab-core']}}));self.assertRaisesRegex(Reject,'POLICY_REPOSITORY',policy,self.p)
 def test_wrong_repository(self):
  m=self.manifest();m['components']['core']=CORE.replace('example-owner','other-owner');self.assertRaisesRegex(Reject,'IMAGE_NOT_APPROVED',check_manifest,m,self.c,1,1,int(time.time()))
 def test_mutable_tag(self):
  m=self.manifest();m['components']['core']=CORE.split('@')[0]+':latest';self.assertRaisesRegex(Reject,'IMAGE_NOT_APPROVED',check_manifest,m,self.c,1,1,int(time.time()))
 def test_runtime_requires_worker(self):
  m=self.manifest();m['components']['runtime']=self.c['repositories']['runtime'][0]+'@sha256:'+'b'*64;self.assertRaisesRegex(Reject,'RUNTIME_REQUIRES_COMPATIBLE_WORKER',check_manifest,m,self.c,1,1,int(time.time()))
 def test_expiry(self):
  m=self.manifest();m['expiresAt']=0;self.assertRaisesRegex(Reject,'RELEASE_EXPIRED',check_manifest,m,self.c,1,1,int(time.time()))
 def test_wrong_source_and_replay(self):
  m=self.manifest();self.assertRaisesRegex(Reject,'RELEASE_SEQUENCE',check_manifest,m,self.c,0,1,int(time.time()));self.assertRaisesRegex(Reject,'RELEASE_SEQUENCE',check_manifest,m,self.c,1,2,int(time.time()))
 def test_unsafe_migration(self):
  m=self.manifest();m['migrations']=[{'id':'bad','table':'patients','column':'a','type':'text'}];self.assertRaisesRegex(Reject,'MIGRATION_UNSAFE',check_manifest,m,self.c,1,1,int(time.time()))
 def test_unsigned_or_tampered(self):
  p=self.envelope(self.manifest());e=json.loads(p.read_text());e['payload']=base64.b64encode(b'{}').decode();p.write_bytes(encode(e));self.assertRaisesRegex(Reject,'SIGNATURE_INVALID',checked,p,self.c,self.pub,1,1)
 def test_history_index_contains_only_verified_immutable_archive_entries(self):
  self.stage(self.manifest(2,1),'history-a.json')
  index=json.loads((self.site/'releases/stable-index.json').read_text())
  self.assertEqual(index['product'],'ccvv-ailab')
  self.assertEqual(index['channel'],'stable')
  self.assertEqual(len(index['releases']),1)
  item=index['releases'][0]
  self.assertEqual(item['sequence'],2)
  self.assertEqual(item['fromSequence'],1)
  self.assertEqual(item['keyId'],'owner')
  self.assertEqual(len(item['payloadSha256']),64)
  self.assertTrue((self.site/item['path']).is_file())

 def test_multisource_archive(self):
  self.stage(self.manifest(2,1),'a.json');self.stage(self.manifest(3,2),'b.json');self.assertTrue((self.site/'stable/from-1.json').exists());self.assertTrue((self.site/'stable/from-2.json').exists());self.assertEqual(checked(self.site/'stable.json',self.c,self.pub,2,2)[0]['sequence'],3)
  self.stage(self.manifest(4,1),'c.json',highest=3);self.assertEqual(checked(self.site/'stable/from-1.json',self.c,self.pub,1,3)[0]['sequence'],4)
 def test_collision(self):
  self.stage(self.manifest(2,1),'a.json');m=self.manifest(2,0);self.assertRaisesRegex(Reject,'SEQUENCE_COLLISION',self.stage,m,'b.json')
 def test_refresh_same_release(self):
  m=self.manifest();self.stage(m,'a.json');m['expiresAt']+=20;self.stage(m,'b.json');self.assertEqual(len(list(self.site.glob('releases/stable/2/*.json'))),2)
 def test_archive_regression(self):
  self.stage(self.manifest(3,1),'a.json');self.assertRaisesRegex(Reject,'ARCHIVE_SEQUENCE_REGRESSION',self.stage,self.manifest(2,0),'b.json')
 def test_review_not_run_blocks(self):
  m=self.d/'release.json';m.write_bytes(encode(self.manifest()));a=self.d/'approval.json';self.cli('review-template','--candidate',self.b,'--manifest',m,'--report',self.report,'--output',a)
  self.cli('sign','--candidate',self.b,'--manifest',m,'--approval',a,'--report',self.report,'--private-key',self.priv,'--public-key',self.pub,'--output',self.d/'no.json',ok=False)
 def test_alpha_waivers_are_separate_from_update_feed_channel(self):
  for stage,allowed in [('alpha',True),('stable',False)]:
   self.c['channel']='stable';self.p.write_bytes(encode(self.c))
   m=self.manifest();m['channel']='stable'
   raw=self.d/(stage+'-manifest.json');raw.write_bytes(encode(m))
   approval=self.d/(stage+'-approval.json')
   self.cli('review-template','--candidate',self.b,'--manifest',raw,'--report',self.report,'--output',approval)
   r=json.loads(approval.read_text());r['reviewer']='TEST ONLY';r['approvalSource']='https://github.com/xavier9802/ccvv-ailab/actions/runs/12345';r['releaseStage']=stage
   for key in r['checks']:
    if key=='rollbackCompatibility':r['checks'][key]='PASS'
    else:
     r['checks'][key]='WAIVED'
     r['waivers'][key]='Explicit unit-test waiver only; this evidence was not run and is not claimed as PASS.'
   approval.write_bytes(encode(r))
   args=['--candidate',self.b,'--manifest',raw,'--approval',approval,'--report',self.report,'--private-key',self.priv,'--public-key',self.pub,'--output',self.d/(stage+'-signed.json')]
   self.cli('sign',*args,ok=allowed)
 def test_source_routes(self):
  c={'feed':'https://owner.github.io/release/stable.json','channel':'stable'};self.assertEqual(release_feed(c,{'sequence':1}),c['feed']);c['feedMode']='by-source';self.assertEqual(release_feed(c,{'sequence':4}),'https://owner.github.io/release/stable/from-4.json');c['feed']+='?bad=1';self.assertRaisesRegex(Reject,'FEED_PATH_INVALID',release_feed,c,{'sequence':4})
 def test_missing_route(self):
  c={'feed':'https://owner.github.io/release/stable.json','channel':'stable','feedMode':'by-source'}
  with patch('agent.fetch_json',side_effect=HTTPError(c['feed'],404,'missing',{},None)):self.assertRaisesRegex(Reject,'NO_RELEASE_FOR_SOURCE',fetch_release,c,{'sequence':1})
if __name__=='__main__':unittest.main()
