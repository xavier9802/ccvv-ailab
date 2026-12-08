#!/usr/bin/env python3
"""One-time bootstrap of independent Deployment Center onto an existing AILAB.
Run from a root-owned, independently checksum-verified installation directory.
Does not deploy a new AILAB application or reset its current state.
"""
import argparse, base64, hashlib, http.client, json, os, pwd, grp, platform, re, secrets, shutil, socket, ssl, stat, subprocess, sys, tempfile, time
from pathlib import Path
from urllib.parse import urlsplit

BASE=Path(__file__).resolve().parent
UP=Path('/var/lib/ailab-updater')
AGENT=Path('/usr/local/lib/ailab-updater/agent.py')
BIN=Path('/usr/local/bin/ailab-deployment-center')
CONF=Path('/etc/ailab-deployment-center')
UNIT=Path('/etc/systemd/system/ailab-deployment-center.service')
TRUST=UP/'direct-trusted-root.jsonl'
BACKUP=UP/'deployment-center-install-backup'
SERVICE='ailab-deployment-center.service'
USER='ailab-deploy'
GH=Path('/usr/bin/gh')
REQUIRED={'ailab-deployment-center','agent.py','ailab-deployment-center.service','install.py','README.md','PROJECT-LICENSE.txt','GO-LICENSE.txt','GO-PATENTS.txt','enable-subdomain.py'}
def need(ok,code):
    if not ok:raise RuntimeError(code)
def run(*args,timeout=60,check=True):
    r=subprocess.run(args,capture_output=True,timeout=timeout,env={'PATH':'/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin','HOME':'/root','LANG':'C.UTF-8','GH_PROMPT_DISABLED':'1'})
    if check and r.returncode:raise RuntimeError('COMMAND_FAILED_'+Path(args[0]).name.upper())
    return r
def owned(p):
    s=p.lstat()
    return stat.S_ISREG(s.st_mode) and not p.is_symlink() and s.st_uid==0 and not s.st_mode&0o022
def read(p,limit):
    need(owned(p),'UNSAFE_FILE')
    with p.open('rb') as f:b=f.read(limit+1)
    need(0<len(b)<=limit,'FILE_LIMIT')
    return b
def atomic(p,b,mode):
    fd,tmp=tempfile.mkstemp(prefix='.deploy-',dir=p.parent)
    try:
        with os.fdopen(fd,'wb') as f:os.fchmod(f.fileno(),mode);f.write(b);f.flush();os.fsync(f.fileno())
        os.replace(tmp,p);d=os.open(p.parent,os.O_DIRECTORY);os.fsync(d);os.close(d)
    finally:
        if os.path.exists(tmp):os.unlink(tmp)
def state():
    s=json.loads(read(UP/'state.json',1024*1024))
    need((s.get('job') or {}).get('status') not in ('RUNNING','NEEDS_ATTENTION'),'UPDATER_NOT_IDLE')
    need(isinstance(s.get('version'),str) and type(s.get('sequence')) is int and type(s.get('highest')) is int,'UPDATER_STATE')
    return s
def health(origin,listen,token):
    u=urlsplit(origin);host,port=listen.rsplit(':',1)
    address='127.0.0.1' if host=='0.0.0.0' else host
    for _ in range(15):
        try:
            with socket.create_connection((address,int(port)),timeout=4) as conn:
                if u.scheme=='https':
                    conn=ssl.create_default_context().wrap_socket(conn,server_hostname=u.hostname)
                with conn:
                    auth=base64.b64encode(b'admin:'+token.encode()).decode()
                    conn.sendall(('GET /api/status HTTP/1.1\r\nHost: '+u.netloc+'\r\nAuthorization: Basic '+auth+'\r\nConnection: close\r\n\r\n').encode())
                    response=http.client.HTTPResponse(conn);response.begin();raw=response.read(1024*1024+1)
                    need(response.status==200 and len(raw)<=1024*1024,'STATUS_API')
                    need(json.loads(raw).get('version')==state()['version'],'STATUS_VERSION')
                    return
        except (OSError,ValueError,RuntimeError,http.client.HTTPException):time.sleep(1)
    raise RuntimeError('DEPLOYMENT_CENTER_HEALTH_FAILED')
