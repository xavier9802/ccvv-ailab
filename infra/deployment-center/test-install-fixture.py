#!/usr/bin/env python3
"""Actual standalone systemd installation and IPC smoke on a disposable hosted runner only."""
import base64, hashlib, http.client, json, os, secrets, shutil, socket, stat, subprocess, sys, tempfile, time, urllib.request, urllib.error
from pathlib import Path
def need(v,c):
    if not v:raise RuntimeError(c)
def run(*args,check=True,timeout=150):
    r=subprocess.run(args,capture_output=True,timeout=timeout)
    if check and r.returncode:
        # Only fixed fixture commands; never emit token or credential files.
        raise RuntimeError('FIXTURE_COMMAND_'+Path(args[0]).name.upper()+'_'+str(r.returncode))
    return r
def write(p,b,mode=0o600):
    p.write_bytes(b);p.chmod(mode)
def gateway_fixture(project,package,auth,version,legacy):
    # Actual disposable Traefik with a locally trusted synthetic certificate.
    platform='fixture.invalid';host='deploy.fixture.invalid'
    trust=Path('/usr/local/share/ca-certificates/ailab-deploy-fixture.crt')
    hosts=Path('/etc/hosts');original_hosts=hosts.read_bytes()
    need(not trust.exists(),'FIXTURE_CA_EXISTS')
    need(run('docker','network','inspect','next-platform-ingress',check=False).returncode!=0,'FIXTURE_NETWORK_EXISTS')
    routes=project/'runtime/routes';routes.mkdir();tls=project/'tls';tls.mkdir()
    cert=tls/'cert.pem';key=tls/'key.pem'
    run('openssl','req','-x509','-newkey','rsa:2048','-nodes','-keyout',str(key),'-out',str(cert),'-subj','/CN='+platform,'-addext','subjectAltName=DNS:'+platform+',DNS:'+host,'-addext','basicConstraints=critical,CA:TRUE','-days','1')
    (project/'.env').write_text('NP_PUBLIC_ORIGIN=https://'+platform+'\n');(project/'.env').chmod(0o600)
    (project/'compose.yaml').write_text("""name: next-platform
services:
  core:
    image: nginx:alpine
    networks: [ingress]
  gateway:
    image: traefik:v3.6
    command:
      - --providers.file.directory=/routes
      - --providers.file.watch=true
      - --entrypoints.web.address=:80
      - --entrypoints.websecure.address=:443
      - --certificatesresolvers.le.acme.email=fixture@example.invalid
      - --certificatesresolvers.le.acme.storage=/fixture-tls/acme.json
      - --certificatesresolvers.le.acme.caserver=https://127.0.0.1:9/directory
      - --certificatesresolvers.le.acme.httpchallenge.entrypoint=web
    ports: ['80:80', '443:443']
    volumes:
      - ./runtime/routes:/routes:ro
      - ./tls:/fixture-tls
    networks: [ingress]
networks:
  ingress:
    name: next-platform-ingress
""")
    route={'http':{'routers':{'platform-core':{'rule':'Host(\x60'+platform+'\x60)','entryPoints':['websecure'],'priority':1,'service':'platform-core','tls':{}}},'services':{'platform-core':{'loadBalancer':{'servers':[{'url':'http://core:80'}]}}}},'tls':{'certificates':[{'certFile':'/fixture-tls/cert.pem','keyFile':'/fixture-tls/key.pem'}]}}
    (routes/'core.yml').write_text(json.dumps(route))
    import importlib.util
    sys.path.insert(0,str(package))
    spec=importlib.util.spec_from_file_location('subdomain',package/'enable-subdomain.py');m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
    compose=('docker','compose','--project-directory',str(project),'--env-file',str(project/'.env'),'-f',str(project/'compose.yaml'))
    try:
        shutil.copyfile(cert,trust);run('update-ca-certificates')
        hosts.write_bytes(original_hosts+b'\n127.0.0.1 '+host.encode()+b'\n')
        run(*compose,'pull',timeout=180);run(*compose,'up','-d',timeout=120)
        m.wait_probe(platform,'/',{200})
        cfg=json.loads(Path('/var/lib/ailab-updater/config.json').read_text());bridge,peer,_=m.live_gateway(project,cfg)
        prior=run(*compose,'ps','-q','gateway').stdout
        args=('python3',str(package/'enable-subdomain.py'),'--hostname',host)
        r=run(*args,timeout=120,check=False);need(r.returncode==0,'GATEWAY_PRECHECK_'+r.stderr.decode().strip()[:180])
        r=run(*args,'--apply',timeout=240,check=False);need(r.returncode==0,'GATEWAY_APPLY_'+r.stderr.decode().strip()[:180])
        need(run(*compose,'ps','-q','gateway').stdout==prior,'GATEWAY_RECREATED')
        code,headers,_=m.probe(platform,'/deploy/');need(code in (302,307) and headers.get('Location')=='https://'+host+'/','REDIRECT')
        token=Path('/etc/ailab-deployment-center/admin-token').read_text().strip()
        def login():
            body=json.dumps({'username':'admin','password':token}).encode()
            status,headers,_=m.probe(host,'/api/login',{'Origin':'https://'+host,'X-AILAB-Deploy':'1','Content-Type':'application/json','Content-Length':str(len(body))},body,'POST')
            need(status==200,'PUBLIC_LOGIN')
            cookie=headers['Set-Cookie'];need(cookie.startswith('__Host-ailab-deploy=') and 'Secure' in cookie and 'HttpOnly' in cookie and 'SameSite=Strict' in cookie,'SECURE_COOKIE')
            return {'Cookie':cookie.split(';',1)[0]}
        need(m.probe(host,'/api/status',headers={'Authorization':auth})[0]==401,'PUBLIC_BASIC_REJECTED')
        status,_,body=m.probe(host,'/');need(status==200 and b'id="login"' in body,'LOGIN_UI')
        session=login()
        code,_,body=m.probe(host,'/api/status',headers=session);need(code==200 and json.loads(body)==version,'PROXY_REAL_AUTH_STATUS')
        need(m.probe(host,'/app.js',headers=session)[0]==200,'PROXY_UI')
        need(m.probe(host,'/api/status')[0]==401,'PROXY_AUTH_REQUIRED')
        need(m.probe(host,'/api/check/ota',headers={**session,'Origin':'https://'+platform,'X-AILAB-Deploy':'1','Content-Type':'application/json','Content-Length':'2'},body=b'{}',method='POST')[0]==403,'SHARED_ORIGIN_DENIED')
        with socket.create_connection((bridge,8788),timeout=5) as sock:
            sock.sendall(('GET /api/status HTTP/1.1\r\nHost: '+host+'\r\nX-Forwarded-Proto: https\r\nAuthorization: '+auth+'\r\nConnection: close\r\n\r\n').encode())
            resp=http.client.HTTPResponse(sock);resp.begin();need(resp.status==403,'DIRECT_BACKEND_DENIED')
        run(*compose,'stop','core')
        code,_,body=m.probe(host,'/api/status',headers=session);need(code==200 and json.loads(body)==version,'CORE_DOWN_INDEPENDENT')
        need(m.probe(platform,'/deploy/')[0] in (302,307),'CORE_DOWN_ENTRY')
        saved=(routes/m.ROUTE).read_bytes()
        m.atomic(routes/m.ROUTE,(json.dumps(m.make_route(host,platform,bridge,['192.0.2.1/32']))+'\n').encode(),0o644)
        m.wait_probe(host,'/api/status',{403},headers=session)
        m.atomic(routes/m.ROUTE,saved,0o644)
        m.wait_probe(host,'/api/status',{200},headers=session)
        status,_,_=m.probe(host,'/api/logout',headers={**session,'Origin':'https://'+host,'X-AILAB-Deploy':'1','Content-Type':'application/json','Content-Length':'2'},body=b'{}',method='POST')
        need(status==200 and m.probe(host,'/api/status',headers=session)[0]==401,'PUBLIC_LOGOUT')
        # Reproduce the previously shipped gateway and actual old Go binary,
        # then exercise the supported binary and access-route upgrade.
        run(*compose,'start','core')
        m.atomic(routes/m.ROUTE,(json.dumps(m.legacy_route(host,platform,bridge,['127.0.0.1/32',bridge+'/32']))+'\n').encode(),0o644)
        run('systemctl','stop','ailab-deployment-center.service')
        binary=Path('/usr/local/bin/ailab-deployment-center')
        m.atomic(binary,legacy.read_bytes(),0o755)
        run('systemctl','start','ailab-deployment-center.service')
        m.wait_probe(host,'/api/status',{200},headers={'Authorization':auth})
        # Old binary must not allow the new public route setup.
        r=run(*args,'--update-access','--apply',timeout=90,check=False)
        need(r.returncode!=0,'OLD_BINARY_PUBLIC_ACCESS_BLOCKED')
        trustfile=Path('/var/lib/ailab-updater/direct-trusted-root.jsonl')
        before_trust=trustfile.read_bytes()
        old_agent=Path('/usr/local/lib/ailab-updater/agent.py').read_bytes()
        updater_pid=run('systemctl','show','ailab-updater.service','--property=MainPID','--value').stdout
        r=run('python3',str(package/'install.py'),'--upgrade',timeout=90,check=False);need(r.returncode==0,'UPGRADE_PRECHECK_'+r.stderr.decode().strip()[:180])
        r=run('python3',str(package/'install.py'),'--upgrade','--install',timeout=90,check=False);need(r.returncode==0,'UPGRADE_'+r.stderr.decode().strip()[:180])
        need(Path('/etc/ailab-deployment-center/admin-token').read_text().strip()==token and trustfile.read_bytes()==before_trust and Path('/usr/local/lib/ailab-updater/agent.py').read_bytes()==old_agent,'UPGRADE_STATE_PRESERVED')
        need(run('systemctl','show','ailab-updater.service','--property=MainPID','--value').stdout==updater_pid,'UPDATER_RESTARTED')
        r=run(*args,'--update-access','--apply',timeout=240,check=False);need(r.returncode==0,'ACCESS_UPGRADE_'+r.stderr.decode().strip()[:180])
        session=login();need(m.probe(host,'/api/status',headers=session)[0]==200,'UPGRADED_PUBLIC_LOGIN')
        need(run(*compose,'ps','-q','gateway').stdout==prior,'GATEWAY_RECREATED')
        # Real gateway must discard spoofed client IP headers. Requests with
        # distinct fake IPs from the same client still share a login limit.
        for i in range(5):
            bad=json.dumps({'username':'admin','password':'invalid'}).encode()
            code,_,_=m.probe(host,'/api/login',{'Origin':'https://'+host,'X-AILAB-Deploy':'1','Content-Type':'application/json','Content-Length':str(len(bad)),'X-Forwarded-For':'203.0.113.'+str(i+1)},bad,'POST')
            need(code==401,'GATEWAY_WRONG_PASSWORD')
        good=json.dumps({'username':'admin','password':token}).encode()
        code,_,_=m.probe(host,'/api/login',{'Origin':'https://'+host,'X-AILAB-Deploy':'1','Content-Type':'application/json','Content-Length':str(len(good)),'X-Forwarded-For':'203.0.113.200'},good,'POST')
        need(code==429,'GATEWAY_SPOOFED_IP_RATE_LIMIT')
        need(m.probe(host,'/api/status',headers=session)[0]==200,'ACTIVE_SESSION_UNAFFECTED_BY_LOGIN_LIMIT')
        print('PASS: old gateway and binary upgraded; original password, agent, trust and updater PID preserved; public login without CIDR and forwarded-IP spoof rejection.')
        print('PASS: distinct HTTPS management hostname, actual Traefik hot reload without recreation, isolated authenticated API, peer pinning, optional administrator allowlist and Core stopped independence (local fixture TLS; not public ACME).')
    finally:
        run(*compose,'down','--remove-orphans',check=False,timeout=120)
        hosts.write_bytes(original_hosts);trust.unlink(missing_ok=True);run('update-ca-certificates','--fresh',check=False)
