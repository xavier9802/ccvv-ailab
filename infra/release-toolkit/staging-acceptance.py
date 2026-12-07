#!/usr/bin/env python3
"""Signed OTA acceptance against immutable images, on an empty disposable CI VM only."""
import argparse, base64, hashlib, hmac, http.client, http.server, json, os, re, secrets, shutil, socket, ssl, subprocess, sys, tempfile, threading, time, urllib.request
from pathlib import Path

SOURCE='e467d6057d529b8187a968455c12e1117e348262'
CANDIDATE_SHA='b9964297e231f97b874140e682bf840761b236d1800895904462e06870217830'
BASE_CORE='ghcr.io/xavier9802/ccvv-ailab-core@sha256:026116806495589735d7d7ccee0509296680208b51cdd17dabfdb8e5c7c50b2a'
BASE_WORKER='ghcr.io/xavier9802/ccvv-ailab-worker@sha256:6cc55e88c9e9dabbf2065c685a0fb2a2ac72be4d4eef842f64ce4d5d16e329c0'
ORIGIN='https://localhost'
FEED='https://localhost:18443/stable.json'
HOME=Path('/var/lib/ailab-updater')
def need(ok,code):
    if not ok:raise RuntimeError(code)
def run(*args,env=None,data=None,timeout=180):
    r=subprocess.run(args,input=data,capture_output=True,env=env,timeout=timeout)
    if r.returncode:raise RuntimeError('COMMAND_FAILED_'+Path(args[0]).name.upper())
    return r.stdout
def sha(raw):return hashlib.sha256(raw).hexdigest()
def wait(fn,code,seconds=180):
    end=time.monotonic()+seconds
    while time.monotonic()<end:
        try:
            value=fn()
            if value:return value
        except (RuntimeError,OSError,ValueError,KeyError):pass
        time.sleep(2)
    raise RuntimeError(code)
def request(path,data=None,cookie=None,origin=ORIGIN):
    headers={'Origin':origin,'Accept':'application/json'}
    if data is not None:headers['Content-Type']='application/json'
    if cookie:headers['Cookie']=cookie
    req=urllib.request.Request(ORIGIN+path,headers=headers,data=json.dumps(data).encode() if data is not None else None)
    try:
        with urllib.request.urlopen(req,timeout=8) as r:return r.status,json.load(r),r.headers.get('Set-Cookie','')
    except urllib.error.HTTPError as e:return e.code,json.load(e),''
class UnixHTTP(http.client.HTTPConnection):
    def __init__(self,path):super().__init__('localhost',timeout=20);self.path=str(path)
    def connect(self):
        self.sock=socket.socket(socket.AF_UNIX,socket.SOCK_STREAM);self.sock.settimeout(20);self.sock.connect(self.path)
