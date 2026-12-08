#!/usr/bin/env python3
"""Real immutable image smoke on a disposable GitHub-hosted runner, never production.

This is incremental evidence: direct container replacement/rollback, API session
and catalog continuity, worker once, and a separate synthetic database restore.
It is NOT an updater-agent, production HTTPS, V5 activation or whole-host test.
"""
import argparse, base64, hashlib, json, os, re, secrets, subprocess, sys, time, tempfile, shutil
import urllib.parse
import urllib.request, urllib.error
from pathlib import Path

BASE='ghcr.io/xavier9802/ccvv-ailab-core@sha256:026116806495589735d7d7ccee0509296680208b51cdd17dabfdb8e5c7c50b2a'
BASE_VERSION='0.4.0-alpha.5'
ORIGIN='https://ota-fixture.invalid'
REF=re.compile(r'ghcr\.io/xavier9802/ccvv-ailab-(core|worker)@sha256:[a-f0-9]{64}\Z')
class Blocked(Exception): pass
def require(ok,code):
    if not ok: raise Blocked(code)
def validate_baseline(b):
    require(isinstance(b,dict) and set(b)=={'version','core','worker'} and isinstance(b['version'],str) and re.fullmatch(r'\d+\.\d+\.\d+',b['version']) and all(isinstance(b[k],str) and REF.fullmatch(b[k]) and REF.fullmatch(b[k]).group(1)==k for k in ('core','worker')),'BASELINE_IDENTITY')
    return b
def docker(*args,env=None,data=None,timeout=180):
    r=subprocess.run(['docker',*args],env=env,input=data,capture_output=True,timeout=timeout)
    if r.returncode: raise Blocked('DOCKER_'+args[0].upper().replace('-','_')+'_FAILED')
    return r.stdout
def info(container):
    return json.loads(docker('inspect','--type','container',container))[0]
def sample(container,ref):
    d=info(container); img=json.loads(docker('image','inspect',d['Image']))[0]
    require(ref in img.get('RepoDigests',[]) and img.get('Architecture')=='amd64','IMAGE_IDENTITY')
    require(d['State']['Running'] and not d['State']['OOMKilled'] and d['RestartCount']==0,'CONTAINER_HEALTH')
    stats=json.loads(docker('stats','--no-stream','--format','{{json .}}',container))
    return {'image':ref,'imageId':d['Image'],'memoryLimitBytes':d['HostConfig']['Memory'],
        'nanoCpus':d['HostConfig']['NanoCpus'],'oomKilled':d['State']['OOMKilled'],
        'restartCount':d['RestartCount'],'memoryUsage':stats.get('MemUsage'),'cpuPercent':stats.get('CPUPerc')}
def wait_db(db):
    for _ in range(60):
        try:
            # A TCP connection excludes the temporary Unix-socket-only init server.
            docker('exec',db,'pg_isready','-h','127.0.0.1','-U','postgres','-d','next_platform',timeout=10)
            return
        except Blocked:time.sleep(1)
    raise Blocked('DB_NOT_READY')
def psql(db,query):
    return docker('exec',db,'psql','-X','-U','postgres','-d','next_platform','-At','-v','ON_ERROR_STOP=1','-c',query).decode().strip()
def request(port,path,body=None,cookie=None,origin=ORIGIN):
    headers={'Accept':'application/json'}
    if origin is not None:headers['Origin']=origin
    if body is not None:headers['Content-Type']='application/json'
    if cookie:headers['Cookie']=cookie
    req=urllib.request.Request('http://127.0.0.1:'+str(port)+path,headers=headers,
        data=json.dumps(body).encode() if body is not None else None)
    try:
        with urllib.request.urlopen(req,timeout=8) as r:return r.status,json.load(r),r.headers.get('Set-Cookie','')
    except urllib.error.HTTPError as e:
        return e.code,json.load(e),e.headers.get('Set-Cookie','')
def wait_core(container,version):
    port=int(docker('port',container,'3000/tcp').decode().strip().rsplit(':',1)[1])
    for _ in range(60):
        try:
            h=request(port,'/api/health');r=request(port,'/api/ready')
            if h[0]==200 and r[0]==200:
                require(h[1].get('version')==version and r[1].get('status')=='ready','CORE_VERSION_OR_READY')
                return port
        except (OSError,ValueError,urllib.error.URLError):pass
        time.sleep(2)
    raise Blocked('CORE_NOT_READY')