def upgrade(args):
    # Only update the independent UI binary. The packaged agent must be
    # byte-identical to the installed agent; do not touch running updater,
    # trust roots, credentials, state, gateway or application containers.
    need(not any((args.repo_token_file,args.https_origin,args.listen,args.tls_cert,args.tls_key)),'UPGRADE_CONFIG_CHANGE_FORBIDDEN')
    need(CONF.is_dir() and not CONF.is_symlink() and CONF.stat().st_uid==0 and not CONF.stat().st_mode&0o077,'EXISTING_CONFIG_REQUIRED')
    for p in (BIN,UNIT,AGENT,TRUST,UP/'config.json',CONF/'service.env',CONF/'admin-token'):need(owned(p),'EXISTING_INSTALL_INVALID')
    need(read(AGENT,1024*1024)==read(BASE/'agent.py',1024*1024),'UPDATER_AGENT_MISMATCH')
    need(run('systemctl','is-active','--quiet','ailab-updater.service',check=False).returncode==0,'UPDATER_NOT_ACTIVE')
    need(run('systemctl','is-active','--quiet',SERVICE,check=False).returncode==0,'DEPLOYMENT_CENTER_NOT_ACTIVE')
    for prop,expected in [('User',USER),('FragmentPath',str(UNIT)),('DropInPaths','')]:
        need(run('systemctl','show',SERVICE,'--property='+prop,'--value').stdout.decode().strip()==expected,'EXISTING_UNIT_DRIFT')
    need('ExecStart='+str(BIN)+'\n' in read(UNIT,32768).decode(),'EXISTING_EXECSTART_INVALID')
    env=read(CONF/'service.env',32768).decode()
    need('AILAB_DEPLOY_ORIGIN=' not in env,'STANDALONE_TLS_UPGRADE_REQUIRES_REVIEW')
    old=state();admin=read(CONF/'admin-token',256).decode().strip()
    need(re.fullmatch(r'[a-f0-9]{64}',admin),'ADMIN_CREDENTIAL_INVALID')
    previous=read(BIN,64*1024*1024);target=read(BASE/'ailab-deployment-center',64*1024*1024)
    print(json.dumps({'status':'UPGRADE_PRECHECK_PASS','version':old['version'],'otaSequence':old['sequence'],'binaryChanged':previous!=target,'apply':args.install}))
    if not args.install:return
    def verify():
        health('http://127.0.0.1:8787','127.0.0.1:8787',admin)
        import urllib.request
        auth='Basic '+base64.b64encode(('admin:'+admin).encode()).decode()
        with urllib.request.urlopen(urllib.request.Request('http://127.0.0.1:8787/api/access',headers={'Authorization':auth}),timeout=5) as response:
            need(json.load(response).get('error')=='PASSWORD_SESSION_V1','UPGRADE_ACCESS_HEALTH_FAILED')
        need(state()==old,'UPDATER_STATE_CHANGED')
    if previous==target:verify();print(json.dumps({'status':'ALREADY_CURRENT'}));return
    backup=CONF/('binary-backup-'+hashlib.sha256(previous).hexdigest())
    if backup.exists() or backup.is_symlink():need(read(backup,64*1024*1024)==previous,'BINARY_BACKUP_CONFLICT')
    else:atomic(backup,previous,0o600)
    try:
        run('systemctl','stop',SERVICE)
        need(state()==old,'UPDATER_STATE_CHANGED')
        atomic(BIN,target,0o755);run('systemctl','start',SERVICE);verify()
        print(json.dumps({'status':'UPGRADED','credentialPreserved':True,'updaterStatePreserved':True,'binaryBackup':str(backup)}))
    except Exception:
        run('systemctl','stop',SERVICE,check=False);atomic(BIN,previous,0o755);run('systemctl','start',SERVICE)
        health('http://127.0.0.1:8787','127.0.0.1:8787',admin)
        raise
