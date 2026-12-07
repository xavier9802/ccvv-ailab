#!/usr/bin/env python3
"""One-time root-local recovery of a lost signing key. No private key is accepted.
Operator must quiesce Core and the agent before apply/recover. Never changes state.json.
"""
import argparse, fcntl, hashlib, json, os, stat, subprocess, sys
from pathlib import Path
from contextlib import contextmanager
from agent import ACTIVE, Host, atomic, dump, fetch_json, parse, require, Reject, verify
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'release-toolkit'))
import trust

HOME=Path('/var/lib/ailab-updater')
ROOT=Path('/opt/next-platform')
UNIT='ailab-updater.service'
DROPIN=Path('/etc/systemd/system/ailab-updater.service.d/50-trust-migration.conf')
MARKER=HOME/'trust-migration-in-progress'
OLD_ID='ccvv-release-1'
OLD_SHA='45eed1825014038afc73a7609b3c031876cd04c3902cb8a7dda138d6d64c72f8'
NEW_ID='ccvv-release-2'
FEED='https://xavier9802.github.io/ccvv-ailab-releases/stable.json'

def command(*args):
    return subprocess.run(args,check=True,capture_output=True,text=True,timeout=90).stdout.strip()
def regular(p):
    require(p.is_file() and not p.is_symlink(),'MIGRATION_FILE_MISSING_OR_SYMLINK')
    return p.read_bytes()
def owned_dir(p):
    st=p.lstat();require(stat.S_ISDIR(st.st_mode) and st.st_uid==0 and not st.st_mode&0o022,'MIGRATION_UNSAFE_DIRECTORY')
def load_bundle(path,expected):
    raw=regular(path/'trust.json');require(trust.sha(raw)==expected,'MIGRATION_REGISTRY_FINGERPRINT_MISMATCH')
    r=trust.validate(raw)
    require(r['retired']['keyId']==OLD_ID and r['retired']['publicKeySha256']==OLD_SHA and r['active']['keyId']==NEW_ID and r['baseline']['sequence']==4 and r['baseline']['version']=='0.4.0-alpha.3','MIGRATION_BASELINE_MISMATCH')
    new=trust.pem_valid(regular(path/'release-public.pem'))
    require(trust.sha(new)==r['active']['publicKeySha256'],'MIGRATION_NEW_KEY_FINGERPRINT_MISMATCH')
    return r,raw,new
def baseline(cfg,state,r):
    b=r['baseline']
    require(cfg['project']==str(ROOT) and cfg['channel']=='stable' and cfg['feed']==FEED and cfg.get('feedMode')=='by-source','MIGRATION_WRONG_INSTALLATION')
    require(state.get('version')==b['version'] and state.get('sequence')==b['sequence'] and state.get('highest')==b['sequence'] and state.get('coreImage')==b['coreImage'],'MIGRATION_STATE_CHANGED')
    require((state.get('job') or {}).get('status') not in ACTIVE,'MIGRATION_UPDATE_IN_PROGRESS')
def check_old_feed(cfg,r):
    # Read exact bytes, not reserialized JSON: historical snapshots are byte-pinned.
    import urllib.request
    from agent import NoRedirect, MAX
    opener=urllib.request.build_opener(urllib.request.ProxyHandler({}),NoRedirect())
    with opener.open(urllib.request.Request(FEED,headers={'Accept-Encoding':'identity','Cache-Control':'no-cache'}),timeout=15) as response:
        raw=response.read(MAX+1)
    require(len(raw)<=MAX and trust.sha(raw)==r['baseline']['envelopeSha256'],'MIGRATION_LIVE_FEED_CHANGED')
    import tempfile
    with tempfile.TemporaryDirectory() as d:
        p=Path(d)/'old.pem';p.write_bytes(r['retired']['publicKeyPem'].encode('ascii'))
        envelope=parse(raw)
        import base64
        m=parse(base64.b64decode(envelope['payload'],validate=True))
        m,_=verify(envelope,p,dict(cfg,keyId=OLD_ID),{'sequence':m['fromSequence'],'highest':m['fromSequence']},now=m['issuedAt'])
        require(m['sequence']==r['baseline']['sequence'] and m['version']==r['baseline']['version'] and m['components']['core']==r['baseline']['coreImage'],'MIGRATION_FEED_BASELINE_MISMATCH')
def env_changed(raw):
    text=raw.decode('utf-8')
    lines=text.splitlines()
    matches=[i for i,line in enumerate(lines) if line.startswith('NP_RELEASE_KEY_ID=')]
    require(len(matches)==1 and lines[matches[0]]=='NP_RELEASE_KEY_ID='+OLD_ID,'MIGRATION_CORE_KEY_ID_MISMATCH')
    require(lines.count('NP_RELEASE_PUBLIC_KEY_FILE=/run/release-app/release-public.pem')==1,'MIGRATION_CORE_PUBLIC_PATH_MISMATCH')
    lines[matches[0]]='NP_RELEASE_KEY_ID='+NEW_ID
    return ('\n'.join(lines)+'\n').encode()
