#!/usr/bin/env python3
"""First-party privileged updater. No shell, no user-supplied commands/paths."""
import base64, contextlib, hashlib, hmac, http.server, json, os, re, shutil, socketserver, subprocess, tarfile, tempfile, threading, time, urllib.request, uuid
from pathlib import Path
try:  # POSIX-only: the privileged agent refuses to start without it, but the
    import fcntl  # offline signing/verification toolkit must stay importable on
except ImportError:  # a non-POSIX signing workstation (e.g. Windows offline box).
    fcntl = None

MAX=256*1024
IMAGE=re.compile(r'[a-z0-9][a-z0-9.:-]*/[a-z0-9][a-z0-9._/-]*@sha256:[a-f0-9]{64}\Z')
VERSION=re.compile(r'\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?\Z')
IDENT=re.compile(r'[a-z][a-z0-9_]{0,39}\Z')
ACTIVE={'UPLOADING','AWAITING_CONFIG','QUEUED','RUNNING','NEEDS_ATTENTION'}
class Reject(Exception): pass

def require(condition, code):
    if not condition: raise Reject(code)

def guard_legacy_rollback(catalog, target):
    # V5 package/state contracts are not writable by older installers. Fail closed
    # rather than silently downgrading a live application catalog.
    require(isinstance(target,str) and VERSION.fullmatch(target),'ROLLBACK_TARGET_INVALID')
    if tuple(map(int,target.split('-')[0].split('.')))>=(0,5,0): return
    for app in catalog.get('apps',[]):
        for spec in [app.get('installer') or {},(app.get('previousRelease') or {}).get('spec') or {}]:
            require(not (spec.get('packageFormat')==3 or spec.get('pwa') or spec.get('configuration') or spec.get('storage') or spec.get('dbSchema') or spec.get('entrypoint','server.js')!='server.js'),'NATIVE_V5_ROLLBACK_REQUIRES_OPERATOR')

def atomic(path, data, mode=0o600):
    path=Path(path)
    fd,tmp=tempfile.mkstemp(dir=path.parent,prefix='.update-')
    try:
        if hasattr(os,'fchmod'): os.fchmod(fd,mode)  # not available on Windows workstations
        with os.fdopen(fd,'wb') as f: f.write(data); f.flush(); os.fsync(f.fileno())
        os.replace(tmp,path)
        if hasattr(os,'O_DIRECTORY'):  # directory fsync is POSIX-only durability
            d=os.open(path.parent,os.O_DIRECTORY); os.fsync(d); os.close(d)
    finally:
        if os.path.exists(tmp): os.unlink(tmp)

def dump(path,obj): atomic(path,json.dumps(obj,ensure_ascii=False,indent=2).encode())
def parse(raw):
    def pairs(items):
        d={}
        for k,v in items:
            require(k not in d,'DUPLICATE_JSON_KEY'); d[k]=v
        return d
    return json.loads(raw,object_pairs_hook=pairs,parse_constant=lambda _: (_ for _ in ()).throw(Reject('INVALID_JSON')))

def digest(path):
    with open(path,'rb') as f: return hashlib.file_digest(f,'sha256').hexdigest()

def verify(envelope, key, cfg, state, now=None):
    now=int(time.time()) if now is None else now
    require(isinstance(envelope,dict) and set(envelope)=={'keyId','payload','signature'},'ENVELOPE_INVALID')
    require(envelope['keyId']==cfg['keyId'],'UNTRUSTED_KEY')
    try: raw=base64.b64decode(envelope['payload'],validate=True); sig=base64.b64decode(envelope['signature'],validate=True)
    except Exception: raise Reject('ENCODING_INVALID')
    require(len(raw)<=MAX and len(sig)==64,'ENVELOPE_SIZE')
    with tempfile.TemporaryDirectory() as d:
        p=Path(d); (p/'msg').write_bytes(raw); (p/'sig').write_bytes(sig)
        r=subprocess.run(['openssl','pkeyutl','-verify','-pubin','-inkey',str(key),'-rawin','-in',str(p/'msg'),'-sigfile',str(p/'sig')],capture_output=True,timeout=10)
        require(r.returncode==0,'SIGNATURE_INVALID')
    m=parse(raw)
    require(isinstance(m,dict) and set(m)=={'format','product','version','sequence','fromSequence','channel','issuedAt','expiresAt','components','migrations','notes','rollbackCompatible'},'MANIFEST_FIELDS')
    require(m['rollbackCompatible'] is True,'ROLLBACK_COMPATIBILITY_REQUIRED')
    require(m['format']==1 and m['product']=='ccvv-ailab' and m['channel']==cfg['channel'],'RELEASE_INCOMPATIBLE')
    require(isinstance(m['version'],str) and len(m['version'])<=64 and VERSION.fullmatch(m['version']),'VERSION_INVALID')
    require(type(m['sequence']) is int and type(m['fromSequence']) is int and 0<m['sequence']<=2**31-1 and m['sequence']>state['highest'] and m['fromSequence']==state['sequence'],'RELEASE_SEQUENCE')
    require(type(m['issuedAt']) is int and type(m['expiresAt']) is int and m['issuedAt']<=now+60 and now<m['expiresAt']<=m['issuedAt']+30*86400,'RELEASE_EXPIRED')
    c=m['components']; require(isinstance(c,dict) and 'core' in c and set(c)<= {'core','worker','runtime'},'COMPONENTS_INVALID')
    for k,v in c.items():
        require(isinstance(v,str) and IMAGE.fullmatch(v) and not v.endswith('0'*64) and v.split('@')[0] in cfg['repositories'].get(k,[]),'IMAGE_NOT_APPROVED')
    require('runtime' not in c or 'worker' in c,'RUNTIME_REQUIRES_COMPATIBLE_WORKER')
    require(isinstance(m['notes'],str) and len(m['notes'])<=8000,'NOTES_INVALID')
    require(isinstance(m['migrations'],list) and len(m['migrations'])<=20,'MIGRATIONS_INVALID')
    ids=set()
    for op in m['migrations']:
        require(isinstance(op,dict) and set(op)=={'id','table','column','type'} and all(isinstance(v,str) for v in op.values()),'MIGRATION_INVALID')
        require(IDENT.fullmatch(op['id']) and op['id'] not in ids and op['table'] in ['np_catalog','np_catalog_audit'] and IDENT.fullmatch(op['column']) and op['type'] in ['text','bigint','boolean','jsonb','timestamptz'],'MIGRATION_UNSAFE'); ids.add(op['id'])
    return m,hashlib.sha256(raw).hexdigest()

class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self,*a,**kw): raise Reject('REDIRECT_REJECTED')

def fetch_json(url, limit=MAX):
    require(isinstance(url,str) and url.startswith('https://'),'HTTPS_REQUIRED')
    from urllib.parse import urlsplit
    u=urlsplit(url); require(u.hostname and not u.username and not u.password and not u.fragment,'URL_INVALID')
    opener=urllib.request.build_opener(urllib.request.ProxyHandler({}),NoRedirect())
    with opener.open(urllib.request.Request(url,headers={'Accept':'application/json','Accept-Encoding':'identity'}),timeout=15) as r:
        raw=r.read(limit+1); require(len(raw)<=limit,'RESPONSE_TOO_LARGE'); return parse(raw)