def main():
    p=argparse.ArgumentParser()
    p.add_argument('--install',action='store_true',help='otherwise read-only preflight')
    p.add_argument('--upgrade',action='store_true',help='upgrade an existing deployment center without resetting credentials or updater')
    p.add_argument('--repo-token-file',type=Path)
    p.add_argument('--https-origin');p.add_argument('--listen');p.add_argument('--tls-cert',type=Path);p.add_argument('--tls-key',type=Path)
    args=p.parse_args()
    need(os.geteuid()==0 and platform.system()=='Linux' and platform.machine() in ('x86_64','AMD64'),'LINUX_AMD64_ROOT_REQUIRED')
    need(BASE.stat().st_uid==0 and not BASE.stat().st_mode&0o022,'ROOT_OWNED_INSTALL_DIRECTORY_REQUIRED')
    manifest={}
    for line in read(BASE/'SHA256SUMS',32768).decode().splitlines():
        h,n=line.split('  ',1);need(n in REQUIRED and n not in manifest and re.fullmatch(r'[a-f0-9]{64}',h),'CHECKSUM_FILESET');manifest[n]=h
    need(set(manifest)==REQUIRED,'CHECKSUM_FILESET')
    for n,h in manifest.items():need(hashlib.sha256(read(BASE/n,64*1024*1024)).hexdigest()==h,'INSTALL_ARTIFACT_HASH')
    if args.upgrade:upgrade(args);return
    need(all(not x.exists() and not x.is_symlink() for x in [BIN,CONF,UNIT,BACKUP,TRUST]),'ALREADY_INSTALLED_OR_BACKUP_PRESENT')
    need(owned(AGENT) and owned(UP/'config.json') and owned(GH),'EXISTING_AGENT_AND_GH_REQUIRED')
    cfg=json.loads(read(UP/'config.json',32768));old=state()
    project=Path(cfg['project']).resolve();ipc=project/'runtime/updater-ipc';sock=ipc/'agent.sock';tok=ipc/'token'
    need(stat.S_ISSOCK(sock.lstat().st_mode) and not sock.is_symlink() and owned(tok) and len(read(tok,64))==32,'UPDATER_IPC_INVALID')
    gid=tok.stat().st_gid;need(gid>0 and sock.stat().st_gid==gid and ipc.stat().st_gid==gid,'IPC_GROUP_MISMATCH');grp.getgrgid(gid)
    need(not tok.stat().st_mode&0o007 and not sock.stat().st_mode&0o007,'IPC_PERMISSIONS')
    need(run('systemctl','is-active','--quiet','ailab-updater.service',check=False).returncode==0,'UPDATER_NOT_ACTIVE')
    helptext=run(str(GH),'attestation','verify','--help').stdout.decode()
    need(all(flag in helptext for flag in ('--source-digest','--source-ref','--signer-workflow','--custom-trusted-root','--cert-identity','--deny-self-hosted-runners')),'GH_ATTESTATION_VERSION_REQUIRED')
    token=''
    if args.repo_token_file:token=read(args.repo_token_file,512).decode().strip();need(bool(token) and not re.search(r'\s',token),'REPOSITORY_TOKEN_INVALID')
    origin='http://127.0.0.1:8787';listen='127.0.0.1:8787';cert=key=None
    if any((args.https_origin,args.listen,args.tls_cert,args.tls_key)):
        need(all((args.https_origin,args.listen,args.tls_cert,args.tls_key)),'HTTPS_CONFIG_INCOMPLETE')
        u=urlsplit(args.https_origin);need(u.scheme=='https' and u.hostname and not u.username and not u.password and not u.path and not u.query and not u.fragment and u.port and u.port>=1024,'HTTPS_ORIGIN_INVALID')
        h,port=args.listen.rsplit(':',1);socket.inet_aton(h);need(int(port)==u.port and 1024<=int(port)<=65535,'HTTPS_LISTEN_MISMATCH')
        cert=read(args.tls_cert,512*1024);key=read(args.tls_key,512*1024)
        need(not args.tls_key.stat().st_mode&0o077,'TLS_KEY_MODE')
        context=ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER);context.load_cert_chain(str(args.tls_cert),str(args.tls_key))
        origin=args.https_origin;listen=args.listen
    print(json.dumps({'status':'PRECHECK_PASS','currentVersion':old['version'],'otaSequence':old['sequence'],'access':origin,'repositoryCredentialConfigured':bool(token),'installRequested':args.install}))
    if not args.install:return
    roots=run(str(GH),'attestation','trusted-root',timeout=120).stdout
    need(0<len(roots)<=2*1024*1024,'TRUSTED_ROOT_SIZE')
    for line in roots.splitlines():need(isinstance(json.loads(line),dict),'TRUSTED_ROOT_FORMAT')
    try:
        user=pwd.getpwnam(USER);need(user.pw_uid!=0 and user.pw_shell in ('/usr/sbin/nologin','/sbin/nologin','/bin/false') and not any(USER in g.gr_mem for g in grp.getgrall()),'SERVICE_ACCOUNT_CONFLICT')
    except KeyError:
        run('useradd','--system','--no-create-home','--shell','/usr/sbin/nologin',USER)
    admin=secrets.token_hex(32);agent_before=read(AGENT,1024*1024)
    BACKUP.mkdir(mode=0o700);atomic(BACKUP/'agent.py',agent_before,0o600);atomic(BACKUP/'state.before.json',read(UP/'state.json',1024*1024),0o600)
    created=[];updater_stopped=False;agent_replaced=False;initial_state=None
    try:
        run('systemctl','stop','ailab-updater.service');updater_stopped=True
        initial_state=state();need(initial_state==old,'UPDATER_STATE_CHANGED')
        atomic(AGENT,read(BASE/'agent.py',1024*1024),0o644);agent_replaced=True
        atomic(TRUST,roots,0o600);created.append(TRUST)
        CONF.mkdir(mode=0o700);created.append(CONF)
        atomic(CONF/'admin-token',(admin+'\n').encode(),0o600)
        extra=''
        if token:atomic(CONF/'repo-token',(token+'\n').encode(),0o600);extra+='LoadCredential=repo-token:'+str(CONF/'repo-token')+'\n'
        env='AILAB_UPDATER_SOCKET='+str(sock)+'\n'
        if cert:
            atomic(CONF/'tls-cert',cert,0o600);atomic(CONF/'tls-key',key,0o600)
            extra+='LoadCredential=tls-cert:'+str(CONF/'tls-cert')+'\nLoadCredential=tls-key:'+str(CONF/'tls-key')+'\n'
            env+='AILAB_DEPLOY_ORIGIN='+origin+'\nAILAB_DEPLOY_LISTEN='+listen+'\n'
        atomic(CONF/'service.env',env.encode(),0o600)
        atomic(BIN,read(BASE/'ailab-deployment-center',64*1024*1024),0o755);created.append(BIN)
        unit=read(BASE/'ailab-deployment-center.service',32768).decode().replace('SupplementaryGroups=1000','SupplementaryGroups='+str(gid)).replace('ExecStart=',extra+'ExecStart=')
        atomic(UNIT,unit.encode(),0o644);created.append(UNIT)
        run('systemd-analyze','verify',str(UNIT),timeout=60)
        run('systemctl','daemon-reload')
        run('systemctl','start','ailab-updater.service');updater_stopped=False
        need(state()==initial_state,'UPDATER_STATE_CHANGED')
        run('systemctl','enable','--now',SERVICE)
        health(origin,listen,admin)
        print(json.dumps({'status':'INSTALLED','url':origin,'adminUser':'admin','credentialFile':str(CONF/'admin-token'),'backupPath':str(BACKUP),'productionServicesRecreated':False}))
    except Exception:
        if UNIT in created:run('systemctl','disable','--now',SERVICE,check=False)
        if agent_replaced:
            try:
                run('systemctl','stop','ailab-updater.service');updater_stopped=True
                need(state()==initial_state,'RECONCILE_AGENT_STATE_REQUIRED')
                atomic(AGENT,agent_before,0o644);agent_replaced=False
            except Exception:
                if updater_stopped:run('systemctl','start','ailab-updater.service',check=False)
                raise RuntimeError('INSTALL_RECONCILIATION_REQUIRED')
        if updater_stopped:run('systemctl','start','ailab-updater.service',check=False)
        for x in reversed(created):
            if x==CONF:shutil.rmtree(CONF)
            else:x.unlink(missing_ok=True)
        run('systemctl','daemon-reload',check=False)
        raise
if __name__=='__main__':
    try:main()
    except (RuntimeError,OSError,ValueError,KeyError,subprocess.SubprocessError) as e:
        print(json.dumps({'status':'BLOCKED','error':str(e) if isinstance(e,RuntimeError) and re.fullmatch(r'[A-Z0-9_]+',str(e)) else type(e).__name__}),file=sys.stderr);sys.exit(1)
