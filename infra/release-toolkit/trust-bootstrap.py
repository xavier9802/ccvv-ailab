#!/usr/bin/env python3
"""Generate a replacement key on the administrator workstation, never on production.
The public bundle is safe to transfer. The private file stays in a 0700 directory.
"""
import argparse, json, os, re, subprocess, sys
from pathlib import Path
import ota, release as rt, trust
from agent import require

REPO='xavier9802/ccvv-ailab'
FEED='https://xavier9802.github.io/ccvv-ailab-releases'
OLD_ID='ccvv-release-1'
OLD_SHA='45eed1825014038afc73a7609b3c031876cd04c3902cb8a7dda138d6d64c72f8'
NEW_ID='ccvv-release-2'
def snapshot(site,old_pub,new_pub):
    require(not os.environ.get('OTA_TRUST_REGISTRY'),'REMOVE_EXISTING_TRUST_ENV_FOR_BOOTSTRAP')
    old=trust.pem_valid(old_pub.read_bytes());new=trust.pem_valid(new_pub.read_bytes())
    require(trust.sha(old)==OLD_SHA,'OLD_PUBLIC_FINGERPRINT_MISMATCH')
    policy=ota.make_policy('stable',OLD_ID)
    highest,current,_,_=ota.read_history(site,policy,old_pub)
    require(highest==4 and current['version']=='0.4.0-alpha.3','PRODUCTION_BASELINE_CHANGED')
    archives=list((site/'releases/stable').glob('*/*.json'))
    pointers=list((site/'stable').glob('from-*.json'))+[site/'stable.json']
    paths=archives+pointers
    require(archives and {trust.sha(p.read_bytes()) for p in pointers}<={trust.sha(p.read_bytes()) for p in archives},'HISTORY_POINTER_NOT_ARCHIVED')
    hashes=set()
    for path in paths:
        rt.historical(path,policy,old_pub);hashes.add(trust.sha(path.read_bytes()))
    r={'format':1,'product':'ccvv-ailab','channel':'stable','active':{'keyId':NEW_ID,'publicKeySha256':trust.sha(new)},'retired':{'keyId':OLD_ID,'publicKeySha256':trust.sha(old),'publicKeyPem':old.decode('ascii'),'throughSequence':highest,'envelopeSha256':sorted(hashes)},'baseline':{'sequence':highest,'version':current['version'],'coreImage':current['components']['core'],'envelopeSha256':trust.sha((site/'stable.json').read_bytes())}}
    raw=rt.encode(r);trust.validate(raw);return raw
def prepare(a):
    require(os.name=='posix','POSIX_ADMIN_WORKSTATION_REQUIRED')
    os.umask(0o077);out=a.out.resolve()
    require(not out.exists(),'OUTPUT_ALREADY_EXISTS')
    require(trust.sha(trust.pem_valid(a.old_public.read_bytes()))==OLD_SHA,'OLD_PUBLIC_FINGERPRINT_MISMATCH')
    out.mkdir(mode=0o700,parents=False)
    private=out/'release-private.pem';public=out/'release-public.pem'
    subprocess.run(['openssl','genpkey','-algorithm','ED25519','-out',str(private)],check=True,capture_output=True,timeout=30)
    private.chmod(0o600)
    subprocess.run(['openssl','pkey','-in',str(private),'-pubout','-out',str(public)],check=True,capture_output=True,timeout=30)
    bundle=out/'public-migration';bundle.mkdir(mode=0o700)
    raw=snapshot(a.site,a.old_public,public)
    (bundle/'trust.json').write_bytes(raw);(bundle/'release-public.pem').write_bytes(public.read_bytes())
    print('Prepared public bundle:',bundle)
    print('New public key SHA256:',trust.sha(public.read_bytes()))
    print('Registry SHA256:',trust.sha(raw))
    print('Keep the private key in this restricted workstation directory; never transfer it to production.')
def gh(args,**kw):
    return subprocess.run(['gh',*args],check=True,timeout=60,**kw)