def release_feed(cfg, state):
    mode=cfg.get('feedMode','legacy')
    require(mode in ['legacy','by-source','github-release'],'FEED_MODE_INVALID')
    if mode=='github-release':
        repo=cfg.get('githubRepo','')
        require(isinstance(repo,str) and GITHUB_REPO.fullmatch(repo),'GITHUB_REPO_INVALID')
        return f'https://api.github.com/repos/{repo}/releases/latest'
    if mode=='legacy': return cfg['feed']
    from urllib.parse import urlsplit, urlunsplit
    u=urlsplit(cfg['feed']); channel=cfg['channel']; sequence=state['sequence']
    require(channel in ['stable','beta','nightly'] and type(sequence) is int and 0<=sequence<=2**31-1,'FEED_SOURCE_INVALID')
    require(u.scheme=='https' and u.hostname and not u.username and not u.password and not u.query and not u.fragment and u.path.endswith('/'+channel+'.json'),'FEED_PATH_INVALID')
    return urlunsplit((u.scheme,u.netloc,u.path[:-5]+'/from-'+str(sequence)+'.json','',''))

GITHUB_REPO=re.compile(r'[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+\Z')
GITHUB_TAG=re.compile(r'v\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?\Z')
GITHUB_REPO_ID_RE=re.compile(r'[1-9]\d{0,19}\Z')
GITHUB_RELEASE_WORKFLOW_PATH='.github/workflows/release-images.yml'
GITHUB_ASSET_HOSTS={'github.com','api.github.com','objects.githubusercontent.com','release-assets.githubusercontent.com','github-releases.githubusercontent.com'}

def semver_key(v):
    require(isinstance(v,str) and VERSION.fullmatch(v),'VERSION_INVALID')
    base,_,pre=v.partition('-')
    major,minor,patch=map(int,base.split('.'))
    if not pre: return (major,minor,patch,1,())
    parts=tuple((0,int(p)) if p.isdigit() else (1,p) for p in pre.split('.'))
    return (major,minor,patch,0,parts)

def require_github_release_trust(home):
    cli=Path('/usr/bin/gh');root=Path(home)/'direct-trusted-root.jsonl'
    require(cli.is_file() and root.is_file() and root_file(cli) and root_file(root),'GITHUB_RELEASE_TRUST_NOT_CONFIGURED')
    return cli,root

def verify_github_release_attestation(raw, bundle, m, cfg, home):
    cli,root=require_github_release_trust(home)
    require(isinstance(raw,(bytes,bytearray)) and 0<len(raw)<=32*1024,'GITHUB_RELEASE_SIZE')
    require(isinstance(bundle,(bytes,bytearray)) and 0<len(bundle)<=128*1024,'GITHUB_RELEASE_BUNDLE_SIZE')
    repo=cfg['githubRepo']
    expected_repo_id=cfg.get('githubRepoId') or (DIRECT_REPO_ID if repo==DIRECT_REPO else None)
    require(isinstance(expected_repo_id,str) and GITHUB_REPO_ID_RE.fullmatch(expected_repo_id),'GITHUB_REPO_ID_REQUIRED')
    cert_identity=f'https://github.com/{repo}/{GITHUB_RELEASE_WORKFLOW_PATH}@{m["sourceRef"]}'
    with tempfile.TemporaryDirectory(prefix='ailab-ghrel-') as temp:
        p=Path(temp);artifact=p/'ailab-release.json';proof=p/'ailab-release.attestation.jsonl'
        artifact.write_bytes(raw);proof.write_bytes(bundle)
        r=subprocess.run([str(cli),'attestation','verify',str(artifact),'--repo',repo,
            '--bundle',str(proof),'--custom-trusted-root',str(root),'--source-digest',m['sourceCommit'],
            '--source-ref',m['sourceRef'],'--cert-identity',cert_identity,
            '--deny-self-hosted-runners','--predicate-type','https://slsa.dev/provenance/v1',
            '--format','json','--jq','.[].verificationResult.signature.certificate.sourceRepositoryIdentifier'],
            env={'PATH':'/usr/bin:/bin','HOME':str(p),'GH_PROMPT_DISABLED':'1','GH_NO_UPDATE_NOTIFIER':'1','GH_NO_EXTENSION_UPDATE_NOTIFIER':'1','LANG':'C.UTF-8'},
            stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,timeout=25)
        require(r.returncode==0,'GITHUB_RELEASE_ATTESTATION_INVALID')
        ids=r.stdout.decode().splitlines()
        require(bool(ids) and all(x.strip()==expected_repo_id for x in ids),'GITHUB_RELEASE_REPOSITORY_IDENTITY')

def unpack_github_release_package(package):
    require(isinstance(package,dict) and set(package)=={'manifest','attestation'},'GITHUB_RELEASE_PACKAGE_FIELDS')
    try:
        raw=base64.b64decode(package['manifest'],validate=True)
        bundle=base64.b64decode(package['attestation'],validate=True)
    except Exception:
        raise Reject('GITHUB_RELEASE_PACKAGE_ENCODING')
    require(0<len(raw)<=32*1024 and 0<len(bundle)<=128*1024,'GITHUB_RELEASE_PACKAGE_SIZE')
    return raw,bundle

def verify_github_release(raw, bundle, cfg, state, home, *, allow_same_or_older=False):
    require(isinstance(raw,(bytes,bytearray)) and 0<len(raw)<=32*1024,'GITHUB_RELEASE_SIZE')
    m=parse(raw)
    fields={'format','product','version','tag','repository','sourceCommit','sourceRef','publishedAt','components','migrations','notes','rollbackCompatible'}
    require(isinstance(m,dict) and set(m)==fields,'MANIFEST_FIELDS')
    require(m['format']==2 and m['product']=='ccvv-ailab','RELEASE_INCOMPATIBLE')
    require(m['rollbackCompatible'] is True,'ROLLBACK_COMPATIBILITY_REQUIRED')
    repo=cfg.get('githubRepo','')
    require(isinstance(repo,str) and GITHUB_REPO.fullmatch(repo) and m['repository']==repo,'GITHUB_REPO_MISMATCH')
    require(isinstance(m['version'],str) and len(m['version'])<=64 and VERSION.fullmatch(m['version']),'VERSION_INVALID')
    require(m['tag']=='v'+m['version'],'RELEASE_TAG_MISMATCH')
    require(isinstance(m['sourceCommit'],str) and COMMIT.fullmatch(m['sourceCommit']),'SOURCE_COMMIT_INVALID')
    require(m['sourceRef'] in ('refs/heads/main','refs/tags/'+m['tag']),'SOURCE_REF_INVALID')
    require(type(m['publishedAt']) is int and m['publishedAt']>0,'PUBLISHED_AT_INVALID')
    if not allow_same_or_older and semver_key(m['version'])<=semver_key(state['version']):
        raise Reject('NO_RELEASE_FOR_SOURCE')
    c=m['components']; require(isinstance(c,dict) and 'core' in c and set(c)<={'core','worker','runtime'},'COMPONENTS_INVALID')
    for k,v in c.items():
        require(isinstance(v,str) and IMAGE.fullmatch(v) and not v.endswith('0'*64) and v.split('@')[0] in cfg['repositories'].get(k,[]),'IMAGE_NOT_APPROVED')
    require('runtime' not in c or 'worker' in c,'RUNTIME_REQUIRES_COMPATIBLE_WORKER')
    require(isinstance(m['notes'],str) and len(m['notes'])<=8000,'NOTES_INVALID')
    require(isinstance(m['migrations'],list) and len(m['migrations'])<=20,'MIGRATIONS_INVALID')
    ids=set()
    for op in m['migrations']:
        require(isinstance(op,dict) and set(op)=={'id','table','column','type'} and all(isinstance(v,str) for v in op.values()),'MIGRATION_INVALID')
        require(IDENT.fullmatch(op['id']) and op['id'] not in ids and op['table'] in ['np_catalog','np_catalog_audit'] and IDENT.fullmatch(op['column']) and op['type'] in ['text','bigint','boolean','jsonb','timestamptz'],'MIGRATION_UNSAFE'); ids.add(op['id'])
    verify_github_release_attestation(raw,bundle,m,cfg,home)
    return m,hashlib.sha256(raw).hexdigest()

class GitHubAllowRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self,req,fp,code,msg,headers,newurl):
        from urllib.parse import urlsplit
        u=urlsplit(newurl)
        require(u.scheme=='https' and u.hostname in GITHUB_ASSET_HOSTS and not u.username and not u.password,'REDIRECT_REJECTED')
        # Drop Authorization and Host headers when redirected to GitHub asset CDN
        next_headers={k:v for k,v in req.header_items() if k.lower() not in ('authorization','host')}
        return urllib.request.Request(newurl,headers=next_headers)

def fetch_github_bytes(url, *, token=None, allow_asset_redirect=False, limit=MAX, accept='application/octet-stream'):
    import urllib.error
    from urllib.parse import urlsplit
    require(isinstance(url,str) and url.startswith('https://'),'HTTPS_REQUIRED')
    u=urlsplit(url); require(u.hostname in GITHUB_ASSET_HOSTS and not u.username and not u.password and not u.fragment,'URL_INVALID')
    headers={'Accept':accept,'User-Agent':'ccvv-ailab-updater','Accept-Encoding':'identity'}
    if token: headers['Authorization']='Bearer '+token
    opener=urllib.request.build_opener(urllib.request.ProxyHandler({}),GitHubAllowRedirect() if allow_asset_redirect else NoRedirect())
    try:
        with opener.open(urllib.request.Request(url,headers=headers),timeout=15) as r:
            raw=r.read(limit+1); require(len(raw)<=limit,'RESPONSE_TOO_LARGE'); return raw
    except urllib.error.HTTPError as e:
        if e.code==404: raise Reject('NO_RELEASE_FOR_SOURCE') from e
        raise

def fetch_github_json(url, *, token=None, allow_asset_redirect=False, limit=MAX):
    return parse(fetch_github_bytes(url,token=token,allow_asset_redirect=allow_asset_redirect,limit=limit,accept='application/vnd.github+json'))

def fetch_github_release(cfg, tag=None):
    repo=cfg.get('githubRepo','')
    require(isinstance(repo,str) and GITHUB_REPO.fullmatch(repo),'GITHUB_REPO_INVALID')
    token=None
    token_file=cfg.get('githubTokenFile')
    if token_file:
        p=Path(token_file); require(p.is_file() and root_file(p),'GITHUB_TOKEN_UNSAFE')
        token=p.read_text('utf-8').strip()
    if tag is not None:
        require(isinstance(tag,str) and GITHUB_TAG.fullmatch(tag),'RELEASE_TAG_INVALID')
        api_url=f'https://api.github.com/repos/{repo}/releases/tags/{tag}'
    else:
        api_url=f'https://api.github.com/repos/{repo}/releases/latest'
    rel=fetch_github_json(api_url,token=token)
    assets=rel.get('assets') or []
    asset=next((a for a in assets if isinstance(a,dict) and a.get('name')=='ailab-release.json'),None)
    require(asset is not None and isinstance(asset.get('browser_download_url'),str),'GITHUB_ASSET_MISSING')
    attest=next((a for a in assets if isinstance(a,dict) and a.get('name')=='ailab-release.attestation.jsonl'),None)
    require(attest is not None and isinstance(attest.get('browser_download_url'),str),'GITHUB_ATTESTATION_MISSING')
    raw_manifest=fetch_github_bytes(asset['browser_download_url'],token=token,allow_asset_redirect=True,limit=32*1024)
    raw_bundle=fetch_github_bytes(attest['browser_download_url'],token=token,allow_asset_redirect=True,limit=128*1024)
    return raw_manifest,raw_bundle

def fetch_release(cfg,state):
    import urllib.error
    try: return fetch_json(release_feed(cfg,state))
    except urllib.error.HTTPError as e:
        if e.code==404 and cfg.get('feedMode')=='by-source': raise Reject('NO_RELEASE_FOR_SOURCE') from e
        raise

