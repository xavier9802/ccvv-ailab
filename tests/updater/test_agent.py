import sys,unittest,tempfile,subprocess,time,base64,json,copy
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[2]/'infra/updater'))
from agent import verify,Reject,Engine,dump,Host,parse,guard_legacy_rollback
REF='registry.example.com/ailab/core@sha256:'+'a'*64
OLD='registry.example.com/ailab/core@sha256:'+'b'*64
class FakeHost:
 def __init__(self,fail=False): self.ref=OLD;self.fail=fail;self.calls=[]
 def preflight(self,m,**kwargs): self.calls.append('preflight');return ['core','installer']
 def pull(self,ref,offline):self.calls.append('pull')
 def idle(self):return {'apps':[]}
 def maintenance(self,enabled):self.calls.append('maintenance:'+str(enabled))
 def stop(self,s):self.calls.append('stop:'+','.join(s))
 def backup(self,d,s):d.mkdir();self.calls.append('backup');(d/'metadata.json').write_text('{}')
 def migrate(self,ops):self.calls.append('migrate')
 def update_env(self,i):self.ref=i['core'];self.calls.append('switch')
 def envdata(self):return '',{'NP_CORE_IMAGE':self.ref}
 def start(self,s):self.calls.append('start:'+','.join(s))
 def health(self,s,i):
  if self.fail and self.ref==REF:raise Reject('HEALTH_TIMEOUT')
 def restore(self,d,restore_runtime=False):self.ref=OLD;self.calls.append('restore');return {'core':OLD}
 def image(self,ref):return ref