def files():
    return {'config.json':HOME/'config.json','agent-public.pem':HOME/'release-public.pem','core-public.pem':ROOT/'runtime/release-app/release-public.pem','project.env':ROOT/'.env','state.json':HOME/'state.json'}
def assert_stopped(cfg):
    result=subprocess.run(['systemctl','show',UNIT,'-p','ActiveState','--value'],check=True,capture_output=True,text=True,timeout=10).stdout.strip()
    require(result in ('inactive','failed'),'MIGRATION_AGENT_MUST_BE_STOPPED')
    host=Host(cfg)
    require(not host.running('core') and host.running('db'),'MIGRATION_STOP_CORE_KEEP_DB')
    host.idle()
@contextmanager
def lock():
    require(os.geteuid()==0,'ROOT_REQUIRED')
    owned_dir(HOME);owned_dir(ROOT)
    fd=os.open(HOME/'agent.lock',os.O_CREAT|os.O_RDWR|os.O_NOFOLLOW,0o600)
    try:
        fcntl.flock(fd,fcntl.LOCK_EX|fcntl.LOCK_NB)
        yield
    finally:os.close(fd)
def assert_config_files():
    for p in files().values():
        require(not p.is_symlink() and p.is_file(),'MIGRATION_UNSAFE_FILE')
        if p==ROOT/'runtime/release-app/release-public.pem':
            # V2 installer intentionally created release-app as uid 1000, gid 1000.
            # Core is stopped; constrain this expected legacy directory during migration.
            owned_dir(p.parent.parent)
            st=p.parent.lstat()
            require(stat.S_ISDIR(st.st_mode) and st.st_uid in (0,1000) and st.st_gid==1000 and not st.st_mode&0o022,'MIGRATION_UNSAFE_CORE_KEY_DIRECTORY')
        else:owned_dir(p.parent)
        require(not p.stat().st_mode&0o022,'MIGRATION_WRITABLE_CONFIG')
def guard():
    DROPIN.parent.mkdir(mode=0o755,exist_ok=True)
    owned_dir(DROPIN.parent)
    require(not DROPIN.exists() and not MARKER.exists(),'MIGRATION_GUARD_ALREADY_EXISTS')
    atomic(MARKER,b'trust migration in progress; do not start updater or Core\n')
    atomic(DROPIN,b'[Unit]\nConditionPathExists=!/var/lib/ailab-updater/trust-migration-in-progress\n',0o644)
    command('systemctl','daemon-reload')
def unlock_guard():
    MARKER.unlink(missing_ok=True)
    # Retain the harmless conditional guard for audit and future recovery.
    command('systemctl','daemon-reload')
def write_public_core(path,data):
    atomic(path,data,0o440);os.chown(path,0,1000)
def restore(backup):
    snapshots={name:regular(backup/name) for name in files()}
    hashes=parse(regular(backup/'checksums.json'))
    require(all(trust.sha(data)==hashes[name] for name,data in snapshots.items()),'MIGRATION_BACKUP_CHECKSUM')
    require(regular(HOME/'state.json')==snapshots['state.json'],'MIGRATION_STATE_CHANGED_NO_RESTORE')
    for name,p in files().items():
        if name=='state.json':continue
        if name=='core-public.pem':
            os.chown(p.parent,0,1000);os.chmod(p.parent,0o750);write_public_core(p,snapshots[name])
        else:atomic(p,snapshots[name])