class Host:
    def __init__(self,cfg):
        self.root=Path(cfg['project']).resolve(); self.cfg=cfg
        self.env=self.root/'.env'; self.policy=self.root/'runtime/policy/installer-trust.json'
        self.files=[self.root/'compose.yaml']
        if cfg.get('databaseOverlay'): self.files.append(self.root/'compose.database.yaml')
        self.docker=['docker']; self.base=['docker','compose','--project-directory',str(self.root),'--env-file',str(self.env)]
        for f in self.files: self.base+=['-f',str(f)]
        self.base+=['--profile','*']
    def run(self,args,timeout=120,output=None,stdin=None):
        # Local, operator-owned Docker context only; ignore inherited overrides.
        env={'PATH':'/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin','HOME':'/root','DOCKER_HOST':'unix:///var/run/docker.sock','LANG':'C.UTF-8'}
        p=subprocess.run(args,cwd=self.root,env=env,input=stdin,stdout=output if output is not None else subprocess.PIPE,stderr=subprocess.DEVNULL,timeout=timeout)
        require(p.returncode==0,'COMMAND_FAILED'); return p.stdout or b''
    def compose(self,*args,**kw): return self.run(self.base+list(args),**kw)
    def running(self,service): return bool(self.compose('ps','-q','--status','running',service).strip())
    def catalog(self): return parse(self.compose('exec','-T','db','psql','-X','-U','postgres','-d','next_platform','-At','-v','ON_ERROR_STOP=1','-c','SELECT catalog::text FROM np_catalog WHERE id=1'))
    def idle(self):
        c=self.catalog(); require((c.get('installerJob') or {}).get('status') not in ACTIVE and not any(j.get('status') in ACTIVE for j in c.get('jobs',[])),'APP_TASK_ACTIVE'); return c
    def envdata(self):
        text=self.env.read_text(); vals={}
        for line in text.splitlines():
            if not line.strip() or line.lstrip().startswith('#'): continue
            require('=' in line,'ENV_FORMAT'); k,v=line.split('=',1); require(re.fullmatch(r'[A-Z_][A-Z0-9_]*',k) and k not in vals,'ENV_FORMAT'); vals[k]=v
        return text,vals
    def update_env(self,images):
        text,vals=self.envdata(); changes={'NP_CORE_IMAGE':images['core']}
        if 'worker' in images: changes['NP_WORKER_IMAGE']=images['worker']
        for k,v in changes.items():
            require(k in vals,'ENV_KEY_MISSING'); text=re.sub(r'^'+k+r'=.*$',lambda _:k+'='+v,text,flags=re.M)
        atomic(self.env,text.encode())
    def image(self,ref):
        require(IMAGE.fullmatch(ref),'IMAGE_REF_INVALID')
        info=parse(self.run(['docker','image','inspect',ref]))[0]
        require(ref in (info.get('RepoDigests') or []) and info.get('Os')=='linux' and info.get('Architecture')=='amd64','IMAGE_IDENTITY'); return info['Id']
    def pull(self,ref,offline):
        if not offline: self.run(['docker','pull','--platform','linux/amd64',ref],timeout=900)
        return self.image(ref)
    def preflight(self,m,*,allow_stopped_core=False):
        require(shutil.disk_usage(self.root).free>=5*1024**3,'DISK_LOW')
        require(shutil.disk_usage('/var/lib/ailab-updater').free>=5*1024**3,'BACKUP_DISK_LOW')
        docker_root=self.run(['docker','info','--format','{{.DockerRootDir}}']).decode().strip()
        require(shutil.disk_usage(docker_root).free>=5*1024**3,'DOCKER_DISK_LOW')
        self.compose('config','--quiet'); require((self.running('core') or allow_stopped_core) and self.running('db'),'CORE_OR_DB_DOWN')
        # Recovery may inspect the exact stopped Core; never create a missing or unidentified service.
        ids=self.compose('ps','--all','-q','core').decode().splitlines()
        require(len(ids)==1 and re.fullmatch(r'[a-f0-9]{12,64}',ids[0]),'CORE_CONTAINER_IDENTITY')
        cid=ids[0]; info=parse(self.run(['docker','inspect',cid]))[0]; labels=info['Config']['Labels']; actual=labels.get('com.docker.compose.project.config_files','').split(',')
        require([str(Path(p).resolve()) for p in actual]==[str(f) for f in self.files],'COMPOSE_OVERLAY_MISMATCH')
        mounts=info.get('Mounts',[]); require(any(v.get('Destination')=='/updater-ipc' and v.get('Source')==str(self.root/'runtime/updater-ipc') and v.get('RW') is False for v in mounts),'CORE_IPC_MOUNT_INVALID')
        require(not any(v.get('Destination')=='/var/run/docker.sock' or v.get('Source')=='/var/run/docker.sock' for v in mounts),'CORE_DOCKER_SOCKET_FORBIDDEN')
        require('NP_UPDATE_ENABLED=true' in info['Config'].get('Env',[]),'CORE_UPDATE_DISABLED')
        c=self.idle(); _,v=self.envdata(); require(info['Image']==self.image(v.get('NP_CORE_IMAGE','')),'BASELINE_IMAGE_MISMATCH')
        active=[s for s in ('worker','installer') if self.running(s)]
        require(len(active)<=1,'WORKER_CONFLICT')
        for k in ['NP_CORE_IMAGE','NP_WORKER_IMAGE']:
            if k=='NP_CORE_IMAGE' or k in v:require(IMAGE.fullmatch(v.get(k,'')),'BASELINE_DIGEST_REQUIRED')
        for service in active:
            ids=self.compose('ps','-q',service).decode().splitlines()
            require(len(ids)==1 and re.fullmatch(r'[a-f0-9]{12,64}',ids[0]),'WORKER_CONTAINER_IDENTITY')
            current=parse(self.run(['docker','inspect',ids[0]]))[0]
            require(current['Image']==self.image(v.get('NP_WORKER_IMAGE','')),'BASELINE_WORKER_MISMATCH')
        if 'runtime' in m['components']:
            require(self.policy.is_file(),'RUNTIME_POLICY_MISSING')
            self.runtime_plan(m['components']['runtime'],c)
        return ['core']+active
    def backup(self,d,services):
        d.mkdir(mode=0o700)
        for p,n in [(self.env,'.env'),(self.files[0],'compose.yaml')]+([(self.files[1],'compose.database.yaml')] if len(self.files)>1 else [])+([(self.policy,'installer-trust.json')] if self.policy.is_file() else []):
            atomic(d/n,p.read_bytes())
        # Only platform database: business databases and data directories are not changed by this updater.
        with open(d/'platform.dump','xb') as f:
            self.compose('exec','-T','db','pg_dump','-U','postgres','-Fc','next_platform',output=f,timeout=600); f.flush(); os.fsync(f.fileno())
        require((d/'platform.dump').stat().st_size>0,'BACKUP_EMPTY')
        # Validate the archive TOC in the actual PostgreSQL container without restoring anything.
        with open(d/'platform.dump','rb') as f:
            # stream via file descriptor, not a RAM-sized byte array
            env={'PATH':'/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin','HOME':'/root','DOCKER_HOST':'unix:///var/run/docker.sock'}
            p=subprocess.run(self.base+['exec','-T','db','pg_restore','--list'],stdin=f,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,cwd=self.root,env=env,timeout=120)
            require(p.returncode==0,'BACKUP_INVALID')
        with open(d/'roles.sql','xb') as f:
            self.compose('exec','-T','db','pg_dumpall','-U','postgres','--globals-only',output=f,timeout=120); f.flush(); os.fsync(f.fileno())
        require((d/'roles.sql').stat().st_size>0,'ROLES_BACKUP_EMPTY')
        # Bounded configuration snapshot; no business data and no automatic extraction.
        config_files=[]; total=0
        for dirname in ['routes','policy']:
            base=self.root/'runtime'/dirname
            if base.is_dir():
                for f in base.rglob('*'):
                    require(not f.is_symlink(),'CONFIG_SYMLINK')
                    if f.is_file():
                        total+=f.stat().st_size; config_files.append(f)
                        require(total<=16*1024**2 and len(config_files)<=1000,'CONFIG_BACKUP_LIMIT')
        with tarfile.open(d/'configuration.tar.gz','w:gz') as tar:
            for f in config_files: tar.add(f,arcname=str(f.relative_to(self.root)),recursive=False)
        for f in d.iterdir():
            if f.is_file():
                with open(f,'rb') as stream: os.fsync(stream.fileno())
        dump(d/'metadata.json',{'services':services,'sha256':{p.name:digest(p) for p in d.iterdir() if p.is_file()}})
    def migrate(self,ops):
        if not ops: return
        # Strict additive nullable columns only. Transactional, ledger tracks exact operation.
        sql=['CREATE TABLE IF NOT EXISTS public.np_update_migrations (id text PRIMARY KEY, digest text NOT NULL);']
        for o in ops:
            h=hashlib.sha256(json.dumps(o,sort_keys=True).encode()).hexdigest(); i=o['id']; table=o['table']; col=o['column']; typ=o['type']
            sql.append(f"DO $ailab$ BEGIN IF EXISTS (SELECT 1 FROM public.np_update_migrations WHERE id='{i}' AND digest<>'{h}') THEN RAISE EXCEPTION 'migration conflict'; END IF; IF NOT EXISTS (SELECT 1 FROM public.np_update_migrations WHERE id='{i}') THEN ALTER TABLE public.{table} ADD COLUMN {col} {typ}; INSERT INTO public.np_update_migrations VALUES ('{i}','{h}'); END IF; END $ailab$;")
        self.compose('exec','-T','db','psql','-X','-U','postgres','-d','next_platform','-v','ON_ERROR_STOP=1','--single-transaction','-f','-',stdin=('SET LOCAL lock_timeout=\'5s\';\n'+'\n'.join(sql)).encode(),timeout=120)
    def maintenance(self,enabled):
        p=self.root/'runtime/updater-ipc/maintenance'
        if enabled: atomic(p,b'platform update in progress\n',0o444)
        else: p.unlink(missing_ok=True)
    def stop(self,services):
        if services: self.compose('stop','-t','25',*services,timeout=120)
    def start(self,services):
        if services: self.compose('up','-d','--no-deps','--force-recreate','--pull','never',*services,timeout=180)
    def health(self,services,images):
        deadline=time.monotonic()+150
        while time.monotonic()<deadline:
            try:
                for s in services:
                    require(self.running(s),'SERVICE_DOWN'); cid=self.compose('ps','-q',s).decode().strip(); info=parse(self.run(['docker','inspect',cid]))[0]
                    ref=images['core'] if s=='core' else images.get('worker')
                    if ref: require(info['Image']==self.image(ref),'CONTAINER_IMAGE_MISMATCH')
                    require(info['State']['Running'] and not info['State']['Restarting'] and info.get('RestartCount',0)==0,'SERVICE_UNSTABLE')
                    if s=='core': require(info['State']['Health']['Status']=='healthy','CORE_NOT_HEALTHY')
                require(fetch_json(self.cfg['origin']+'/api/ready',4096)=={'status':'ready'},'PUBLIC_HEALTH_FAILED'); return
            except Exception: time.sleep(4)
        raise Reject('HEALTH_TIMEOUT')
    def runtime_plan(self,ref,catalog):
        policy=parse(self.policy.read_bytes()); runtime='ailab-node22-v1'; current=policy.get('runtimes',{}).get(runtime)
        history=policy.setdefault('runtimeHistory',{}).setdefault(runtime,[])
        require(isinstance(history,list) and len(history)<=8 and all(isinstance(v,str) and IMAGE.fullmatch(v) for v in history),'RUNTIME_POLICY_INVALID')
        require(current is None or isinstance(current,str) and IMAGE.fullmatch(current),'RUNTIME_POLICY_INVALID')
        approved=set(history+([current] if current else []));
        # Refuse to lose any referenced runtime, including the previous app release.
        for a in catalog.get('apps',[]):
            for spec in [a.get('installer') or {},(a.get('previousRelease') or {}).get('spec') or {}]:
                if spec.get('kind')=='native':
                    require(spec.get('image') in approved,'APP_RUNTIME_NOT_APPROVED'); self.image(spec['image'])
        require(len({r.split('@sha256:')[1] for r in approved|{ref}})==len(approved|{ref}),'RUNTIME_DIGEST_AMBIGUOUS')
        approved.discard(ref)
        require(len(approved)<=8,'RUNTIME_HISTORY_LIMIT')
        policy.setdefault('runtimes',{})[runtime]=ref;policy['runtimeHistory'][runtime]=sorted(approved)
        return policy
    def apply_runtime(self,ref):
        policy=self.runtime_plan(ref,self.catalog()); atomic(self.policy,json.dumps(policy,indent=2).encode())
    def restore(self,d,restore_runtime=False):
        meta=parse((d/'metadata.json').read_bytes())
        for n,h in meta['sha256'].items(): require(digest(d/n)==h,'BACKUP_CHECKSUM')
        # Do not restore old compose/policy wholesale: only files this operation modifies.
        for n,p in [('compose.yaml',self.files[0])]+([('compose.database.yaml',self.files[1])] if len(self.files)>1 else []): require(digest(p)==meta['sha256'][n],'COMPOSE_CHANGED')
        old=dict(line.split('=',1) for line in (d/'.env').read_text().splitlines() if re.match(r'^NP_(CORE|WORKER)_IMAGE=',line))
        images={'core':old['NP_CORE_IMAGE']}
        if 'NP_WORKER_IMAGE' in old: images['worker']=old['NP_WORKER_IMAGE']
        self.image(images['core'])
        if any(s in meta['services'] for s in ['worker','installer']) and 'worker' in images: self.image(images['worker'])
        self.update_env(images)
        if restore_runtime and (d/'installer-trust.json').exists(): atomic(self.policy,(d/'installer-trust.json').read_bytes())
        return images