class Test(unittest.TestCase):
 @classmethod
 def setUpClass(cls):
  cls.d=tempfile.TemporaryDirectory();cls.root=Path(cls.d.name);cls.priv=cls.root/'private.pem';cls.pub=cls.root/'release-public.pem'
  subprocess.run(['openssl','genpkey','-algorithm','ED25519','-out',str(cls.priv)],check=True,capture_output=True);subprocess.run(['openssl','pkey','-in',str(cls.priv),'-pubout','-out',str(cls.pub)],check=True,capture_output=True)
  cls.cfg={'keyId':'owner','channel':'stable','repositories':{'core':['registry.example.com/ailab/core']}};cls.base={'version':'5.0.0-rc.1','sequence':1,'highest':1,'history':[]}
 @classmethod
 def tearDownClass(cls):cls.d.cleanup()
 def manifest(self):
  now=int(time.time());return {'format':1,'product':'ccvv-ailab','version':'5.0.0-rc.2','sequence':2,'fromSequence':1,'channel':'stable','issuedAt':now-1,'expiresAt':now+1200,'components':{'core':REF},'migrations':[],'notes':'test','rollbackCompatible':True}
 def signed(self,m):
  raw=json.dumps(m).encode();f=self.root/'message';f.write_bytes(raw);s=subprocess.run(['openssl','pkeyutl','-sign','-inkey',str(self.priv),'-rawin','-in',str(f)],check=True,capture_output=True).stdout;return {'keyId':'owner','payload':base64.b64encode(raw).decode(),'signature':base64.b64encode(s).decode()}
 def check(self,m):return verify(self.signed(m),self.pub,self.cfg,self.base)
 def test_signature(self):self.assertEqual(self.check(self.manifest())[0]['sequence'],2)
 def test_publisher_cli_roundtrip(self):
  m=self.manifest(); f=self.root/'manifest.json'; out=self.root/'signed.json';f.write_text(json.dumps(m))
  script=Path(__file__).resolve().parents[2]/'infra/updater/release-sign.py'
  subprocess.run([sys.executable,str(script),str(f),str(self.priv),str(out),'--key-id','owner'],check=True,capture_output=True)
  self.assertEqual(verify(json.loads(out.read_text()),self.pub,self.cfg,self.base)[0],m)
 def test_tamper(self):
  e=self.signed(self.manifest());e['payload']=base64.b64encode(b'{}').decode()
  with self.assertRaisesRegex(Reject,'SIGNATURE_INVALID'):verify(e,self.pub,self.cfg,self.base)
 def test_unknown_key(self):
  e=self.signed(self.manifest());e['keyId']='unknown'
  with self.assertRaisesRegex(Reject,'UNTRUSTED_KEY'):verify(e,self.pub,self.cfg,self.base)
 def test_sequence(self):
  m=self.manifest();m['sequence']=1
  with self.assertRaisesRegex(Reject,'RELEASE_SEQUENCE'):self.check(m)
 def test_wrong_source_version(self):
  m=self.manifest();m['fromSequence']=0
  with self.assertRaisesRegex(Reject,'RELEASE_SEQUENCE'):self.check(m)
 def test_expired(self):
  m=self.manifest();m['expiresAt']=0
  with self.assertRaisesRegex(Reject,'RELEASE_EXPIRED'):self.check(m)
 def test_tag(self):
  m=self.manifest();m['components']['core']='registry.example.com/ailab/core:latest'
  with self.assertRaisesRegex(Reject,'IMAGE_NOT_APPROVED'):self.check(m)
 def test_wrong_repo(self):
  m=self.manifest();m['components']['core']=REF.replace('/core','/malicious')
  with self.assertRaisesRegex(Reject,'IMAGE_NOT_APPROVED'):self.check(m)
 def test_rollback_compatibility(self):
  m=self.manifest();m['rollbackCompatible']=False
  with self.assertRaisesRegex(Reject,'ROLLBACK_COMPATIBILITY_REQUIRED'):self.check(m)
 def test_wrong_channel(self):
  m=self.manifest();m['channel']='beta'
  with self.assertRaisesRegex(Reject,'RELEASE_INCOMPATIBLE'):self.check(m)
 def test_migration(self):
  m=self.manifest();m['migrations']=[{'id':'add_foo','table':'np_catalog','column':'foo','type':'text'}];self.check(m);m['migrations'][0]['column']='x;drop table'
  with self.assertRaisesRegex(Reject,'MIGRATION_UNSAFE'):self.check(m)
 def test_migration_table_scope(self):
  m=self.manifest();m['migrations']=[{'id':'add_foo','table':'patients','column':'foo','type':'text'}]
  with self.assertRaisesRegex(Reject,'MIGRATION_UNSAFE'):self.check(m)
 def test_runtime_requires_worker(self):
  m=self.manifest();m['components']['runtime']=REF;cfg=copy.deepcopy(self.cfg);cfg['repositories']['runtime']=cfg['repositories']['core']
  with self.assertRaisesRegex(Reject,'RUNTIME_REQUIRES_COMPATIBLE_WORKER'):verify(self.signed(m),self.pub,cfg,self.base)
 def test_runtime_rotation_preserves_installed_and_previous(self):
  d=Path(tempfile.mkdtemp(dir=self.root));h=Host({'project':str(d)});h.policy=d/'policy.json';dump(h.policy,{'runtimes':{'ailab-node22-v1':OLD},'keys':[]});h.image=lambda r:r
  c={'apps':[{'installer':{'kind':'native','image':OLD},'previousRelease':{'spec':{'kind':'native','image':OLD}}}]};v=h.runtime_plan(REF,c)
  self.assertEqual(v['runtimes']['ailab-node22-v1'],REF);self.assertEqual(v['runtimeHistory']['ailab-node22-v1'],[OLD])
  c['apps'][0]['installer']['image']='unknown';self.assertRaisesRegex(Reject,'APP_RUNTIME_NOT_APPROVED',h.runtime_plan,REF,c)
 def test_native_v5_rollback_guard(self):
  for spec in [{'packageFormat':3},{'pwa':{'manifest':'/apps/x/manifest.webmanifest'}},{'entrypoint':'apps/web/server.js'},{'storage':{'quotaMiB':128}}]:
   c={'apps':[{'installer':spec}]}
   self.assertRaisesRegex(Reject,'NATIVE_V5_ROLLBACK_REQUIRES_OPERATOR',guard_legacy_rollback,c,'0.4.0-alpha.5')
   self.assertIsNone(guard_legacy_rollback(c,'0.5.0'))
   self.assertRaisesRegex(Reject,'NATIVE_V5_ROLLBACK_REQUIRES_OPERATOR',guard_legacy_rollback,{'apps':[{'previousRelease':{'spec':spec}}]},'0.4.0-alpha.5')
  self.assertIsNone(guard_legacy_rollback({'apps':[{'installer':{'kind':'native'}}]},'0.4.0-alpha.5'))
 def test_pending_configuration_blocks_platform_ota(self):
  h=Host({'project':str(self.root)})
  h.catalog=lambda:{'installerJob':{'status':'AWAITING_CONFIG'}}
  self.assertRaisesRegex(Reject,'APP_TASK_ACTIVE',h.idle)
 def test_duplicate_json(self):
  with self.assertRaisesRegex(Reject,'DUPLICATE_JSON_KEY'):parse(b'{"x":1,"x":2}')
 def engine(self,host):
  d=Path(tempfile.mkdtemp(dir=self.root));(d/'backups').mkdir();(d/'release-public.pem').write_bytes(self.pub.read_bytes());dump(d/'state.json',copy.deepcopy(self.base));return Engine(d,self.cfg,host)
 def runjob(self,e,m):
  plan=e.check(self.signed(m));e.queue(plan['digest'],'admin');end=time.monotonic()+5
  while e.status()['job']['status']=='RUNNING' and time.monotonic()<end:time.sleep(.01)
  return e.status()
 def test_status_legacy_ipc_shape_and_mode_metadata(self):
  e=self.engine(FakeHost());before=(e.home/'state.json').read_bytes();state=copy.deepcopy(e.state)
  for cfg in [dict(self.cfg),dict(self.cfg,feedMode='legacy',githubRepo='unused/repo')]:
   e.cfg=cfg;self.assertEqual(e.status(),state)
  e.cfg=dict(self.cfg,feedMode='by-source')
  self.assertEqual(e.status(),dict(state,feedMode='by-source'))
  e.cfg=dict(self.cfg,feedMode='github-release',githubRepo='xavier9802/ccvv-ailab')
  self.assertEqual(e.status(),dict(state,feedMode='github-release',githubRepo='xavier9802/ccvv-ailab'))
  self.assertEqual(e.state,state);self.assertEqual((e.home/'state.json').read_bytes(),before)
 def test_success(self):
  h=FakeHost();e=self.engine(h);s=self.runjob(e,self.manifest());self.assertEqual(s['job']['status'],'SUCCEEDED');self.assertEqual(s['sequence'],2);self.assertLess(h.calls.index('backup'),h.calls.index('switch'))
 def test_failed_health_rollback(self):
  h=FakeHost(True);e=self.engine(h);s=self.runjob(e,self.manifest());self.assertEqual(s['job']['status'],'ROLLED_BACK');self.assertEqual(s['sequence'],1);self.assertEqual(h.ref,OLD)
 def test_restart_fail_closed(self):
  h=FakeHost();e=self.engine(h);e.state['job']={'status':'RUNNING'};e.save();n=Engine(e.home,self.cfg,h);self.assertEqual(n.status()['job']['status'],'NEEDS_ATTENTION');self.assertRaises(Reject,n.check,self.signed(self.manifest()))
 def test_manual_rollback_monotonic(self):
  h=FakeHost();e=self.engine(h);self.runjob(e,self.manifest());e.queue(None,'admin',True);end=time.monotonic()+5
  while e.status()['job']['status']=='RUNNING' and time.monotonic()<end:time.sleep(.01)
  s=e.status();self.assertEqual(s['sequence'],1);self.assertEqual(s['highest'],2);self.assertRaises(Reject,e.check,self.signed(self.manifest()))
 def test_check_required(self):self.assertRaises(Reject,self.engine(FakeHost()).queue,'a'*64,'admin')
 def test_preload_missing(self):
  h=FakeHost();h.image=lambda r: (_ for _ in ()).throw(Reject('IMAGE_IDENTITY'));e=self.engine(h);self.assertRaises(Reject,e.check,self.signed(self.manifest()))
 def test_signed_package_permits_registry_pull_but_still_verifies(self):
  h=FakeHost();h.image=lambda r: (_ for _ in ()).throw(Reject('IMAGE_IDENTITY'));e=self.engine(h)
  env=self.signed(self.manifest())
  self.assertRaisesRegex(Reject,'IMAGE_IDENTITY',e.check,env)
  plan=e.check(env,online_package=True);self.assertFalse(plan['offline'])
  self.assertRaisesRegex(Reject,'SIGNED_PACKAGE_REQUIRED',e.check,None,online_package=True)
  bad=copy.deepcopy(env);bad['signature']=base64.b64encode(bytes(64)).decode()
  self.assertRaisesRegex(Reject,'SIGNATURE_INVALID',e.check,bad,online_package=True)
  self.assertRaisesRegex(Reject,'RELEASE_SEQUENCE',e.check,self.signed(dict(self.manifest(),sequence=1)),online_package=True)
 def test_direct_package_preserves_ota_sequence_and_rejects_replay(self):
  from unittest.mock import patch
  from agent import DIRECT_REPO,DIRECT_GATES,DIRECT_SMOKE,direct_descriptor
  core='ghcr.io/xavier9802/ccvv-ailab-core@sha256:'
  worker='ghcr.io/xavier9802/ccvv-ailab-worker@sha256:'
  oldc,oldw=core+'a'*64,worker+'b'*64
  newc,neww=core+'c'*64,worker+'d'*64
  d={'format':1,'product':'ccvv-ailab','repository':DIRECT_REPO,'sourceCommit':'e'*40,'run':'1-1','version':'0.7.0','baseline':{'version':'0.4.0-alpha.3','core':oldc,'worker':oldw},'components':{'core':newc,'worker':neww},'candidateSha256':'f'*64,'gateSha256':'a'*64,'smokeSha256':'b'*64,'checks':dict.fromkeys(DIRECT_GATES,'PASS'),'smokeChecks':dict.fromkeys(DIRECT_SMOKE,'PASS'),'rollbackCompatible':True}
  self.assertEqual(direct_descriptor(json.dumps(d).encode()),d)
  def pack(m):return {'descriptor':base64.b64encode(json.dumps(m).encode()).decode(),'attestation':base64.b64encode(b'fixture').decode()}
  h=FakeHost();h.ref=oldc
  h.envdata=lambda:('',{'NP_CORE_IMAGE':h.ref,'NP_WORKER_IMAGE':oldw if h.ref==oldc else neww})
  h.restore=lambda backup,restore_runtime=False:(setattr(h,'ref',oldc) or {'core':oldc,'worker':oldw})
  e=self.engine(h);e.cfg=copy.deepcopy(e.cfg);e.cfg['repositories']={'core':[core.split('@')[0]],'worker':[worker.split('@')[0]]};e.state.update(version='0.4.0-alpha.3',sequence=4,highest=4)
  with patch('agent.verify_direct_attestation'):
   invalid=copy.deepcopy(d);invalid['checks']['security']='BLOCKED'
   self.assertRaisesRegex(Reject,'DIRECT_GATES_BLOCKED',e.check_direct,pack(invalid))
   invalid=copy.deepcopy(d);invalid['baseline']['core']=core+'0'*64
   self.assertRaises(Reject,e.check_direct,pack(invalid))
   p=e.check_direct(pack(d));self.assertEqual(p['mode'],'direct');e.queue(p['digest'],'admin')
   end=time.monotonic()+5
   while e.status()['job']['status']=='RUNNING' and time.monotonic()<end:time.sleep(.01)
   s=e.status();self.assertEqual(s['job']['status'],'SUCCEEDED');self.assertEqual((s['version'],s['sequence'],s['highest'],s['deploymentMode']),('0.7.0',4,4,'direct'))
   self.assertRaisesRegex(Reject,'DIRECT_OTA_RECONCILIATION_REQUIRED',e.check)
   e.queue(None,'admin',True);end=time.monotonic()+5
   while e.status()['job']['status']=='RUNNING' and time.monotonic()<end:time.sleep(.01)
   s=e.status();self.assertEqual((s['version'],s['deploymentMode'],s['highest']),('0.4.0-alpha.3','ota',4))
   self.assertRaisesRegex(Reject,'DIRECT_REPLAY',e.check_direct,pack(d))
 def test_direct_descriptor_accepts_alpha_baseline_but_only_stable_target(self):
  from agent import DIRECT_REPO,DIRECT_GATES,DIRECT_SMOKE,direct_descriptor
  core='ghcr.io/xavier9802/ccvv-ailab-core@sha256:';worker='ghcr.io/xavier9802/ccvv-ailab-worker@sha256:'
  d={'format':1,'product':'ccvv-ailab','repository':DIRECT_REPO,'sourceCommit':'e'*40,'run':'1-1','version':'0.7.0','baseline':{'version':'0.4.0-alpha.3','core':core+'a'*64,'worker':worker+'b'*64},'components':{'core':core+'c'*64,'worker':worker+'d'*64},'candidateSha256':'f'*64,'gateSha256':'a'*64,'smokeSha256':'b'*64,'checks':dict.fromkeys(DIRECT_GATES,'PASS'),'smokeChecks':dict.fromkeys(DIRECT_SMOKE,'PASS'),'rollbackCompatible':True}
  self.assertEqual(direct_descriptor(json.dumps(d).encode()),d)
  invalid=copy.deepcopy(d);invalid['version']='0.7.0-alpha.1'
  self.assertRaisesRegex(Reject,'DIRECT_TARGET_STABLE_VERSION_REQUIRED',direct_descriptor,json.dumps(invalid).encode())
  invalid=copy.deepcopy(d);invalid['baseline']['version']='0.8.0'
  self.assertRaisesRegex(Reject,'DIRECT_BASELINE',direct_descriptor,json.dumps(invalid).encode())
 def test_adoption_requires_exact_running_signed_images(self):
  from unittest.mock import patch
  h=FakeHost();e=self.engine(h);worker=REF.replace('/core@','/worker@')
  e.cfg=copy.deepcopy(e.cfg);e.cfg['repositories']['worker']=[worker.split('@')[0]]
  e.state.update(version='5.0.0-rc.2',deploymentMode='direct',directCommit='e'*40)
  h.ref=REF;h.envdata=lambda:('',{'NP_CORE_IMAGE':REF,'NP_WORKER_IMAGE':worker})
  m=self.manifest();m['components']['worker']=worker
  with patch('agent.fetch_release',return_value=self.signed(dict(m,version='5.0.0-rc.3'))):
   self.assertRaisesRegex(Reject,'DIRECT_OTA_IDENTITY_MISMATCH',e.check_adoption)
  with patch('agent.fetch_release',return_value=self.signed(m)):
   plan=e.check_adoption();self.assertEqual(plan['mode'],'adopt')
   self.assertEqual(e.status()['sequence'],1)
   e.queue(plan['digest'],'admin')
   self.assertEqual((e.status()['deploymentMode'],e.status()['sequence'],e.status()['highest']),('ota',2,2))
   self.assertNotIn('switch',h.calls)