def main():
    p=argparse.ArgumentParser();p.add_argument('--source',required=True);p.add_argument('--candidate',required=True);p.add_argument('--output',required=True);a=p.parse_args()
    need(os.geteuid()==0 and os.environ.get('GITHUB_ACTIONS')=='true' and os.environ.get('RUNNER_ENVIRONMENT')=='github-hosted' and os.environ.get('GITHUB_REPOSITORY')=='xavier9802/ccvv-ailab','DISPOSABLE_RUNNER_ONLY')
    source=Path(a.source).resolve();raw=Path(a.candidate).read_bytes();c=json.loads(raw)
    need(sha(raw)==CANDIDATE_SHA and c['sourceCommit']==SOURCE and c['version']=='0.5.0' and c['run']=='47869810759-1','CANDIDATE_IDENTITY')
    need(run('git','-c','safe.directory='+str(source),'-C',str(source),'rev-parse','HEAD').decode().strip()==SOURCE,'SOURCE_IDENTITY')
    need(not HOME.exists() and not run('docker','ps','-aq','--filter','label=com.docker.compose.project=next-platform').strip() and not run('docker','volume','ls','-q','--filter','label=com.docker.compose.project=next-platform').strip() and 'next-platform-ingress' not in run('docker','network','ls','--format','{{.Name}}').decode().splitlines(),'EXISTING_HOST_STATE')
    out=Path(a.output);out.parent.mkdir(parents=True,exist_ok=True)
    report={'format':1,'candidateSha256':CANDIDATE_SHA,'sourceCommit':SOURCE,'candidateRun':c['run'],'components':c['components'],'baseline':{'core':BASE_CORE,'worker':BASE_WORKER},'status':'BLOCKED','checks':{},'scope':'real isolated signed online OTA via Unix IPC and local TLS Traefik; not production TLS, 2GB whole host, real V5 app install or legal review'}
    root=Path(tempfile.mkdtemp(prefix='ailab-accept-'));root.chmod(0o755);compose_ready=False;feedserver=None;ipcserver=None;home_created=False
    sys.path.insert(0,str(source/'infra/updater'))
    import agent
    try:
        for ref in [BASE_CORE,BASE_WORKER,*c['components'].values(),'postgres:16-bookworm','traefik:v3.6']:
            run('docker','pull','--platform','linux/amd64',ref,timeout=600)
        def resolve(tag):
            d=json.loads(run('docker','image','inspect',tag))[0]
            need(d['Os']=='linux' and d['Architecture']=='amd64' and len(d['RepoDigests'])>=1,'BASE_IMAGE_IDENTITY')
            return d['RepoDigests'][0]
        pg=resolve('postgres:16-bookworm');traefik=resolve('traefik:v3.6');report['fixtureImages']={'postgres':pg,'traefik':traefik}
        for d in ['runtime/installer/incoming','runtime/routes','runtime/policy','runtime/release-app','runtime/updater-ipc','infra/selfhost','tls']:
            (root/d).mkdir(parents=True,exist_ok=True)
        for f in ['001-init.sql','002-role.sh']:shutil.copy2(source/'infra/selfhost'/f,root/'infra/selfhost'/f)
        # Use stock candidate compose except loopback port binding and local trusted TLS (no ACME).
        compose=(source/'compose.yaml').read_text()
        for line in ['      - --certificatesresolvers.le.acme.email=${NP_ACME_EMAIL:?required}\n','      - --certificatesresolvers.le.acme.storage=/certs/acme.json\n','      - --certificatesresolvers.le.acme.httpchallenge.entrypoint=web\n']:
            need(line in compose,'COMPOSE_TEMPLATE_CHANGED');compose=compose.replace(line,'')
        need("    ports: ['80:80', '443:443']" in compose,'COMPOSE_PORTS')
        compose=compose.replace("    ports: ['80:80', '443:443']","    ports: ['127.0.0.1:443:443']").replace('      - ./runtime/routes:/routes:ro\n      - certdata:/certs','      - ./runtime/routes:/routes:ro\n      - ./tls:/fixture-tls:ro\n      - certdata:/certs')
        (root/'compose.yaml').write_text(compose)
        cert=root/'tls/cert.pem';key=root/'tls/key.pem'
        run('openssl','req','-x509','-newkey','rsa:2048','-nodes','-keyout',str(key),'-out',str(cert),'-days','1','-subj','/CN=localhost','-addext','subjectAltName=DNS:localhost','-addext','basicConstraints=critical,CA:TRUE')
        os.environ['SSL_CERT_FILE']=str(cert)
        route={'http':{'routers':{'fixture':{'rule':'Host(\u0060localhost\u0060)','entryPoints':['websecure'],'service':'core','tls':{}}},'services':{'core':{'loadBalancer':{'servers':[{'url':'http://core:3000'}]}}}},'tls':{'certificates':[{'certFile':'/fixture-tls/cert.pem','keyFile':'/fixture-tls/key.pem'}]}}
        (root/'runtime/routes/core.yml').write_text(json.dumps(route))
        (root/'runtime/policy/approved.json').write_text('[]')
        password=secrets.token_hex(24);salt=secrets.token_hex(16)
        pw=salt+':'+hashlib.scrypt(password.encode(),salt=salt.encode(),n=16384,r=8,p=1,dklen=64,maxmem=64*1024**2).hex()
        vals={'NP_CORE_IMAGE':BASE_CORE,'NP_WORKER_IMAGE':BASE_WORKER,'NP_POSTGRES_IMAGE':pg,'NP_TRAEFIK_IMAGE':traefik,'NP_PG_ADMIN_PASSWORD':secrets.token_hex(24),'NP_DB_PASSWORD':secrets.token_hex(24),'NP_ADMIN_PASSWORD_HASH':pw,'NP_SESSION_SECRET':secrets.token_hex(48),'NP_PUBLIC_ORIGIN':ORIGIN,'NP_INSTANCE_ID':secrets.token_hex(16),'NP_MANAGED_ENABLED':'true','NP_UPDATE_ENABLED':'true','NP_INSTALLER_ENABLED':'false'}
        (root/'.env').write_text(''.join(k+'='+v+'\n' for k,v in vals.items()));(root/'.env').chmod(0o600)
        cfg={'project':str(root),'origin':ORIGIN,'feed':FEED,'keyId':'acceptance-fixture','channel':'stable','repositories':{'core':[BASE_CORE.split('@')[0]],'worker':[BASE_WORKER.split('@')[0]]},'databaseOverlay':False,'feedMode':'by-source'}
        HOME.mkdir(mode=0o700);home_created=True;(HOME/'backups').mkdir(mode=0o700)
        agent.dump(HOME/'config.json',cfg);agent.dump(HOME/'state.json',{'version':'0.4.0-alpha.5','sequence':5,'highest':5,'coreImage':BASE_CORE,'history':[]})
        signing=root/'fixture-signing.pem';pub=HOME/'release-public.pem'
        run('openssl','genpkey','-algorithm','ED25519','-out',str(signing));run('openssl','pkey','-in',str(signing),'-pubout','-out',str(pub))
        signing.chmod(0o600);pub.chmod(0o600)
        ipc=root/'runtime/updater-ipc';os.chown(ipc,0,1000);ipc.chmod(0o750);token=secrets.token_bytes(32);(ipc/'token').write_bytes(token);os.chown(ipc/'token',0,1000);(ipc/'token').chmod(0o440)
        engine=agent.Engine(HOME,cfg);host=engine.host
        ipcserver=agent.UnixServer(str(ipc/'agent.sock'),agent.Handler);ipcserver.engine=engine;ipcserver.token=token;ipcserver.nonces={};ipcserver.nlock=threading.Lock();os.chown(ipc/'agent.sock',0,1000);(ipc/'agent.sock').chmod(0o660)
        threading.Thread(target=ipcserver.serve_forever,daemon=True).start()
        envelope={}
        class Feed(http.server.BaseHTTPRequestHandler):
            def log_message(self,*args):pass
            def do_GET(self):
                if self.path!='/stable/from-5.json':self.send_error(404);return
                data=json.dumps(envelope).encode();self.send_response(200);self.send_header('Content-Type','application/json');self.send_header('Content-Length',str(len(data)));self.end_headers();self.wfile.write(data)
        feedserver=http.server.ThreadingHTTPServer(('127.0.0.1',18443),Feed)
        context=ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER);context.load_cert_chain(cert,key);feedserver.socket=context.wrap_socket(feedserver.socket,server_side=True)
        threading.Thread(target=feedserver.serve_forever,daemon=True).start()
        def signed(seq):
            now=int(time.time());m={'format':1,'product':'ccvv-ailab','version':'0.5.0','sequence':seq,'fromSequence':5,'channel':'stable','issuedAt':now-1,'expiresAt':now+3600,'components':c['components'],'migrations':[],'notes':'isolated test only','rollbackCompatible':True}
            raw=json.dumps(m).encode();f=root/'msg';f.write_bytes(raw)
            return {'keyId':cfg['keyId'],'payload':base64.b64encode(raw).decode(),'signature':base64.b64encode(run('openssl','pkeyutl','-sign','-inkey',str(signing),'-rawin','-in',str(f))).decode()}
        def ipc_call(op,valid=True,**kwargs):
            body=json.dumps({'op':op,'actor':'acceptance-fixture',**kwargs}).encode();ts=str(int(time.time()));nonce=secrets.token_hex(16);sig=hmac.new(token,(ts+'\n'+nonce+'\n').encode()+body,hashlib.sha256).hexdigest()
            client=UnixHTTP(ipc/'agent.sock')
            try:
                client.request('POST','/request',body,{'X-Time':ts,'X-Nonce':nonce,'X-Signature':sig if valid else '0'*64,'Content-Type':'application/json'})
                r=client.getresponse();return r.status,json.loads(r.read())
            finally:client.close()
        def state_done():
            code,state=ipc_call('status')
            need(code==200,'IPC_STATUS')
            return state if state.get('job',{}).get('status')!='RUNNING' else None
        def start_upgrade(seq):
            envelope.clear();envelope.update(signed(seq));status,plan=ipc_call('check')
            need(status==200 and plan['offline'] is False and plan['release']['sequence']==seq,'SIGNED_ONLINE_CHECK')
            need(ipc_call('apply',digest=plan['digest'])[0]==200,'IPC_APPLY')
            state=wait(state_done,'JOB_TIMEOUT',600)
            if state['job']['status']!='SUCCEEDED':
                report['jobFailure']={'status':state['job']['status'],'error':state['job'].get('error'),'step':state['job'].get('step')}
                raise RuntimeError('SIGNED_UPGRADE_FAILED')
            need(state['version']=='0.5.0' and state['sequence']==seq and state['highest']==seq,'STATE_SEQUENCE')
            return state
        compose_ready=True;host.compose('up','-d','--no-build','--pull','never','db','core','gateway','worker',timeout=240)
        def ready(version):
            return request('/api/ready')[1]=={'status':'ready'} and request('/api/health')[1].get('version')==version
        wait(lambda:ready('0.4.0-alpha.5'),'BASELINE_HTTPS')
        need(ipc_call('status',valid=False)==(409,{'error':'AUTH_INVALID'}),'IPC_BAD_HMAC')
        status,body,header=request('/api/platform',{'action':'login','input':{'name':'admin','password':password}})
        cookie=header.split(';',1)[0];need(status==200 and body.get('ok') and cookie.startswith('np_session='),'LOGIN')
        need(request('/api/platform',{'action':'register','input':{'name':'signed OTA fixture','url':'https://example.invalid/','version':'1.0.0'}},cookie)[0]==200,'REGISTER')
        def app():
            return [x for x in request('/api/platform',cookie=cookie)[1]['apps'] if x.get('name')=='signed OTA fixture']
        before=app();need(len(before)==1,'FIXTURE_APP')
        report['checks']['baselineHttpsLoginCatalogAndIpc']='PASS'
        envelope.update(signed(6));envelope['signature']=base64.b64encode(bytes(64)).decode()
        need(ipc_call('check')==(409,{'error':'SIGNATURE_INVALID'}),'TAMPER_REJECTION')
        report['checks']['invalidSignatureAndIpcHmacRejected']='PASS'
        start=time.monotonic();state=start_upgrade(6);report['upgradeSeconds']=round(time.monotonic()-start,2)
        need(ready('0.5.0') and before==app(),'UPGRADE_CATALOG')
        need(host.running('worker'),'WORKER_RUNNING')
        for s in ['core','worker']:
            cid=host.compose('ps','-q',s).decode().strip();d=json.loads(host.run(['docker','inspect',cid]))[0]
            need(d['Image']==host.image(c['components'][s]) and not d['State']['OOMKilled'] and d['RestartCount']==0,'FINAL_IMAGE_HEALTH')
        report['checks']['signedOnlineUpgradeExactCoreWorkerAndSession']='PASS'
        backup=HOME/'backups'/state['previous']['backup']
        meta=json.loads((backup/'metadata.json').read_text())
        need(all(sha((backup/n).read_bytes())==h for n,h in meta['sha256'].items()),'BACKUP_HASH')
        need((backup/'platform.dump').read_bytes().startswith(b'PGDMP'),'BACKUP_ARCHIVE')
        report['checks']['realAgentBackupArchiveAndChecksums']='PASS'
        need(ipc_call('rollback')[0]==200,'ROLLBACK_QUEUE')
        state=wait(state_done,'ROLLBACK_TIMEOUT',600)
        need(state['job']['status']=='SUCCEEDED' and state['version']=='0.4.0-alpha.5' and state['sequence']==5 and state['highest']==6 and ready('0.4.0-alpha.5') and app()==before,'ROLLBACK_STATE')
        need(ipc_call('check')==(409,{'error':'RELEASE_SEQUENCE'}),'REPLAY_REJECTION')
        report['checks']['signedAgentProgramRollbackAndReplayGuard']='PASS'
        start_upgrade(7)
        # Only a synthetic V5 catalog contract marker: exercises actual host guard,
        # not evidence that a real V5 package has been installed.
        q="UPDATE np_catalog SET catalog=jsonb_set(catalog::jsonb,'{apps,0,installer}', '{\"packageFormat\":3}'::jsonb,true) WHERE id=1"
        host.compose('exec','-T','db','psql','-X','-U','postgres','-d','next_platform','-v','ON_ERROR_STOP=1','-c',q)
        need(ipc_call('rollback')==(409,{'error':'NATIVE_V5_ROLLBACK_REQUIRES_OPERATOR'}),'V5_ROLLBACK_GUARD')
        report['checks']['syntheticV5CatalogGuardThroughRealAgent']='PASS'
        report['checks']['trustedLocalTlsAndOrigin']='PASS' if request('/api/platform',{'action':'register','input':{'name':'bad','url':'https://example.invalid/'}},cookie,'https://wrong.invalid')[0]==403 else 'FAIL'
        need(report['checks']['trustedLocalTlsAndOrigin']=='PASS','ORIGIN_GUARD')
        report['status']='PASS'
    except Exception as e:
        report['error']=str(e) if isinstance(e,RuntimeError) else type(e).__name__
    finally:
        if feedserver:feedserver.shutdown();feedserver.server_close()
        if ipcserver:ipcserver.shutdown();ipcserver.server_close()
        if compose_ready:
            try:host.compose('down','--volumes','--remove-orphans',timeout=180)
            except Exception:report['status']='BLOCKED';report['cleanupError']='FIXTURE_COMPOSE_CLEANUP'
        if home_created:shutil.rmtree(HOME)
        shutil.rmtree(root)
        out.write_text(json.dumps(report,sort_keys=True,indent=2)+'\n')
        print(json.dumps({'status':report['status'],'checks':report['checks'],'error':report.get('error'),'jobFailure':report.get('jobFailure')},sort_keys=True))
    return 0 if report['status']=='PASS' else 1
if __name__=='__main__':sys.exit(main())