# Direct deployment is an independent, operator-approved local channel.
# Only the fixed protected-main hosted workflow may attest a deployment plan.
DIRECT_REPO='xavier9802/ccvv-ailab'
DIRECT_REPO_ID='1485355549'
DIRECT_WORKFLOW=DIRECT_REPO+'/.github/workflows/ota-release.yml'
DIRECT_GATES={'stagingUpgrade','rollbackCompatibility','performance','pwa','security','imageLicenses','backupRestore'}
DIRECT_SMOKE={'baselineCoreAndSyntheticRegistration','candidateCoreSessionAndCatalog','candidateWorkerOnceNoHostSocket','directCoreRollbackSessionAndCatalog','syntheticCatalogRestoreSeparateDatabaseInstance'}
HEX64=re.compile(r'[a-f0-9]{64}\Z')
COMMIT=re.compile(r'[a-f0-9]{40}\Z')
STABLE=re.compile(r'(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\Z')
DIRECT_BASELINE_VERSION=re.compile(r'(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})(?:-alpha\.(0|[1-9]\d{0,5}))?\Z')

def direct_version(v):
    match=DIRECT_BASELINE_VERSION.fullmatch(v) if isinstance(v,str) else None
    require(match is not None,'DIRECT_VERSION_INVALID')
    major,minor,patch=map(int,match.groups()[:3])
    # A stable release sorts after every alpha prerelease of the same version.
    prerelease=match.group(4)
    return (major,minor,patch,0 if prerelease is not None else 1,int(prerelease or 0))