def main():
    need(os.geteuid()==0 and os.environ.get('GITHUB_ACTIONS')=='true' and os.environ.get('RUNNER_ENVIRONMENT')=='github-hosted' and os.environ.get('GITHUB_REPOSITORY')=='xavier9802/ccvv-ailab','DISPOSABLE_RUNNER_ONLY')
    up=Path('/var/lib/ailab-updater');code=Path('/usr/local/lib/ailab-updater');unit=Path('/etc/systemd/system/ailab-updater.service')
    deploy=Path('/etc/systemd/system/ailab-deployment-center.service');binary=Path('/usr/local/bin/ailab-deployment-center');conf=Path('/etc/ailab-deployment-center')
    need(not any(p.exists() or p.is_symlink() for p in (up,code,unit,deploy,binary,conf)),'EXISTING_HOST_STATE')
    project=Path(tempfile.mkdtemp(prefix='ailab-deploy-fixture-',dir='/opt'));project.chmod(0o755)
    source=Path(sys.argv[1]).resolve();package=project/'package';shutil.copytree(source,package)
    ipc=project/'runtime/updater-ipc';ipc.mkdir(parents=True);ipc.chmod(0o750);os.chown(ipc,0,1000)
    token=ipc/'token';write(token,secrets.token_bytes(32),0o440);os.chown(token,0,1000)
    version={'version':'0.5.0','sequence':6,'highest':6,'coreImage':'ghcr.io/xavier9802/ccvv-ailab-core@sha256:'+'a'*64,'history':[]}
    before=json.dumps(version).encode()
    cfg={'project':str(project),'origin':'https://fixture.invalid','feed':'https://fixture.invalid/stable.json','keyId':'fixture','channel':'stable','repositories':{'core':['ghcr.io/xavier9802/ccvv-ailab-core'],'worker':['ghcr.io/xavier9802/ccvv-ailab-worker']},'databaseOverlay':False}
    try:
        up.mkdir(mode=0o700);(up/'backups').mkdir(mode=0o700);code.mkdir(mode=0o755)
        write(up/'state.json',before);write(up/'config.json',json.dumps(cfg).encode())
        write(code/'agent.py',(package/'agent.py').read_bytes(),0o644)
        write(unit,b'[Unit]\nDescription=Disposable updater fixture\n[Service]\nType=simple\nUser=root\nExecStart=/usr/bin/python3 /usr/local/lib/ailab-updater/agent.py --home /var/lib/ailab-updater\n',0o644)
        run('systemctl','daemon-reload');run('systemctl','start','ailab-updater.service')
        for _ in range(20):
            if (ipc/'agent.sock').exists():break
            time.sleep(.25)
        need((ipc/'agent.sock').exists(),'AGENT_SOCKET')
        r=run('python3',str(package/'install.py'),timeout=90,check=False)
        need(r.returncode==0,'INSTALL_PRECHECK_'+r.stderr.decode().strip()[:180])
        r=run('python3',str(package/'install.py'),'--install',timeout=240,check=False)
        need(r.returncode==0,'INSTALL_'+r.stderr.decode().strip()[:180])
        need((up/'state.json').read_bytes()==before,'STATE_CHANGED')
        need(run('systemctl','is-active','ailab-deployment-center.service').stdout.strip()==b'active','SERVICE_ACTIVE')
        identity=run('systemctl','show','ailab-deployment-center.service','--property=User','--value').stdout.strip()
        need(identity==b'ailab-deploy','NON_ROOT_SERVICE')
        pw=(conf/'admin-token').read_text().strip();auth='Basic '+base64.b64encode(('admin:'+pw).encode()).decode()
        def req(path,method='GET',body=None,headers=None):
            request=urllib.request.Request('http://127.0.0.1:8787'+path,data=body,headers=headers or {},method=method)
            try:
                with urllib.request.urlopen(request,timeout=5) as r:return r.status,r.read()
            except urllib.error.HTTPError as e:return e.code,e.read()
        need(req('/api/status')[0]==401,'UNAUTHORIZED_STATUS')
        status,raw=req('/api/status',headers={'Authorization':auth});need(status==200 and json.loads(raw)==version,'REAL_IPC_STATUS')
        need(req('/api/check/ota','POST',b'{}',{'Authorization':auth,'Content-Type':'application/json','Origin':'https://wrong.invalid','X-AILAB-Deploy':'1'})[0]==403,'CSRF_REJECTION')
        need(req('/api/check/zip','POST',b'not a zip',{'Authorization':auth,'Content-Type':'application/zip','Origin':'http://127.0.0.1:8787','X-AILAB-Deploy':'1'})[0]==400,'INVALID_ZIP')
        need(req('/',headers={'Authorization':auth})[0]==200 and req('/app.js',headers={'Authorization':auth})[0]==200,'WEB_UI_ASSETS')
        gateway_fixture(project,package,auth,version,Path(sys.argv[2]).resolve())
        need((up/'state.json').read_bytes()==before,'STATE_CHANGED_AFTER_GATEWAY')
        print('PASS: actual systemd bootstrap, independent non-root HTTP UI, real Unix HMAC updater status with no Core process, unauthorized/CSRF/invalid ZIP rejection, exact old state preserved.')
    finally:
        run('systemctl','disable','--now','ailab-deployment-center.service',check=False)
        run('systemctl','stop','ailab-updater.service',check=False)
        for p in (deploy,binary,unit):p.unlink(missing_ok=True)
        for p in (conf,up,code,project):
            if p.exists():shutil.rmtree(p)
        run('systemctl','daemon-reload',check=False)
if __name__=='__main__':main()
