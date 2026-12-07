import base64, importlib.util, os, subprocess, sys, tempfile, time, unittest
from contextlib import ExitStack, nullcontext
from types import SimpleNamespace
from pathlib import Path
from unittest.mock import patch
ROOT=Path(__file__).resolve().parents[2]
sys.path.insert(0,str(ROOT/'infra/release-toolkit'))
import ota, release as rt, trust
from agent import verify

def module(name,path):
    spec=importlib.util.spec_from_file_location(name,path);m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m);return m
bootstrap=module('trust_bootstrap',ROOT/'infra/release-toolkit/trust-bootstrap.py')
migration=module('trust_migration',ROOT/'infra/updater/migrate-trust.py')

class TrustTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory();self.addCleanup(self.tmp.cleanup)
        self.d=Path(self.tmp.name);self.site=self.d/'site';self.site.mkdir()
        (self.site/'.ccvv-release-site').touch()
        subprocess.run(['git','init','-q',str(self.site)],check=True)
        subprocess.run(['git','-C',str(self.site),'-c','user.name=Fixture','-c','user.email=fixture@example.invalid','commit','--allow-empty','-qm','fixture'],check=True)
        self.old,self.oldpub=self.key('old');self.new,self.newpub=self.key('new')
        self.oldpolicy=ota.make_policy('stable','ccvv-release-1');self.policy=ota.make_policy('stable','ccvv-release-2')
        self.image=self.policy['repositories']['core'][0]+'@sha256:'+'a'*64
        self.m=self.manifest(4,3,'0.4.0-alpha.3')
        self.write_signed(self.m,self.old,'ccvv-release-1',self.site/'stable.json')
        self.oldbytes=(self.site/'stable.json').read_bytes()
        archive=self.site/'releases/stable/4';archive.mkdir(parents=True)
        payload=base64.b64decode(rt.load(self.site/'stable.json')['payload'])
        (archive/(rt.sha(payload)+'.json')).write_bytes(self.oldbytes)
        route=self.site/'stable';route.mkdir();(route/'from-3.json').write_bytes(self.oldbytes)
        with patch.object(bootstrap,'OLD_SHA',trust.sha(self.oldpub.read_bytes())):
            self.raw=bootstrap.snapshot(self.site,self.oldpub,self.newpub)
        self.reg=trust.validate(self.raw);self.env={'OTA_TRUST_REGISTRY':self.raw.decode(),'RELEASE_KEY_ID':'ccvv-release-2','RELEASE_PUBLIC_KEY_SHA256':trust.sha(self.newpub.read_bytes()),'OTA_ED25519_PRIVATE_KEY':self.new.read_text(),'GITHUB_SHA':'a'*40,'GITHUB_RUN_ID':'123','GITHUB_RUN_ATTEMPT':'1'}
        self.r={'version':'0.4.0-alpha.5','channel':'stable','stage':'alpha','worker':False,'notes':'Synthetic trust migration fixture','rollbackCompatible':True,'catchupCompatibility':'Synthetic explicit compatibility attestation.','waivers':{k:'Synthetic fixture only; not a production test.' for k in ota.MANUAL_GATES}}
        evidence={'ci-tests.log':b'fixture','license-report.json':rt.encode({'status':'PASS','blockedCount':0}),'sbom.spdx.json':b'{}','THIRD_PARTY_NOTICES.txt':b'fixture','core.spdx.json':rt.encode({'spdxVersion':'SPDX-2.3','packages':[{'name':'fixture'}]}),'core.image.json':rt.encode({'ref':self.image,'platform':'linux/amd64','manifestType':'application/vnd.oci.image.manifest.v1+json'})}
        for k,v in evidence.items():(self.d/k).write_bytes(v)
        self.candidate=self.d/'candidate.json';self.candidate.write_bytes(rt.encode({'format':1,'version':self.r['version'],'sourceCommit':'a'*40,'run':'123-1','components':{'core':self.image},'evidence':{k:rt.sha(v) for k,v in evidence.items()}}))
    def key(self,name):
        private=self.d/(name+'.private.pem');public=self.d/(name+'.public.pem')
        subprocess.run(['openssl','genpkey','-algorithm','ED25519','-out',str(private)],check=True,capture_output=True);private.chmod(0o600)
        subprocess.run(['openssl','pkey','-in',str(private),'-pubout','-out',str(public)],check=True,capture_output=True)
        return private,public
    def manifest(self,n,source,version):
        now=int(time.time());return {'format':1,'product':'ccvv-ailab','version':version,'sequence':n,'fromSequence':source,'channel':'stable','issuedAt':now-1,'expiresAt':now+600,'components':{'core':self.image},'migrations':[],'notes':'Fixture release','rollbackCompatible':True}
    def write_signed(self,m,key,kid,path):
        raw=self.d/(path.name+'.raw');raw.write_bytes(rt.encode(m))
        subprocess.run([sys.executable,str(ROOT/'infra/updater/release-sign.py'),str(raw),str(key),str(path),'--key-id',kid],check=True,capture_output=True)
    def test_new_signing_without_old_private_key(self):
        self.old.unlink()
        with patch.dict(os.environ,self.env):
            self.assertEqual(ota.read_history(self.site,self.policy,self.newpub)[0],4)
            bundle=self.d/'bundle';ota.sign_bundle(self.site,bundle,self.candidate,self.r)
            result=ota.stage_bundle(self.site,bundle,self.r)
            self.assertEqual(result['sources'],[4])
            self.assertEqual(result['sequence'],5)
            self.assertEqual(ota.read_history(self.site,self.policy,self.newpub)[0],5)
            index=rt.load(self.site/'releases/stable-index.json')
            self.assertEqual({v['keyId'] for v in index['releases']},{'ccvv-release-1','ccvv-release-2'})
            new=rt.load(self.site/'stable/from-4.json')
            self.assertEqual(verify(new,self.newpub,self.policy,{'sequence':4,'highest':4})[0]['version'],'0.4.0-alpha.5')
            with self.assertRaisesRegex(rt.Reject,'UNTRUSTED_KEY'):
                verify(rt.parse(self.oldbytes),self.newpub,self.policy,{'sequence':3,'highest':3})
            with self.assertRaisesRegex(rt.Reject,'RELEASE_SEQUENCE'):
                verify(new,self.newpub,self.policy,{'sequence':4,'highest':5})
    def test_retired_key_cannot_add_new_history(self):
        for n in (4,5):
            with self.subTest(n=n):
                p=self.d/f'forged-{n}.json';self.write_signed(self.manifest(n,3,'0.4.0-alpha.9'),self.old,'ccvv-release-1',p)
                with patch.dict(os.environ,self.env),self.assertRaisesRegex(rt.Reject,'RETIRED_KEY_HISTORY_NOT_PINNED'):
                    rt.historical(p,self.policy,self.newpub)
    def test_active_key_cannot_rewrite_old_sequence(self):
        p=self.d/'rewrite.json';self.write_signed(self.manifest(4,3,'0.4.0-alpha.3'),self.new,'ccvv-release-2',p)
        with patch.dict(os.environ,self.env),self.assertRaisesRegex(rt.Reject,'TRUST_KEY_SEQUENCE_BOUNDARY'):
            rt.historical(p,self.policy,self.newpub)
    def test_unpinned_bytes_are_rejected(self):
        p=self.d/'reformatted.json';p.write_bytes(self.oldbytes+b'\n')
        with patch.dict(os.environ,self.env),self.assertRaisesRegex(rt.Reject,'RETIRED_KEY_HISTORY_NOT_PINNED'):
            rt.historical(p,self.policy,self.newpub)
    def test_removed_immutable_archive_fails_even_with_pointer(self):
        for p in (self.site/'releases/stable/4').glob('*.json'):p.unlink()
        with patch.dict(os.environ,self.env),self.assertRaisesRegex(rt.Reject,'TRUST_PINNED_ARCHIVE_MISSING'):
            ota.read_history(self.site,self.policy,self.newpub)
    def test_wrong_active_public_key_fails(self):
        with patch.dict(os.environ,self.env),self.assertRaisesRegex(rt.Reject,'TRUST_ACTIVE_FINGERPRINT'):
            rt.historical(self.site/'stable.json',self.policy,self.oldpub)
    def test_registry_rejects_private_key_and_key_reuse(self):
        r=rt.parse(self.raw);r['retired']['publicKeyPem']=self.old.read_text()
        with self.assertRaisesRegex(rt.Reject,'TRUST_PUBLIC_PEM'):trust.validate(rt.encode(r))
        r=rt.parse(self.raw);r['active']['keyId']=r['retired']['keyId']
        with self.assertRaisesRegex(rt.Reject,'TRUST_KEY_REUSE'):trust.validate(rt.encode(r))
    def test_migration_bundle_and_state_guard(self):
        bundle=self.d/'migration';bundle.mkdir();(bundle/'trust.json').write_bytes(self.raw);(bundle/'release-public.pem').write_bytes(self.newpub.read_bytes())
        with patch.object(migration,'OLD_SHA',trust.sha(self.oldpub.read_bytes())):
            r,raw,pub=migration.load_bundle(bundle,trust.sha(self.raw))
            self.assertEqual(pub,self.newpub.read_bytes())
            with self.assertRaisesRegex(rt.Reject,'MIGRATION_REGISTRY_FINGERPRINT_MISMATCH'):migration.load_bundle(bundle,'0'*64)
        cfg={'project':str(migration.ROOT),'channel':'stable','feed':migration.FEED,'feedMode':'by-source'}
        state={'version':'0.4.0-alpha.3','sequence':4,'highest':4,'coreImage':self.image,'job':{'status':'SUCCEEDED'}}
        migration.baseline(cfg,state,r)
        with self.assertRaisesRegex(rt.Reject,'MIGRATION_STATE_CHANGED'):migration.baseline(cfg,dict(state,highest=5),r)
        with self.assertRaisesRegex(rt.Reject,'MIGRATION_UPDATE_IN_PROGRESS'):migration.baseline(cfg,dict(state,job={'status':'RUNNING'}),r)
        original=b'NP_RELEASE_KEY_ID=ccvv-release-1\nNP_RELEASE_PUBLIC_KEY_FILE=/run/release-app/release-public.pem\nOTHER=preserved\n'
        self.assertEqual(migration.env_changed(original),original.replace(b'ccvv-release-1',b'ccvv-release-2'))

    def test_transaction_success_and_failed_compose_restores_previous_trust(self):
        for fail in (False,True):
            with self.subTest(fail=fail):
                work=self.d/('failed-host' if fail else 'success-host');home=work/'agent';root=work/'project';home.mkdir(parents=True);root.mkdir()
                core_dir=root/'runtime/release-app';core_dir.mkdir(parents=True)
                dropin=work/'systemd/50-trust-migration.conf'
                cfg={'project':str(root),'channel':'stable','feed':migration.FEED,'feedMode':'by-source','keyId':'ccvv-release-1'}
                state={'version':'0.4.0-alpha.3','sequence':4,'highest':4,'coreImage':self.image,'job':{'status':'SUCCEEDED'}}
                old=self.oldpub.read_bytes();new=self.newpub.read_bytes();(home/'config.json').write_bytes(rt.encode(cfg));(home/'state.json').write_bytes(rt.encode(state));(home/'release-public.pem').write_bytes(old);(core_dir/'release-public.pem').write_bytes(old)
                env=b'NP_RELEASE_KEY_ID=ccvv-release-1\nNP_RELEASE_PUBLIC_KEY_FILE=/run/release-app/release-public.pem\nNP_CORE_IMAGE='+self.image.encode()+b'\n'
                (root/'.env').write_bytes(env)
                before=(home/'state.json').read_bytes()
                class FakeHost:
                    def __init__(self,cfg):pass
                    def envdata(self):return '',{'NP_CORE_IMAGE':self_image}
                    def compose(self,*args):
                        if fail:raise rt.Reject('FIXTURE_COMPOSE_FAILURE')
                self_image=self.image
                with ExitStack() as stack:
                    for k,v in {'HOME':home,'ROOT':root,'DROPIN':dropin,'MARKER':home/'trust-migration-in-progress','OLD_SHA':trust.sha(old),'Host':FakeHost}.items():stack.enter_context(patch.object(migration,k,v))
                    for k in ('assert_config_files','assert_stopped','check_old_feed','owned_dir','command'):stack.enter_context(patch.object(migration,k))
                    stack.enter_context(patch.object(migration,'lock',return_value=nullcontext()))
                    stack.enter_context(patch.object(migration.os,'chown'))
                    args=SimpleNamespace(confirm='ROTATE-CCVV-RELEASE-KEY-2')
                    if fail:
                        with self.assertRaisesRegex(rt.Reject,'FIXTURE_COMPOSE_FAILURE'):migration.apply(args,self.reg,self.raw,new)
                    else:migration.apply(args,self.reg,self.raw,new)
                self.assertEqual((home/'state.json').read_bytes(),before)
                self.assertEqual((home/'release-public.pem').read_bytes(),old if fail else new)
                self.assertEqual((core_dir/'release-public.pem').read_bytes(),old if fail else new)
                self.assertEqual((root/'.env').read_bytes(),env if fail else env.replace(b'ccvv-release-1',b'ccvv-release-2'))
                self.assertEqual(rt.load(home/'config.json')['keyId'],'ccvv-release-1' if fail else 'ccvv-release-2')
                self.assertFalse((home/'trust-migration-in-progress').exists())
                self.assertTrue((home/'trust-migrations/ccvv-release-2/checksums.json').exists())

if __name__=='__main__':unittest.main()