def direct_descriptor(raw):
    d=parse(raw)
    fields={'format','product','repository','sourceCommit','run','version','baseline','components','candidateSha256','gateSha256','smokeSha256','checks','smokeChecks','rollbackCompatible'}
    require(isinstance(d,dict) and set(d)==fields and type(d['format']) is int and d['format']==1 and d['product']=='ccvv-ailab' and d['repository']==DIRECT_REPO,'DIRECT_DESCRIPTOR_FIELDS')
    require(isinstance(d['sourceCommit'],str) and COMMIT.fullmatch(d['sourceCommit']) and isinstance(d['run'],str) and re.fullmatch(r'[1-9]\d{0,19}-[1-9]\d{0,5}',d['run']),'DIRECT_SOURCE_IDENTITY')
    direct_version(d['version'])
    require(STABLE.fullmatch(d['version']) is not None,'DIRECT_TARGET_STABLE_VERSION_REQUIRED')
    b=d['baseline'];require(isinstance(b,dict) and set(b)=={'version','core','worker'} and DIRECT_BASELINE_VERSION.fullmatch(b['version']) is not None and direct_version(b['version'])<direct_version(d['version']),'DIRECT_BASELINE')
    for k in ('candidateSha256','gateSha256','smokeSha256'):
        require(isinstance(d[k],str) and HEX64.fullmatch(d[k]),'DIRECT_EVIDENCE_DIGEST')
    c=d['components'];require(isinstance(c,dict) and set(c)=={'core','worker'},'DIRECT_COMPONENTS')
    for k in ('core','worker'):
        for ref in (b[k],c[k]):
            require(isinstance(ref,str) and re.fullmatch(r'ghcr\.io/xavier9802/ccvv-ailab-'+k+r'@sha256:[a-f0-9]{64}',ref) and not ref.endswith('0'*64),'DIRECT_IMAGE_IDENTITY')
    require(d['rollbackCompatible'] is True,'DIRECT_ROLLBACK_COMPATIBILITY')
    require(d['checks']==dict.fromkeys(DIRECT_GATES,'PASS') and d['smokeChecks']==dict.fromkeys(DIRECT_SMOKE,'PASS'),'DIRECT_GATES_BLOCKED')
    return d

def root_file(p):
    import stat
    st=p.lstat()
    return stat.S_ISREG(st.st_mode) and st.st_uid==0 and not st.st_mode&0o022 and not p.is_symlink()

def verify_direct_attestation(raw,bundle,descriptor,home):
    # CLI and trusted root installed by operator once; no executable from archive.
    cli=Path('/usr/bin/gh');root=Path(home)/'direct-trusted-root.jsonl'
    require(cli.is_file() and root.is_file() and root_file(cli) and root_file(root),'DIRECT_TRUST_NOT_CONFIGURED')
    require(0<len(bundle)<=128*1024,'DIRECT_BUNDLE_SIZE')
    # Both bundle and trusted root supplied: verification uses trusted local roots.
    with tempfile.TemporaryDirectory(prefix='ailab-direct-') as temp:
        p=Path(temp);artifact=p/'deployment.json';proof=p/'attestation.jsonl'
        artifact.write_bytes(raw);proof.write_bytes(bundle)
        r=subprocess.run([str(cli),'attestation','verify',str(artifact),'--repo',DIRECT_REPO,
            '--bundle',str(proof),'--custom-trusted-root',str(root),'--source-digest',descriptor['sourceCommit'],
            '--source-ref','refs/heads/main',
            '--cert-identity','https://github.com/'+DIRECT_WORKFLOW+'@refs/heads/main',
            '--deny-self-hosted-runners','--predicate-type','https://slsa.dev/provenance/v1',
            '--format','json','--jq','.[].verificationResult.signature.certificate.sourceRepositoryIdentifier'],
            env={'PATH':'/usr/bin:/bin','HOME':str(p),'GH_PROMPT_DISABLED':'1','GH_NO_UPDATE_NOTIFIER':'1','GH_NO_EXTENSION_UPDATE_NOTIFIER':'1','LANG':'C.UTF-8'},
            stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,timeout=25)
        require(r.returncode==0,'DIRECT_ATTESTATION_INVALID')
        ids=r.stdout.decode().splitlines()
        require(bool(ids) and all(x.strip()==DIRECT_REPO_ID for x in ids),'DIRECT_REPOSITORY_IDENTITY')

def direct_plan(package,home,cfg,state,host):
    require(isinstance(package,dict) and set(package)=={'descriptor','attestation'},'DIRECT_PACKAGE_FIELDS')
    try:
        raw=base64.b64decode(package['descriptor'],validate=True);bundle=base64.b64decode(package['attestation'],validate=True)
    except Exception:raise Reject('DIRECT_PACKAGE_ENCODING')
    require(0<len(raw)<=32*1024 and 0<len(bundle)<=128*1024,'DIRECT_PACKAGE_SIZE')
    d=direct_descriptor(raw)
    verify_direct_attestation(raw,bundle,d,home)
    require(d['baseline']['version']==state['version'],'DIRECT_BASELINE_VERSION')
    _,v=host.envdata()
    require(d['baseline']['core']==v.get('NP_CORE_IMAGE') and d['baseline']['worker']==v.get('NP_WORKER_IMAGE'),'DIRECT_BASELINE_IMAGE')
    high=state.get('directHighestVersion')
    require(high is None or direct_version(d['version'])>direct_version(high),'DIRECT_REPLAY')
    for k,ref in d['components'].items():
        require(ref.split('@')[0] in cfg['repositories'].get(k,[]),'IMAGE_NOT_APPROVED')
    # Reuse the same execution contract. OTA sequence is NOT advanced by direct mode.
    m={'version':d['version'],'components':d['components'],'migrations':[],'notes':'Protected-main attested direct deployment'}
    return m,hashlib.sha256(raw).hexdigest(),d