def configure(a):
    require(a.confirm=='CONFIGURE-CCVV-OTA-SIGNER','EXPLICIT_CONFIRMATION_REQUIRED')
    root=a.out.resolve();private=root/'release-private.pem';bundle=root/'public-migration';raw=(bundle/'trust.json').read_bytes();r=trust.validate(raw)
    require(r['retired']['keyId']==OLD_ID and r['retired']['publicKeySha256']==OLD_SHA and r['baseline']['sequence']==4 and r['active']['keyId']==NEW_ID,'MIGRATION_BASELINE_MISMATCH')
    require(root.is_dir() and not root.stat().st_mode&0o077 and private.is_file() and not private.is_symlink() and not private.stat().st_mode&0o077,'PRIVATE_KEY_PERMISSIONS')
    pub=subprocess.run(['openssl','pkey','-in',str(private),'-pubout'],check=True,capture_output=True,timeout=10).stdout
    require(trust.sha(pub)==r['active']['publicKeySha256'] and pub==(bundle/'release-public.pem').read_bytes(),'NEW_KEY_PAIR_MISMATCH')
    # Fail before touching any credentials unless the actual private repo is visible.
    repo=json.loads(gh(['api','repos/'+REPO],capture_output=True,text=True).stdout)
    require(repo['full_name']==REPO and repo['private'] is True and repo['default_branch']=='main' and repo.get('permissions',{}).get('admin') is True,'REPOSITORY_ADMIN_REQUIRED')
    env=json.loads(gh(['api','repos/'+REPO+'/environments/ota-signing'],capture_output=True,text=True).stdout)
    require((env.get('deployment_branch_policy') or {}).get('custom_branch_policies') is True,'EXACT_MAIN_ENVIRONMENT_REQUIRED')
    allowed=json.loads(gh(['api','repos/'+REPO+'/environments/ota-signing/deployment-branch-policies?per_page=100'],capture_output=True,text=True).stdout)
    require(allowed.get('total_count')==1 and len(allowed.get('branch_policies',[]))==1 and allowed['branch_policies'][0].get('name')=='main' and allowed['branch_policies'][0].get('type','branch')=='branch','EXACT_MAIN_ENVIRONMENT_REQUIRED')
    branch=json.loads(gh(['api','repos/'+REPO+'/branches/main'],capture_output=True,text=True).stdout)
    require(branch.get('protected') is True,'MAIN_NOT_PROTECTED')
    # No live release request may exist or be in flight during migration.
    ref=json.loads(gh(['api','repos/'+REPO+'/git/trees/main?recursive=1'],capture_output=True,text=True).stdout)
    require(not ref.get('truncated') and not any(v.get('path')=='release/ota-request.json' for v in ref.get('tree',[])),'LIVE_OTA_REQUEST_EXISTS')
    for workflow in ('ota-release.yml','release-v2.yml','publish-signed-release.yml','ota-readiness.yml'):
        for status in ('queued','in_progress','waiting','requested','pending'):
            runs=json.loads(gh(['api','repos/'+REPO+'/actions/workflows/'+workflow+'/runs?status='+status+'&per_page=1'],capture_output=True,text=True).stdout)
            require(runs.get('total_count')==0,'RELEASE_WORKFLOW_ACTIVE')
    with private.open('rb') as stream:
        gh(['secret','set','OTA_ED25519_PRIVATE_KEY','--env','ota-signing','--repo',REPO],stdin=stream,stdout=subprocess.DEVNULL)
    # Public registry first; inconsistent intermediate settings fail closed.
    for name,value in [('OTA_TRUST_REGISTRY',raw.decode()),('RELEASE_KEY_ID',NEW_ID),('RELEASE_PUBLIC_KEY_SHA256',r['active']['publicKeySha256']),('RELEASE_FEED_BASE_URL',FEED)]:
        gh(['variable','set',name,'--repo',REPO,'--body',value],stdout=subprocess.DEVNULL)
    print('Configured signing secret and public trust variables. Run ota-readiness.yml from main before changing production.')
def main():
    p=argparse.ArgumentParser();sub=p.add_subparsers(dest='op',required=True)
    a=sub.add_parser('prepare');a.add_argument('--old-public',type=Path,required=True);a.add_argument('--site',type=Path,required=True);a.add_argument('--out',type=Path,required=True);a.set_defaults(fn=prepare)
    a=sub.add_parser('configure');a.add_argument('--out',type=Path,required=True);a.add_argument('--confirm',required=True);a.set_defaults(fn=configure)
    args=p.parse_args();args.fn(args)
if __name__=='__main__':
    try:main()
    except Exception as e:
        print('Trust bootstrap blocked: '+(str(e) if isinstance(e,rt.Reject) else type(e).__name__),file=sys.stderr);sys.exit(1)