def apply(a,r,raw,new):
    require(a.confirm=='ROTATE-CCVV-RELEASE-KEY-2','EXPLICIT_CONFIRMATION_REQUIRED')
    with lock():
        assert_config_files()
        paths=files();snapshots={name:regular(path) for name,path in paths.items()}
        cfg=parse(snapshots['config.json']);state=parse(snapshots['state.json'])
        baseline(cfg,state,r);assert_stopped(cfg)
        require(cfg['keyId']==OLD_ID and trust.sha(snapshots['agent-public.pem'])==OLD_SHA and trust.sha(snapshots['core-public.pem'])==OLD_SHA,'MIGRATION_OLD_KEY_MISMATCH')
        check_old_feed(cfg,r)
        _,values=Host(cfg).envdata();require(values.get('NP_CORE_IMAGE')==state['coreImage'],'MIGRATION_CORE_IMAGE_MISMATCH')
        updated_env=env_changed(snapshots['project.env'])
        require(not MARKER.exists() and not DROPIN.exists(),'MIGRATION_ALREADY_ATTEMPTED')
        base=HOME/'trust-migrations';base.mkdir(mode=0o700,exist_ok=True);owned_dir(base)
        backup=base/NEW_ID;require(not backup.exists(),'MIGRATION_BACKUP_ALREADY_EXISTS')
        backup.mkdir(mode=0o700)
        for name,data in snapshots.items():atomic(backup/name,data)
        dump(backup/'checksums.json',{name:trust.sha(data) for name,data in snapshots.items()})
        atomic(backup/'trust.json',raw);atomic(backup/'new-public.pem',new)
        guard()
        try:
            # Make the mounted public-key directory root-controlled while preserving Core group access.
            os.chown(paths['core-public.pem'].parent,0,1000);os.chmod(paths['core-public.pem'].parent,0o750)
            atomic(paths['agent-public.pem'],new)
            write_public_core(paths['core-public.pem'],new)
            atomic(paths['project.env'],updated_env)
            dump(paths['config.json'],dict(cfg,keyId=NEW_ID))
            require(regular(paths['state.json'])==snapshots['state.json'],'MIGRATION_STATE_CHANGED')
            Host(cfg).compose('config','--quiet')
            require(trust.sha(regular(paths['agent-public.pem']))==r['active']['publicKeySha256'] and regular(paths['agent-public.pem'])==regular(paths['core-public.pem']),'MIGRATION_NEW_KEY_WRITE_FAILED')
            dump(backup/'receipt.json',{'oldKeyId':OLD_ID,'newKeyId':NEW_ID,'registrySha256':trust.sha(raw),'publicKeySha256':trust.sha(new),'stateSha256':trust.sha(snapshots['state.json']),'sequence':state['sequence'],'highest':state['highest'],'version':state['version'],'status':'CONFIGURED_NOT_STARTED'})
            unlock_guard()
        except Exception:
            # Only before first new publication and with an unchanged state.
            check_old_feed(cfg,r);restore(backup);unlock_guard()
            raise
        print('Trust files migrated; state.json unchanged. Backup:',backup)
        print('Start agent and recreate only Core from its existing digest; verify readiness before publishing.')
def recover(a,r,raw,new):
    require(a.confirm=='RESTORE-CCVV-PRE-ROTATION-TRUST','EXPLICIT_CONFIRMATION_REQUIRED')
    with lock():
        backup=HOME/'trust-migrations'/NEW_ID;owned_dir(backup)
        require(regular(backup/'trust.json')==raw,'MIGRATION_BACKUP_REGISTRY_MISMATCH')
        oldcfg=parse(regular(backup/'config.json'));state=parse(regular(HOME/'state.json'))
        baseline(oldcfg,state,r);assert_stopped(oldcfg);check_old_feed(oldcfg,r)
        if not MARKER.exists():
            require(DROPIN.exists(),'MIGRATION_GUARD_MISSING')
            atomic(MARKER,b'explicit pre-publication recovery\n')
            command('systemctl','daemon-reload')
        restore(backup);unlock_guard()
        print('Restored previous public trust only; state.json unchanged. Restart existing agent and Core.')
def status(a,r,raw,new):
    cfg=parse(regular(HOME/'config.json'));state=parse(regular(HOME/'state.json'))
    _,v=Host(cfg).envdata()
    require(cfg['keyId']==NEW_ID and v.get('NP_RELEASE_KEY_ID')==NEW_ID and regular(HOME/'release-public.pem')==new and regular(ROOT/'runtime/release-app/release-public.pem')==new,'MIGRATION_NOT_CONFIGURED')
    require(state['sequence']>=r['baseline']['sequence'] and state['highest']>=r['baseline']['sequence'] and not MARKER.exists(),'MIGRATION_STATE_OR_GUARD')
    print(json.dumps({'keyId':NEW_ID,'publicKeySha256':trust.sha(new),'version':state['version'],'sequence':state['sequence'],'highest':state['highest'],'status':'TRUST_FILES_CONSISTENT'}))
def main():
    p=argparse.ArgumentParser();p.add_argument('op',choices=['apply','recover','status']);p.add_argument('--bundle',type=Path,required=True);p.add_argument('--registry-sha256',required=True);p.add_argument('--confirm',default='');a=p.parse_args()
    require(os.geteuid()==0,'ROOT_REQUIRED');os.umask(0o077)
    r,raw,new=load_bundle(a.bundle,a.registry_sha256)
    {'apply':apply,'recover':recover,'status':status}[a.op](a,r,raw,new)
if __name__=='__main__':
    try:main()
    except Exception as e:
        print('Trust migration blocked: '+(str(e) if isinstance(e,Reject) else type(e).__name__),file=sys.stderr);sys.exit(1)