class Engine:
    def __init__(self,home,cfg,host=None):
        self.home=Path(home); self.cfg=cfg; self.host=host or Host(cfg); self.lock=threading.RLock(); self.statepath=self.home/'state.json'; self.plan=None; self.direct=None; self.adoption=None
        self.state=parse(self.statepath.read_bytes())
        if self.state.get('job',{}).get('status')=='RUNNING':
            self.state['job']['status']='NEEDS_ATTENTION'; self.state['job']['error']='INTERRUPTED_RECONCILIATION_REQUIRED'; self.save()
    def save(self): dump(self.statepath,self.state)
    def status(self):
        with self.lock:
            out=json.loads(json.dumps(self.state))
            # Preserve the historical state-only IPC response for legacy hosts.
            # New mode metadata is a response-only extension, never persisted.
            mode=self.cfg.get('feedMode','legacy')
            if mode!='legacy': out['feedMode']=mode
            if mode=='github-release' and self.cfg.get('githubRepo'): out['githubRepo']=self.cfg['githubRepo']
            return out
    def baseline(self):
        if self.state.get('coreImage'):
            _,values=self.host.envdata(); require(values.get('NP_CORE_IMAGE')==self.state['coreImage'],'BASELINE_STATE_MISMATCH')
    def available(self): require(self.state.get('job',{}).get('status') not in ['RUNNING','NEEDS_ATTENTION'],'UPDATE_BUSY_OR_REPAIR_REQUIRED')
    def check(self,envelope=None,*,online_package=False,tag=None):
        with self.lock:
            self.available(); self.baseline(); self.plan=None; self.direct=None; self.adoption=None
            if self.cfg.get('feedMode')=='github-release':
                offline=envelope is not None and not online_package
                raw,bundle=fetch_github_release(self.cfg,tag=tag) if envelope is None else unpack_github_release_package(envelope)
                m,h=verify_github_release(raw,bundle,self.cfg,self.state,self.home); self.host.preflight(m)
                if offline:
                    for v in m['components'].values(): self.host.image(v)
                self.plan=((raw,bundle),h,offline); return {'release':m,'digest':h,'offline':offline,'mode':'github-release'}
            require(self.state.get('deploymentMode','ota')=='ota','DIRECT_OTA_RECONCILIATION_REQUIRED')
            require(not online_package or envelope is not None,'SIGNED_PACKAGE_REQUIRED')
            offline=envelope is not None and not online_package
            if envelope is None: envelope=fetch_release(self.cfg,self.state)
            m,h=verify(envelope,self.home/'release-public.pem',self.cfg,self.state); self.host.preflight(m)
            if offline:
                for v in m['components'].values(): self.host.image(v)
            self.plan=(envelope,h,offline); return {'release':m,'digest':h,'offline':offline}
    def adoption_manifest(self,envelope):
        require(self.state.get('deploymentMode','ota')=='direct','DIRECT_MODE_REQUIRED')
        m,h=verify(envelope,self.home/'release-public.pem',self.cfg,self.state)
        _,values=self.host.envdata()
        require(m['version']==self.state['version'] and set(m['components'])=={'core','worker'} and not m['migrations']
                and m['components']['core']==values.get('NP_CORE_IMAGE') and m['components']['worker']==values.get('NP_WORKER_IMAGE'),'DIRECT_OTA_IDENTITY_MISMATCH')
        self.host.preflight(m);return m,h
    def check_adoption(self):
        with self.lock:
            self.available();self.baseline();self.plan=None;self.direct=None;self.adoption=None
            envelope=fetch_release(self.cfg,self.state)
            m,h=self.adoption_manifest(envelope);self.adoption=(envelope,h)
            return {'release':m,'digest':h,'offline':False,'mode':'adopt'}
    def check_direct(self,package):
        with self.lock:
            self.available(); self.baseline(); self.plan=None; self.direct=None; self.adoption=None
            m,h,d=direct_plan(package,self.home,self.cfg,self.state,self.host);self.host.preflight(m)
            self.direct=(package,h)
            return {'release':m,'digest':h,'offline':False,'mode':'direct','sourceCommit':d['sourceCommit'],'baseline':d['baseline']}
    def queue(self,hash_,actor,rollback=False):
        with self.lock:
            self.available(); self.baseline()
            direct=None
            if not rollback and isinstance(hash_,str) and self.adoption and hash_==self.adoption[1]:
                m,h=self.adoption_manifest(self.adoption[0]);require(h==hash_,'PLAN_CHANGED')
                j={'id':str(uuid.uuid4()),'status':'RUNNING','step':'ADOPT_OTA','actor':actor[:100],'target':m['version'],'mode':'adopt','startedAt':int(time.time())}
                self.state['job']=j;self.plan=None;self.direct=None;self.adoption=None
                self.finish('SUCCEEDED',deploymentMode='ota',directCommit=None,sequence=m['sequence'],highest=m['sequence'])
                return dict(self.state['job'])
            if rollback:
                prev=self.state.get('previous'); require(prev is not None and not self.state.get('rolledBack'),'NO_ROLLBACK')
                # No manual runtime-policy rollback: new apps may have been installed since update.
                require(not prev.get('runtimeChanged'),'RUNTIME_ROLLBACK_REQUIRES_OPERATOR')
                self.host.preflight({'components':{}},allow_stopped_core=True); guard_legacy_rollback(self.host.idle(),prev['version']); require((self.home/'backups'/prev['backup']/'metadata.json').is_file(),'BACKUP_REQUIRED'); m=None; offline=True
            elif isinstance(hash_,str) and self.direct and hash_==self.direct[1]:
                m,h,direct=direct_plan(self.direct[0],self.home,self.cfg,self.state,self.host)
                require(h==hash_,'PLAN_CHANGED');self.host.preflight(m);offline=False
            elif self.cfg.get('feedMode')=='github-release':
                require(isinstance(hash_,str) and self.plan and hash_==self.plan[1],'CHECK_REQUIRED'); (raw,bundle),_,offline=self.plan
                m,h=verify_github_release(raw,bundle,self.cfg,self.state,self.home); require(h==hash_,'PLAN_CHANGED'); self.host.preflight(m)
            else:
                require(self.state.get('deploymentMode','ota')=='ota','DIRECT_OTA_RECONCILIATION_REQUIRED')
                require(isinstance(hash_,str) and self.plan and hash_==self.plan[1],'CHECK_REQUIRED'); envelope,_,offline=self.plan
                m,h=verify(envelope,self.home/'release-public.pem',self.cfg,self.state); require(h==hash_,'PLAN_CHANGED'); self.host.preflight(m)
            mode='rollback' if rollback else 'direct' if direct else 'github-release' if self.cfg.get('feedMode')=='github-release' else 'ota'
            j={'id':str(uuid.uuid4()),'status':'RUNNING','step':'QUEUED','actor':actor[:100],'target':m['version'] if m else prev['version'],'startedAt':int(time.time()),'mode':mode}
            if direct:j['sourceCommit']=direct['sourceCommit']
            self.state['job']=j; self.save(); self.plan=None; self.direct=None; self.adoption=None
            threading.Thread(target=self.execute,args=(j,m,offline,rollback,direct),daemon=True).start(); return j
    def step(self,step,**kw):
        with self.lock: self.state['job'].update(step=step,**kw); self.save()
    def finish(self,status,error=None,**kw):
        with self.lock:
            self.state.update(kw); self.state['job'].update(status=status,finishedAt=int(time.time()),error=error)
            self.state['history']=[dict(self.state['job']),*self.state.get('history',[])][:30]; self.save()
    def execute(self,j,m,offline,rollback,direct=None):
        h=self.host; backup=self.home/'backups'/j['id']; stopped=[]; mutation=False; complete=False; services=[]; gated=False
        try:
            self.step('PREFLIGHT'); self.baseline(); services=h.preflight(m or {'components':{}},allow_stopped_core=rollback)
            if m:
                self.step('PULL');
                for ref in m['components'].values(): h.pull(ref,offline)
                h.preflight(m)
            self.step('QUIESCE'); h.maintenance(True); gated=True; stopped=['core']; h.stop(['core']); h.idle()
            stopped=services; h.stop([s for s in services if s!='core']); c=h.idle()
            if rollback: guard_legacy_rollback(c,self.state['previous']['version'])
            if m and 'runtime' in m['components']: h.runtime_plan(m['components']['runtime'],c)
            self.step('BACKUP'); h.backup(backup,services); complete=True
            self.step('SWITCH'); mutation=True
            if rollback:
                prev=self.state['previous']; images=h.restore(self.home/'backups'/prev['backup'])
            else:
                images=m['components']; h.migrate(m['migrations']); h.update_env(images)
                if 'runtime' in images: h.apply_runtime(images['runtime'])
            self.step('HEALTH'); _,actual=h.envdata(); h.start(services); h.health(services,{'core':actual['NP_CORE_IMAGE'],'worker':actual.get('NP_WORKER_IMAGE')})
            h.maintenance(False); gated=False
            if rollback:
                self.finish('SUCCEEDED',version=prev['version'],sequence=prev['sequence'],coreImage=actual['NP_CORE_IMAGE'],rolledBack=True,
                    deploymentMode=prev.get('deploymentMode','ota'),directCommit=prev.get('directCommit'))
            else:
                old={'version':self.state['version'],'sequence':self.state['sequence'],'backup':j['id'],'runtimeChanged':'runtime' in images,
                     'deploymentMode':self.state.get('deploymentMode','ota'),'directCommit':self.state.get('directCommit')}
                if direct:
                    self.finish('SUCCEEDED',version=m['version'],coreImage=actual['NP_CORE_IMAGE'],previous=old,rolledBack=False,
                        deploymentMode='direct',directCommit=direct['sourceCommit'],directHighestVersion=m['version'])
                elif j.get('mode')=='github-release':
                    self.finish('SUCCEEDED',version=m['version'],sequence=self.state.get('sequence',0),coreImage=actual['NP_CORE_IMAGE'],previous=old,rolledBack=False,
                        deploymentMode='github-release',directCommit=m.get('sourceCommit'))
                else:
                    self.finish('SUCCEEDED',version=m['version'],sequence=m['sequence'],highest=m['sequence'],coreImage=actual['NP_CORE_IMAGE'],previous=old,rolledBack=False,
                        deploymentMode='ota',directCommit=None)
        except Exception as e:
            code=str(e) if isinstance(e,Reject) else 'UPDATE_EXECUTION_FAILED'
            try:
                if mutation:
                    self.step('RESTORE'); h.stop(services); require(complete,'BACKUP_REQUIRED'); images=h.restore(backup,restore_runtime=bool(m and 'runtime' in m['components'])); h.start(services); h.health(services,images)
                elif stopped:
                    # Only restart services that were actually stopped; don't recreate a running worker.
                    h.start(stopped); _,v=h.envdata(); h.health(stopped,{'core':v['NP_CORE_IMAGE'],'worker':v.get('NP_WORKER_IMAGE')})
                if gated: h.maintenance(False)
                self.finish('ROLLED_BACK' if mutation else 'FAILED',code)
            except Exception: self.finish('NEEDS_ATTENTION',code)