class GitHubReleaseTests(unittest.TestCase):
 def setUp(self):
  self.td=tempfile.TemporaryDirectory();self.home=Path(self.td.name)
  self.core_repo='ghcr.io/xavier9802/ccvv-ailab-core'
  self.worker_repo='ghcr.io/xavier9802/ccvv-ailab-worker'
  self.old_core=self.core_repo+'@sha256:'+'1'*64
  self.old_worker=self.worker_repo+'@sha256:'+'2'*64
  self.new_core=self.core_repo+'@sha256:'+'a'*64
  self.new_worker=self.worker_repo+'@sha256:'+'b'*64
  self.cfg={'project':'/opt/next-platform','origin':'https://ailab.example','feedMode':'github-release','githubRepo':'xavier9802/ccvv-ailab','githubRepoId':'1485355549','repositories':{'core':[self.core_repo],'worker':[self.worker_repo]},'databaseOverlay':False}
  (self.home/'backups').mkdir()
  (self.home/'state.json').write_text(json.dumps({'version':'0.8.5','sequence':0,'highest':0,'deploymentMode':'github-release','coreImage':self.old_core,'history':[]}))
 def tearDown(self):self.td.cleanup()
 def manifest(self,**overrides):
  m={'format':2,'product':'ccvv-ailab','version':'0.9.0','tag':'v0.9.0','repository':'xavier9802/ccvv-ailab','sourceCommit':'c'*40,'sourceRef':'refs/tags/v0.9.0','publishedAt':1765260000,'components':{'core':self.new_core,'worker':self.new_worker},'migrations':[],'notes':'V0.9.0 release','rollbackCompatible':True}
  m.update(overrides);return m
 def raw_pair(self,**overrides):
  return json.dumps(self.manifest(**overrides)).encode(),b'{"mediaType":"application/vnd.dev.sigstore.bundle+json"}\n'
 def host(self,fail_health=False):
  h=FakeHost(fail=fail_health);h.ref=self.old_core
  h.envdata=lambda:('',{'NP_CORE_IMAGE':h.ref,'NP_WORKER_IMAGE':self.old_worker if h.ref==self.old_core else self.new_worker})
  h.restore=lambda backup,restore_runtime=False:(setattr(h,'ref',self.old_core) or {'core':self.old_core,'worker':self.old_worker})
  h.health=lambda s,i: (_ for _ in ()).throw(Reject('HEALTH_TIMEOUT')) if (fail_health and h.ref==self.new_core) else None
  return h
 def test_verify_github_release_validation_and_provenance_enforcement(self):
  from unittest.mock import patch, MagicMock
  from agent import verify_github_release, verify_github_release_attestation, unpack_github_release_package, release_feed
  self.assertEqual(release_feed(self.cfg,{'sequence':0}),'https://api.github.com/repos/xavier9802/ccvv-ailab/releases/latest')
  raw,bundle=self.raw_pair()
  # Fail closed when host trust root / gh CLI is missing
  self.assertRaisesRegex(Reject,'GITHUB_RELEASE_TRUST_NOT_CONFIGURED',verify_github_release,raw,bundle,self.cfg,{'version':'0.8.5'},self.home)
  # Reject unattested offline dict (no bypass!)
  self.assertRaisesRegex(Reject,'GITHUB_RELEASE_PACKAGE_FIELDS',unpack_github_release_package,self.manifest())
  # Reject non-main/non-tag sourceRef even before attestation check
  bad_ref_raw,bad_ref_bundle=self.raw_pair(sourceRef='refs/heads/feature-x')
  self.assertRaisesRegex(Reject,'SOURCE_REF_INVALID',verify_github_release,bad_ref_raw,bad_ref_bundle,self.cfg,{'version':'0.8.5'},self.home)
  # Verify exact gh attestation verify subprocess arguments & repository ID pinning
  with patch('agent.require_github_release_trust',return_value=(Path('/usr/bin/gh'),self.home/'direct-trusted-root.jsonl')):
   with patch('agent.subprocess.run',return_value=MagicMock(returncode=1,stdout=b'')):
    self.assertRaisesRegex(Reject,'GITHUB_RELEASE_ATTESTATION_INVALID',verify_github_release,raw,bundle,self.cfg,{'version':'0.8.5'},self.home)
   with patch('agent.subprocess.run',return_value=MagicMock(returncode=0,stdout=b'9999999999\n')):
    self.assertRaisesRegex(Reject,'GITHUB_RELEASE_REPOSITORY_IDENTITY',verify_github_release,raw,bundle,self.cfg,{'version':'0.8.5'},self.home)
   with patch('agent.subprocess.run',return_value=MagicMock(returncode=0,stdout=b'1485355549\n')) as run_mock:
    m,h=verify_github_release(raw,bundle,self.cfg,{'version':'0.8.5'},self.home)
    self.assertEqual(m['version'],'0.9.0');self.assertEqual(len(h),64)
    cmd=run_mock.call_args[0][0]
    self.assertIn('--deny-self-hosted-runners',cmd)
    self.assertIn('--source-ref',cmd);self.assertIn('refs/tags/v0.9.0',cmd)
    self.assertIn('https://github.com/xavier9802/ccvv-ailab/.github/workflows/release-images.yml@refs/tags/v0.9.0',cmd)
    # Same or older version cleanly reports NO_RELEASE_FOR_SOURCE
    r_same,b_same=self.raw_pair(version='0.8.5',tag='v0.8.5',sourceRef='refs/tags/v0.8.5')
    self.assertRaisesRegex(Reject,'NO_RELEASE_FOR_SOURCE',verify_github_release,r_same,b_same,self.cfg,{'version':'0.8.5'},self.home)
    # Stable beats prerelease of same version, and refs/heads/main is allowed for workflow_dispatch
    r_main,b_main=self.raw_pair(version='0.9.0',tag='v0.9.0',sourceRef='refs/heads/main')
    m_main,_=verify_github_release(r_main,b_main,self.cfg,{'version':'0.9.0-rc.1'},self.home)
    self.assertEqual(m_main['sourceRef'],'refs/heads/main')
    # Wrong repository or mutable tag or unsafe migration rejected
    self.assertRaisesRegex(Reject,'GITHUB_REPO_MISMATCH',verify_github_release,*self.raw_pair(repository='evil/ccvv-ailab'),self.cfg,{'version':'0.8.5'},self.home)
    self.assertRaisesRegex(Reject,'IMAGE_NOT_APPROVED',verify_github_release,*self.raw_pair(components={'core':self.core_repo+':latest'}),self.cfg,{'version':'0.8.5'},self.home)
    self.assertRaisesRegex(Reject,'MIGRATION_UNSAFE',verify_github_release,*self.raw_pair(migrations=[{'id':'bad','table':'users','column':'x','type':'text'}]),self.cfg,{'version':'0.8.5'},self.home)
 def test_github_release_upgrade_and_manual_rollback(self):
  from unittest.mock import patch
  h=self.host();e=Engine(self.home,self.cfg,h)
  self.assertEqual(e.status()['feedMode'],'github-release')
  self.assertEqual(e.status()['githubRepo'],'xavier9802/ccvv-ailab')
  with patch('agent.fetch_github_release',return_value=self.raw_pair()), patch('agent.verify_github_release_attestation') as attest_mock:
   plan=e.check()
   self.assertEqual(plan['mode'],'github-release');self.assertEqual(plan['offline'],False)
   e.queue(plan['digest'],'admin')
   self.assertEqual(attest_mock.call_count,2)
  end=time.monotonic()+5
  while e.status()['job']['status']=='RUNNING' and time.monotonic()<end:time.sleep(.01)
  st=e.status()
  self.assertEqual(st['job']['status'],'SUCCEEDED')
  self.assertEqual(st['version'],'0.9.0')
  self.assertEqual(st['deploymentMode'],'github-release')
  self.assertEqual(st['previous']['version'],'0.8.5')
  # One-click rollback returns cleanly to 0.8.5
  e.queue(None,'admin',rollback=True)
  end=time.monotonic()+5
  while e.status()['job']['status']=='RUNNING' and time.monotonic()<end:time.sleep(.01)
  st=e.status()
  self.assertEqual(st['job']['status'],'SUCCEEDED')
  self.assertEqual(st['version'],'0.8.5')
  self.assertEqual(st['rolledBack'],True)
 def test_github_release_failed_health_auto_rollbacks(self):
  from unittest.mock import patch
  h=self.host(fail_health=True);e=Engine(self.home,self.cfg,h)
  with patch('agent.fetch_github_release',return_value=self.raw_pair()), patch('agent.verify_github_release_attestation'):
   plan=e.check()
   e.queue(plan['digest'],'admin')
  end=time.monotonic()+5
  while e.status()['job']['status']=='RUNNING' and time.monotonic()<end:time.sleep(.01)
  st=e.status()
  self.assertEqual(st['job']['status'],'ROLLED_BACK')
  self.assertEqual(st['version'],'0.8.5')
  self.assertEqual(h.ref,self.old_core)
 def test_github_redirect_strips_host_and_authorization_headers(self):
  import urllib.request
  from agent import GitHubAllowRedirect
  req=urllib.request.Request('https://github.com/xavier9802/ccvv-ailab/releases/download/v0.9.0/ailab-release.json',headers={'Authorization':'Bearer secret-token','Accept':'application/octet-stream','User-Agent':'ccvv-ailab-updater'})
  req.add_unredirected_header('Host','github.com')
  req.add_header('Host','github.com')
  redirected=GitHubAllowRedirect().redirect_request(req,None,302,'Found',{},'https://release-assets.githubusercontent.com/github-production-release-asset/1/2')
  lower_keys={k.lower() for k,_ in redirected.header_items()}
  self.assertNotIn('host',lower_keys)
  self.assertNotIn('authorization',lower_keys)
  self.assertIn('accept',lower_keys)
  self.assertRaisesRegex(Reject,'REDIRECT_REJECTED',GitHubAllowRedirect().redirect_request,req,None,302,'Found',{},'https://evil.example/a')

if __name__=='__main__':unittest.main()