def main():
    p=argparse.ArgumentParser();p.add_argument('--candidate');p.add_argument('--output');p.add_argument('--baseline');p.add_argument('--validate-baseline-only',action='store_true');a=p.parse_args()
    if a.validate_baseline_only:
        require(a.baseline and not a.candidate and not a.output,'BASELINE_CHECK_ARGUMENTS')
        validate_baseline(json.loads(Path(a.baseline).read_bytes()));print('PASS: exact deployment baseline identity');return 0
    require(a.candidate and a.output,'SMOKE_ARGUMENTS')
    require(os.environ.get('GITHUB_ACTIONS')=='true' and os.environ.get('RUNNER_ENVIRONMENT')=='github-hosted','DISPOSABLE_GITHUB_RUNNER_REQUIRED')
    raw=Path(a.candidate).read_bytes();candidate=json.loads(raw)
    require(candidate.get('sourceCommit')==os.environ.get('GITHUB_SHA') and isinstance(candidate.get('version'),str) and re.fullmatch(r'\d+\.\d+\.\d+(?:-[A-Za-z0-9.-]+)?',candidate['version']),'CANDIDATE_IDENTITY')
    base,base_version=BASE,BASE_VERSION
    baseline=None
    if a.baseline:
        baseline=validate_baseline(json.loads(Path(a.baseline).read_bytes()));base,base_version=baseline['core'],baseline['version']
    components=candidate['components']
    require(set(components)=={'core','worker'} and all(REF.fullmatch(v) and REF.fullmatch(v).group(1)==k for k,v in components.items()),'CANDIDATE_IMAGES')
    report={'format':1,'sourceCommit':candidate['sourceCommit'],'candidateSha256':hashlib.sha256(raw).hexdigest(),
        'run':candidate['run'],'components':components,'baseline':base,'baselineVersion':base_version,'baselineWorker':baseline['worker'] if baseline else None,'status':'BLOCKED','checks':{},
        'scope':'disposable synthetic direct image replacement; not signed OTA agent, production HTTPS, V5 activation or whole-host capacity'}
    out=Path(a.output);out.parent.mkdir(parents=True,exist_ok=True)
    tag='ccvv-ota-ci-'+secrets.token_hex(6);network=tag+'-net';created=[];net_created=False
    db=tag+'-db';restored=tag+'-restore';core=tag+'-core';worker=tag+'-worker'
    dbpass=secrets.token_hex(24);adminpass=secrets.token_hex(24);password=secrets.token_hex(24)
    salt=secrets.token_hex(16);pw=salt+':'+hashlib.scrypt(password.encode(),salt=salt.encode(),n=16384,r=8,p=1,dklen=64,maxmem=64*1024*1024).hex()
    env={**os.environ,'POSTGRES_PASSWORD':adminpass,'NP_DB_PASSWORD':dbpass,'NP_ADMIN_PASSWORD_HASH':pw,
        'NP_SESSION_SECRET':secrets.token_hex(48),'DATABASE_URL':'postgresql://np_core:'+dbpass+'@db:5432/next_platform'}
    root=Path(__file__).resolve().parents[2]
    factory_root=Path(tempfile.mkdtemp(prefix='ailab-factory-smoke-'));factory_root.chmod(0o755)
    factory_dir=factory_root/'app-factory';factory_dir.mkdir(mode=0o755)
    def run(name,*args):
        docker('run','-d','--name',name,'--label','ccvv.ota.fixture='+tag,*args,env=env);created.append(name)
    def remove(name):
        docker('rm','-f','-v',name);created.remove(name)
    def boot(ref,version):
        run(core,'--pull','never','--network',network,'-p','127.0.0.1::3000',
            '--memory','384m','--memory-swap','384m','--cpus','0.7','--pids-limit','100',
            '--user','1000:1000','--read-only','--cap-drop','ALL','--security-opt','no-new-privileges:true',
            '--tmpfs','/tmp:rw,nosuid,noexec,size=32m','--tmpfs','/app/apps/platform-web/.next/cache:rw,nosuid,noexec,size=32m,uid=1000,gid=1000',
            '--mount','type=bind,src='+str(factory_root)+',dst=/run/release-app,readonly',
            '-e','NP_STORAGE=postgres','-e','DATABASE_URL','-e','NP_ADMIN_NAME=admin','-e','NP_ADMIN_PASSWORD_HASH','-e','NP_SESSION_SECRET',
            '-e','NP_PUBLIC_ORIGIN='+ORIGIN,'-e','NP_MANAGED_ENABLED=false','-e','NP_UPDATE_ENABLED=false','-e','NP_INSTALLER_ENABLED='+('true' if tuple(map(int,version.split('-')[0].split('.')))>=(0,5,4) else 'false'),ref)
        return wait_core(core,version)
    def post(port,action,input,cookie=None,origin=ORIGIN):
        return request(port,'/api/platform',{'action':action,'input':input},cookie,origin)
    def logged(port,cookie):
        status,data,_=request(port,'/api/platform',cookie=cookie)
        require(status==200 and (data.get('user') or {}).get('role')=='admin','SESSION_CONTINUITY')
        return data
    try:
        docker('network','create','--label','ccvv.ota.fixture='+tag,network);net_created=True
        docker('pull','--platform','linux/amd64',base);docker('pull','--platform','linux/amd64','postgres:16-bookworm')
        postgres=json.loads(docker('image','inspect','postgres:16-bookworm'))[0]
        dbref=next((v for v in postgres.get('RepoDigests',[]) if v.split('@')[0].endswith('postgres')),None)
        require(dbref and '@sha256:' in dbref,'POSTGRES_DIGEST')
        report['postgresImage']=dbref
        run(db,'--pull','never','--network',network,'--network-alias','db','--memory','256m','--memory-swap','256m','--cpus','0.65',
            '-e','POSTGRES_DB=next_platform','-e','POSTGRES_USER=postgres','-e','POSTGRES_PASSWORD','-e','NP_DB_PASSWORD',
            '--mount','type=bind,src='+str(root/'infra/selfhost/001-init.sql')+',dst=/docker-entrypoint-initdb.d/001-init.sql,readonly',
            '--mount','type=bind,src='+str(root/'infra/selfhost/002-role.sh')+',dst=/docker-entrypoint-initdb.d/002-role.sh,readonly',
            dbref,'postgres','-c','shared_buffers=64MB','-c','max_connections=20','-c','work_mem=2MB','-c','maintenance_work_mem=32MB')
        wait_db(db);require(psql(db,"SELECT count(*) FROM np_catalog WHERE id=1")=='1','CATALOG_INIT')
        if baseline:docker('pull','--platform','linux/amd64',baseline['worker'])
        port=boot(base,base_version)
        status,body,setcookie=post(port,'login',{'name':'admin','password':password})
        cookie=setcookie.split(';',1)[0]
        require(status==200 and body.get('ok') is True and cookie.startswith('np_session='),'BASELINE_LOGIN')
        require(post(port,'register',{'name':'OTA fixture','url':'https://example.invalid/','version':'1.0.0'},cookie)[0]==200,'FIXTURE_REGISTER')
        apps=[x for x in logged(port,cookie)['apps'] if x.get('name')=='OTA fixture']
        require(len(apps)==1,'FIXTURE_APP_MISSING');app=apps[0]
        if baseline:
            docker('run','--rm','--name',worker,'--label','ccvv.ota.fixture='+tag,'--pull','never','--network',network,
                '--memory','128m','--memory-swap','128m','--cpus','0.25','--cap-drop','ALL','--security-opt','no-new-privileges:true',
                '-e','NP_STORAGE=postgres','-e','DATABASE_URL','-e','NP_MANAGED_ENABLED=true','-e','NP_PUBLIC_ORIGIN='+ORIGIN,
                '-e','NP_INSTANCE_ID='+secrets.token_hex(16),baseline['worker'],'node','services/selfhost-worker/index.mjs','once',env=env,timeout=90)
            require(app in logged(port,cookie)['apps'],'BASE_WORKER_CONTINUITY')
        report['checks']['baselineCoreAndSyntheticRegistration']='PASS';remove(core)
        port=boot(components['core'],candidate['version'])
        require(app in logged(port,cookie)['apps'],'CATALOG_CONTINUITY')
        require(post(port,'register',{'name':'rejected','url':'https://example.invalid/'},cookie,'https://wrong.invalid')[0]==403,'ORIGIN_REJECTION')
        if tuple(map(int,candidate['version'].split('-')[0].split('.')))>=(0,5,3):
            require(post(port,'register',{'name':'Identity fixture','url':'https://identity-fixture.invalid/','version':'1.0.0'},cookie)[0]==200,'IDENTITY_REGISTER')
            identity_app=next(x for x in logged(port,cookie)['apps'] if x['name']=='Identity fixture')
            require(post(port,'visibility',{'id':identity_app['id'],'visible':True},cookie)[0]==200,'IDENTITY_PUBLISH')
            def manage(data):return request(port,'/api/identity/admin',data,cookie)
            status,client,_=manage({'action':'create','appId':identity_app['id']})
            require(status==200 and client['redirectUri']=='https://identity-fixture.invalid/api/ailab/callback','IDENTITY_CLIENT')
            require(manage({'action':'grant','clientId':client['clientId'],'userId':'root','role':'member'})[0]==200,'IDENTITY_GRANT')
            verifier=secrets.token_urlsafe(32);state=secrets.token_urlsafe(32)
            challenge=base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).decode().rstrip('=')
            fields={'action':'approve','clientId':client['clientId'],'redirectUri':client['redirectUri'],'state':state,'challenge':challenge}
            class NoRedirect(urllib.request.HTTPRedirectHandler):
                def redirect_request(self,*args,**kwargs):return None
            req=urllib.request.Request('http://127.0.0.1:'+str(port)+'/api/identity/authorize',data=urllib.parse.urlencode(fields).encode(),headers={'Origin':ORIGIN,'Cookie':cookie,'Content-Type':'application/x-www-form-urlencoded'})
            try:
                urllib.request.build_opener(NoRedirect()).open(req,timeout=8)
                raise Blocked('IDENTITY_REDIRECT_MISSING')
            except urllib.error.HTTPError as e:
                require(e.code==303,'IDENTITY_AUTHORIZE')
                url=urllib.parse.urlsplit(e.headers['Location']);q=urllib.parse.parse_qs(url.query)
                require(url.scheme+'://'+url.netloc+url.path==client['redirectUri'] and q['state']==[state],'IDENTITY_CALLBACK')
                code=q['code'][0]
            credentials={'clientId':client['clientId'],'clientSecret':client['clientSecret']}
            payload={**credentials,'code':code,'verifier':verifier,'redirectUri':client['redirectUri']}
            status,tokens,_=request(port,'/api/identity/token',payload,origin=None)
            require(status==200 and tokens['profile']=={'sub':'root','name':'admin','appId':identity_app['id'],'role':'member'},'IDENTITY_EXCHANGE')
            require(request(port,'/api/identity/token',payload,origin=None)[0]==400,'IDENTITY_REPLAY')
            profile={**credentials,'accessToken':tokens['accessToken']}
            require(request(port,'/api/identity/profile',profile,origin=None)[0]==200,'IDENTITY_PROFILE')
            require(manage({'action':'revoke','clientId':client['clientId'],'userId':'root'})[0]==200,'IDENTITY_REVOKE')
            require(request(port,'/api/identity/profile',profile,origin=None)[0]==401,'IDENTITY_REVOKED')
            report['identitySmoke']='PASS'
            print('PASS: real Core/PostgreSQL identity client, grant, one-time code exchange, role isolation and revocation.')
        if tuple(map(int,candidate['version'].split('-')[0].split('.')))>=(0,5,4):
            descriptor={'format':1,'repository':'fixture/apps','tag':'v1.0.0','asset':'app.npkg','appId':'com.fixture.market','version':'1.0.0','name':'Marketplace fixture','description':'Synthetic metadata; never download','kind':'native','keyId':'fixture','sha256':'a'*64,'manifestDigest':'b'*64,'size':32,'configuration':[]}
            def market(data=None,auth=cookie,origin=ORIGIN):return request(port,'/api/marketplace',data,auth,origin)
            require(market(auth=None)[0]==403,'MARKET_AUTH')
            require(market({'action':'publish','release':descriptor,'confirmed':True},origin='https://evil.invalid')[0]==403,'MARKET_ORIGIN')
            status,row,_=market({'action':'publish','release':descriptor,'confirmed':True})
            require(status==200 and row['release']==descriptor,'MARKET_PUBLISH')
            require(market({'action':'publish','release':{**descriptor,'sha256':'c'*64},'confirmed':True})[0]==409,'MARKET_IMMUTABLE')
            status,job,_=market({'action':'begin','id':row['id'],'confirmed':True})
            require(status==200 and job['status']=='AWAITING_CONFIG' and job['operation']=='install','MARKET_JOB')
            require(market({'action':'withdraw','id':row['id']})[0]==409,'MARKET_ACTIVE_LOCK')
            require(market({'action':'cancel','id':job['id']})[0]==200,'MARKET_CANCEL')
            require(market({'action':'withdraw','id':row['id']})[0]==200,'MARKET_WITHDRAW')
            require(market({'action':'begin','id':row['id'],'confirmed':True})[0]==404,'MARKET_WITHDRAWN')
            report['marketplaceSmoke']='PASS'
            print('PASS: real Core/PostgreSQL marketplace publication, immutable version, serialized installer job and withdrawal.')
        if tuple(map(int,candidate['version'].split('-')[0].split('.')))>=(0,7,0):
            endpoint='/api/app-factory/'
            require(request(port,endpoint+'admin',cookie=cookie)[0]==503,'FACTORY_DEFAULT_DISABLED')
            priv=subprocess.run(['openssl','genpkey','-algorithm','ED25519'],check=True,capture_output=True).stdout
            pub=subprocess.run(['openssl','pkey','-pubout'],input=priv,check=True,capture_output=True).stdout.decode()
            aid='com.fixture.factory'
            profile={'format':1,'controlRepo':'fixture/control','controlRepoId':1,'controlCommit':'a'*40,
                'apps':[{'appId':aid,'slug':'factory','keyId':'fixture','repository':'fixture/source','repositoryId':2}],
                'trust':{'keys':[{'id':'fixture','publicKey':pub,'appIds':[aid]}],'runtimes':{'ailab-node22-v1':'registry.example/runtime@sha256:'+'a'*64}}}
            (factory_dir/'profile.json').write_text(json.dumps(profile))
            (factory_dir/'enabled').write_text('true\n')
            require(request(port,endpoint+'admin',origin=None)[0]==403,'FACTORY_ADMIN_AUTH')
            require(request(port,endpoint+'admin',cookie=cookie)[0]==200,'FACTORY_LEGACY_MOUNT')
            require(request(port,endpoint+'admin',{'action':'grant','userId':'root','appId':aid},cookie)[0]==200,'FACTORY_GRANT')
            verifier=secrets.token_urlsafe(32)
            challenge=base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).decode().rstrip('=')
            status,pair,_=request(port,endpoint+'device',{'challenge':challenge},origin=None)
            require(status==200,'FACTORY_DEVICE')
            require(request(port,endpoint+'exchange',{'device':pair['device'],'verifier':verifier},origin=None)[1]['status']=='PENDING','FACTORY_PENDING')
            form={'action':'approve','device':pair['device'],'code':pair['userCode']}
            req=urllib.request.Request('http://127.0.0.1:'+str(port)+endpoint+'authorize',data=urllib.parse.urlencode(form).encode(),headers={'Origin':ORIGIN,'Cookie':cookie,'Content-Type':'application/x-www-form-urlencoded'})
            with urllib.request.urlopen(req,timeout=8) as response:require(response.status==200,'FACTORY_AUTHORIZE')
            status,session,_=request(port,endpoint+'exchange',{'device':pair['device'],'verifier':verifier},origin=None)
            require(status==200 and session['status']=='AUTHORIZED','FACTORY_EXCHANGE')
            def device_call(op):
                req=urllib.request.Request('http://127.0.0.1:'+str(port)+endpoint+op,data=b'{}',headers={'Authorization':'Bearer '+session['accessToken'],'Content-Type':'application/json'})
                try:
                    with urllib.request.urlopen(req,timeout=8) as response:return response.status,json.load(response)
                except urllib.error.HTTPError as e:return e.code,json.load(e)
            require(device_call('profile')[1]['apps']==profile['apps'],'FACTORY_PROFILE')
            require(request(port,endpoint+'exchange',{'device':pair['device'],'verifier':verifier},origin=None)[0]==401,'FACTORY_REPLAY')
            require(request(port,endpoint+'admin',{'action':'revoke','userId':'root','appId':aid},cookie)[0]==200,'FACTORY_REVOKE')
            require(device_call('profile')[0]==401,'FACTORY_REVOKED')
            (factory_dir/'enabled').unlink()
            require(request(port,endpoint+'admin',cookie=cookie)[0]==503,'FACTORY_DISABLED_AGAIN')
            report['factoryGatewaySmoke']='PASS'
            print('PASS: real Core/PostgreSQL App Factory device login, grant and revocation via preexisting read-only mount; provider not configured.')
        report['checks']['candidateCoreSessionAndCatalog']='PASS'
        docker('run','--rm','--name',worker,'--label','ccvv.ota.fixture='+tag,'--pull','never','--network',network,
            '--memory','128m','--memory-swap','128m','--cpus','0.25','--cap-drop','ALL','--security-opt','no-new-privileges:true',
            '-e','NP_STORAGE=postgres','-e','DATABASE_URL','-e','NP_MANAGED_ENABLED=true','-e','NP_PUBLIC_ORIGIN='+ORIGIN,
            '-e','NP_INSTANCE_ID='+secrets.token_hex(16),components['worker'],'node','services/selfhost-worker/index.mjs','once',env=env,timeout=90)
        report['checks']['candidateWorkerOnceNoHostSocket']='PASS'
        require(app in logged(port,cookie)['apps'],'WORKER_CATALOG_CONTINUITY')
        report['coreSample']=sample(core,components['core']);report['databaseSample']=sample(db,dbref)
        require(report['coreSample']['memoryLimitBytes']==384*1024**2 and report['databaseSample']['memoryLimitBytes']==256*1024**2,'MEMORY_LIMITS')
        require(bool(report['coreSample']['memoryUsage']) and bool(report['databaseSample']['memoryUsage']),'RESOURCE_SAMPLE')
        backup=docker('exec',db,'pg_dump','-U','postgres','-d','next_platform','-Fc')
        require(backup.startswith(b'PGDMP'),'BACKUP_FORMAT')
        run(restored,'--pull','never','--network',network,'--memory','256m','--memory-swap','256m','--cpus','0.65',
            '-e','POSTGRES_DB=next_platform','-e','POSTGRES_USER=postgres','-e','POSTGRES_PASSWORD',dbref)
        wait_db(restored)
        docker('exec','-i',restored,'pg_restore','-U','postgres','-d','next_platform','--exit-on-error','--no-owner','--no-acl',data=backup)
        for query in ('SELECT catalog::text FROM np_catalog WHERE id=1','SELECT count(*) FROM np_catalog_audit'):
            require(psql(db,query)==psql(restored,query),'RESTORED_DATA_MISMATCH')
        report['checks']['syntheticCatalogRestoreSeparateDatabaseInstance']='PASS'
        report['backupSha256']=hashlib.sha256(backup).hexdigest();remove(restored);remove(core)
        port=boot(base,base_version)
        require(app in logged(port,cookie)['apps'],'DIRECT_ROLLBACK_CATALOG')
        report['checks']['directCoreRollbackSessionAndCatalog']='PASS';remove(core)
        report['status']='PASS'
    except (Blocked,OSError,ValueError,KeyError,TypeError,subprocess.SubprocessError) as e:
        report['error']=str(e) if isinstance(e,Blocked) else type(e).__name__
    finally:
        # Exact disposable names only; never use prune or touch host deployment state.
        for name in list(reversed(created)):
            try:remove(name)
            except (Blocked,OSError,subprocess.SubprocessError):report['status']='BLOCKED';report['cleanupError']='CONTAINER_CLEANUP'
        if net_created:
            try:docker('network','rm',network)
            except (Blocked,OSError,subprocess.SubprocessError):report['status']='BLOCKED';report['cleanupError']='NETWORK_CLEANUP'
        shutil.rmtree(factory_root)
        out.write_text(json.dumps(report,sort_keys=True,indent=2)+'\n')
        print(json.dumps({'status':report['status'],'checks':report['checks'],'error':report.get('error'),'cleanupError':report.get('cleanupError')},sort_keys=True))
    return 0 if report['status']=='PASS' else 1
if __name__=='__main__':sys.exit(main())