# Unix-domain IPC needs a POSIX host. The signing toolkit imports this module for
# verify()/parse() only, so fall back to a TCP base that is never instantiated off-POSIX.
_POSIX_IPC=hasattr(socketserver,'UnixStreamServer')
class UnixServer(socketserver.ThreadingMixIn,getattr(socketserver,'UnixStreamServer',socketserver.TCPServer)):
    daemon_threads=True
    request_queue_size=8
    slots=threading.BoundedSemaphore(4)
    def process_request(self,request,client_address):
        if not self.slots.acquire(blocking=False): self.shutdown_request(request); return
        try: super().process_request(request,client_address)
        except Exception: self.slots.release(); raise
    def process_request_thread(self,request,client_address):
        try: super().process_request_thread(request,client_address)
        finally: self.slots.release()
class Handler(http.server.BaseHTTPRequestHandler):
    def log_message(self,*a): pass
    def do_POST(self):
        try:
            self.connection.settimeout(20); require(self.path=='/request','PATH_INVALID'); size=int(self.headers.get('Content-Length','-1')); require(0<size<=MAX,'REQUEST_SIZE'); raw=self.rfile.read(size)
            t=self.headers.get('X-Time',''); nonce=self.headers.get('X-Nonce',''); sig=self.headers.get('X-Signature',''); require(t.isdigit() and abs(time.time()-int(t))<=60 and re.fullmatch(r'[a-f0-9]{32}',nonce),'AUTH_TIME')
            expected=hmac.new(self.server.token,(t+'\n'+nonce+'\n').encode()+raw,hashlib.sha256).hexdigest(); require(hmac.compare_digest(expected,sig),'AUTH_INVALID')
            with self.server.nlock:
                now=time.time(); self.server.nonces={k:v for k,v in self.server.nonces.items() if v>now}; require(nonce not in self.server.nonces and len(self.server.nonces)<4096,'AUTH_REPLAY'); self.server.nonces[nonce]=now+120
            req=parse(raw); op=req.get('op'); actor=req.get('actor'); require(isinstance(actor,str) and actor,'ACTOR_REQUIRED'); e=self.server.engine
            if op=='status': data=e.status()
            elif op=='check': data=e.check(req.get('envelope'),tag=req.get('tag'))
            elif op=='check-package': data=e.check(req.get('envelope'),online_package=True)
            elif op=='check-direct': data=e.check_direct(req.get('package'))
            elif op=='check-adoption': data=e.check_adoption()
            elif op=='apply': data=e.queue(req.get('digest'),actor)
            elif op=='rollback': data=e.queue(None,actor,True)
            else: raise Reject('OPERATION_UNSUPPORTED')
            status=200
        except Reject as e: status=409; data={'error':str(e)}
        except Exception as e:
            import sys
            print(f'updater error: {type(e).__name__}', file=sys.stderr, flush=True)
            status=503; data={'error':'UPDATER_UNAVAILABLE'}
        raw=json.dumps(data,ensure_ascii=False).encode(); self.send_response(status); self.send_header('Content-Type','application/json'); self.send_header('Content-Length',str(len(raw))); self.end_headers(); self.wfile.write(raw)

def main():
    import argparse
    p=argparse.ArgumentParser(); p.add_argument('--home',required=True); args=p.parse_args(); home=Path(args.home).resolve(); os.umask(0o077)
    require(fcntl is not None and _POSIX_IPC,'AGENT_REQUIRES_POSIX_HOST')
    fd=os.open(home/'agent.lock',os.O_CREAT|os.O_RDWR,0o600); fcntl.flock(fd,fcntl.LOCK_EX|fcntl.LOCK_NB)
    cfg=parse((home/'config.json').read_bytes())
    if cfg.get('feedMode','legacy')=='github-release': require_github_release_trust(home)
    e=Engine(home,cfg); sock=Path(cfg['project'])/'runtime/updater-ipc/agent.sock'; sock.unlink(missing_ok=True)
    server=UnixServer(str(sock),Handler); server.engine=e; server.token=(sock.parent/'token').read_bytes(); server.nonces={}; server.nlock=threading.Lock(); os.chown(sock,0,1000); os.chmod(sock,0o660); server.serve_forever()
if __name__=='__main__': main()
