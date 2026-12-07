#!/usr/bin/env python3
"""One-time operator-side configuration. No new key generation; no secret printing."""
import argparse, hashlib, json, os, re, subprocess, sys, tempfile
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'release-toolkit'))
import trust, release as rt
from agent import require, Reject
from export import export
SOURCE='xavier9802/ccvv-ailab'
CONTROL='xavier9802/ccvv-ailab-ota-control'
FEED='xavier9802/ccvv-ailab-releases'
KEY='ccvv-release-2'
FINGERPRINT='9db3f92007cc286bcf830d8fb6143b5efde8fc403661636e32e99bb8c5121b9e'
REGISTRY='c8354a17fd4521e5535c553bc18b9b4a6f5d863435fb432b84a64dcaeb56fb6a'

def gh(args,**kw):
    return subprocess.run(['gh',*args],check=True,timeout=60,**kw)
def api(path):
    return json.loads(gh(['api',path],capture_output=True,text=True).stdout)
def file_private(path):
    require(path.is_file() and not path.is_symlink() and not path.stat().st_mode&0o077,'LOCAL_SECRET_FILE_PERMISSIONS')
    return path.read_bytes()
def guard_protection(p):
    checks=p.get('required_status_checks') or {}
    contexts=set(checks.get('contexts',[]))|{v.get('context') for v in checks.get('checks',[])}
    require(checks.get('strict') is True and 'control-ci' in contexts,'CONTROL_CI_NOT_REQUIRED')
    require((p.get('enforce_admins') or {}).get('enabled') is True,'CONTROL_ADMINS_NOT_ENFORCED')
    require((p.get('allow_force_pushes') or {}).get('enabled') is False and (p.get('allow_deletions') or {}).get('enabled') is False,'CONTROL_FORCE_OR_DELETE_ALLOWED')
    require(isinstance(p.get('required_pull_request_reviews'),dict),'CONTROL_PR_REQUIRED')
def guard_environment(name):
    env=api('repos/'+CONTROL+'/environments/'+name)
    require((env.get('deployment_branch_policy') or {}).get('custom_branch_policies') is True,'CONTROL_EXACT_BRANCH_ENV_REQUIRED')
    p=api('repos/'+CONTROL+'/environments/'+name+'/deployment-branch-policies?per_page=100')
    require(p.get('total_count')==1 and len(p.get('branch_policies',[]))==1 and p['branch_policies'][0].get('name')=='main' and p['branch_policies'][0].get('type','branch')=='branch','CONTROL_EXACT_MAIN_REQUIRED')
def verify_tree():
    t=api('repos/'+CONTROL+'/git/trees/main?recursive=1')
    require(not t.get('truncated'),'CONTROL_TREE_TRUNCATED')
    actual={v['path']:v['sha'] for v in t['tree'] if v['type']=='blob'}
    require(all(v['type'] in ('tree','blob') and (v['type']!='blob' or v.get('mode')=='100644') for v in t['tree']),'CONTROL_TREE_TYPE')
    with tempfile.TemporaryDirectory(prefix='ota-control-export-') as tmp:
        out=Path(tmp)/'control';export(out)
        expected={}
        for path in out.rglob('*'):
            if path.is_file():
                raw=path.read_bytes();expected[str(path.relative_to(out))]=hashlib.sha1(b'blob '+str(len(raw)).encode()+b'\0'+raw).hexdigest()
    require(actual==expected,'CONTROL_TREE_NOT_EXACT_EXPORT')
def main():
    p=argparse.ArgumentParser();p.add_argument('--rotation-dir',type=Path,required=True);p.add_argument('--source-token-file',type=Path,required=True);p.add_argument('--feed-token-file',type=Path,required=True);p.add_argument('--confirm',required=True);a=p.parse_args()
    require(a.confirm=='CONFIGURE-FREE-OTA-CONTROL','EXPLICIT_CONFIRMATION_REQUIRED')
    os.umask(0o077);root=a.rotation_dir
    require(root.is_dir() and not root.is_symlink() and not root.stat().st_mode&0o077,'ROTATION_DIRECTORY_PERMISSIONS')
    private=root/'release-private.pem';file_private(private)
    public=root/'public-migration/release-public.pem';registry=root/'public-migration/trust.json'
    raw=registry.read_bytes();r=trust.validate(raw)
    require(trust.sha(raw)==REGISTRY and r['active']['keyId']==KEY and r['active']['publicKeySha256']==FINGERPRINT,'EXISTING_REGISTRY_MISMATCH')
    pub=subprocess.run(['openssl','pkey','-in',str(private),'-pubout'],check=True,capture_output=True,timeout=10).stdout
    require(trust.sha(pub)==FINGERPRINT and pub==public.read_bytes(),'EXISTING_KEY_MISMATCH')
    source_token=file_private(a.source_token_file).strip();feed_token=file_private(a.feed_token_file).strip()
    require(re.fullmatch(rb'github_pat_[A-Za-z0-9_]+',source_token) and re.fullmatch(rb'github_pat_[A-Za-z0-9_]+',feed_token) and source_token!=feed_token,'DISTINCT_FINE_GRAINED_TOKENS_REQUIRED')
    for name,private_repo in ((SOURCE,True),(CONTROL,False),(FEED,False)):
        repo=api('repos/'+name);require(repo.get('full_name')==name and repo.get('private') is private_repo and repo.get('default_branch')=='main' and (repo.get('permissions') or {}).get('admin') is True,'CONTROL_REPOSITORY_ADMIN_REQUIRED')
    require(api('repos/'+CONTROL+'/branches/main').get('protected') is True,'CONTROL_MAIN_NOT_PROTECTED')
    guard_protection(api('repos/'+CONTROL+'/branches/main/protection'))
    guard_environment('ota-signing');guard_environment('release-publishing');verify_tree()
    # The source repository must not already hold a replacement signing secret.
    source_secrets=api('repos/'+SOURCE+'/actions/secrets?per_page=100')
    require(source_secrets.get('total_count',101)<=100 and not any(x['name']=='OTA_ED25519_PRIVATE_KEY' for x in source_secrets.get('secrets',[])),'SOURCE_SIGNING_SECRET_PRESENT')
    # The old private environment never received a key per operator report.
    # If API access is supported, verify; GitHub Free may return 403 for it.
    # New workflows never read a source signing secret.
    for status in ('queued','in_progress','waiting','requested','pending'):
        runs=api('repos/'+CONTROL+'/actions/runs?status='+status+'&per_page=1')
        require(runs.get('total_count')==0,'CONTROL_WORKFLOW_ACTIVE')
    for name,environment,value in [('OTA_ED25519_PRIVATE_KEY','ota-signing',private.read_bytes()),('SOURCE_ACTIONS_READ_TOKEN','ota-signing',source_token),('OTA_FEED_TOKEN','release-publishing',feed_token)]:
        gh(['secret','set',name,'--env',environment,'--repo',CONTROL],input=value,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
    for name,value in [('OTA_TRUST_REGISTRY',raw.decode()),('RELEASE_KEY_ID',KEY),('RELEASE_PUBLIC_KEY_SHA256',FINGERPRINT)]:
        gh(['variable','set',name,'--repo',CONTROL,'--body',value],stdout=subprocess.DEVNULL)
    print('Configured isolated controller with existing key. Run control-readiness.yml before migrating production.')
if __name__=='__main__':
    try:main()
    except Exception as e:
        print('Free OTA control blocked: '+(str(e) if isinstance(e,Reject) else type(e).__name__),file=sys.stderr);sys.exit(1)
