#!/usr/bin/env python3
"""One-time same-host HTTPS gateway integration, with fail-closed peer pinning.
Run only on an operator-authorized AILAB host after install.py.
"""
import argparse,copy,hashlib,ipaddress,json,os,re,socket,ssl,stat,subprocess,sys,time,http.client,base64
from pathlib import Path
from urllib.parse import urlsplit
from install import UP,CONF,SERVICE,need,run,read,atomic,state,owned

GATE='next-platform-ingress'
BACK=CONF/'gateway-backup'
PORT=8443
PRIVATE_PORT=8788
ROUTE='deployment-center.yml'
def compose(root,cfg,*args,timeout=120):
    cmd=['docker','compose','--project-directory',str(root),'--env-file',str(root/'.env'),'-f',str(root/'compose.yaml')]
    if cfg.get('databaseOverlay'):cmd+=['-f',str(root/'compose.database.yaml')]
    return run(*cmd,'--profile','*',*args,timeout=timeout).stdout
def live_gateway(root,cfg):
    ids=compose(root,cfg,'ps','-q','gateway').decode().splitlines()
    need(len(ids)==1 and re.fullmatch('[a-f0-9]{12,64}',ids[0]),'GATEWAY_NOT_RUNNING')
    obj=json.loads(run('docker','inspect',ids[0]).stdout)[0]
    need(obj['State']['Running'] and obj['Config']['Labels'].get('com.docker.compose.service')=='gateway','GATEWAY_IDENTITY')
    need(Path(obj['Config']['Labels'].get('com.docker.compose.project.working_dir','')).resolve()==root,'GATEWAY_PROJECT')
    need(any(x.get('Source')==str(root/'runtime/routes') and x.get('Destination')=='/routes' and x.get('RW') is False for x in obj['Mounts']),'GATEWAY_ROUTE_MOUNT')
    net=obj['NetworkSettings']['Networks'].get(GATE);need(bool(net),'GATEWAY_NETWORK')
    bridge=ipaddress.IPv4Address(net['Gateway']);peer=ipaddress.IPv4Address(net['IPAddress'])
    need(bridge.is_private and peer.is_private and not bridge.is_loopback and not peer.is_loopback and bridge!=peer,'GATEWAY_PRIVATE_IP')
    return str(bridge),str(peer)
def source_ranges(raw):
    nets=[]
    for item in raw:
        n=ipaddress.ip_network(item,strict=True)
        need(n.prefixlen>=(24 if n.version==4 else 64) and not n.is_multicast and not n.is_unspecified,'ADMIN_CIDR_TOO_BROAD')
        nets.append(str(n))
    need(bool(nets) and len(nets)<=32,'ADMIN_CIDR_REQUIRED')
    return sorted(set(nets))
def make_route(host,bridge,cidrs):
    # On :443, only a redirect. The actual auth and API use :8443, a different
    # browser origin; no cookies or CORS access from the platform's apps.
    path='(Path(\x60/deploy\x60) || PathPrefix(\x60/deploy/\x60))'
    rule='Host(\x60'+host+'\x60) && '+path
    router={'rule':rule,'priority':100000,'tls':{}}
    redirect={'redirectRegex':{'regex':'^https://'+re.escape(host)+r'(?::443)?/deploy(?:[/?].*)?$','replacement':'https://'+host+':8443/deploy/','permanent':False}}
    slash={'redirectRegex':{'regex':'^https://'+re.escape(host)+r':8443/deploy(?:\?.*)?$','replacement':'https://'+host+':8443/deploy/','permanent':False}}
    return {'http':{'routers':{
        'ailab-deploy-link':dict(router,entryPoints=['websecure'],middlewares=['ailab-deploy-link'],service='noop@internal'),
        'ailab-deploy-slash':{'rule':'Host(\x60'+host+'\x60) && Path(\x60/deploy\x60)','entryPoints':['deployment'],'priority':100001,'tls':{},'middlewares':['ailab-deploy-admin','ailab-deploy-slash'],'service':'noop@internal'},
        'ailab-deploy-ui':dict(router,entryPoints=['deployment'],middlewares=['ailab-deploy-admin','ailab-deploy-strip','ailab-deploy-no-cookie'],service='ailab-deploy-ui')
        },'middlewares':{
        'ailab-deploy-link':redirect,'ailab-deploy-slash':slash,
        'ailab-deploy-admin':{'ipAllowList':{'sourceRange':cidrs}},
        'ailab-deploy-strip':{'stripPrefix':{'prefixes':['/deploy']}},
        'ailab-deploy-no-cookie':{'headers':{'customRequestHeaders':{'Cookie':''},'customResponseHeaders':{'Set-Cookie':''}}},
        },'services':{'ailab-deploy-ui':{'loadBalancer':{'passHostHeader':True,'servers':[{'url':'http://'+bridge+':8788'}]}}}}}
def modify_compose(raw):
    text=raw.decode()
    a='      - --entrypoints.websecure.address=:443\n'
    b="    ports: ['80:80', '443:443']"
    need(text.count(a)==1 and text.count(b)==1 and '--entrypoints.deployment.' not in text and '8443:8443' not in text,'UNSUPPORTED_GATEWAY_COMPOSE')
    # Keep previous implicit web/websecure behavior; only new explicit
    # deployment routers use the extra entrypoint.
    return text.replace(a,a+'      - --entrypoints.web.asdefault=true\n      - --entrypoints.websecure.asdefault=true\n      - --entrypoints.deployment.address=:8443\n').replace(b,"    ports: ['80:80', '443:443', '8443:8443']").encode()
def config_check(before,after):
    x=copy.deepcopy(before);y=copy.deepcopy(after)
    a=x['services']['gateway'];b=y['services']['gateway']
    cmd=b.pop('command');old=a.pop('command')
    need([v for v in cmd if v not in ['--entrypoints.web.asdefault=true','--entrypoints.websecure.asdefault=true','--entrypoints.deployment.address=:8443']]==old and len(cmd)==len(old)+3,'UNEXPECTED_GATEWAY_COMMAND')
    ports=b.pop('ports');oldports=a.pop('ports')
    new=[p for p in ports if p not in oldports]
    need(len(new)==1 and int(new[0]['target'])==8443 and str(new[0]['published'])=='8443' and new[0].get('protocol','tcp')=='tcp' and len(ports)==len(oldports)+1,'UNEXPECTED_GATEWAY_PORT')
    need(x==y,'UNEXPECTED_COMPOSE_CHANGE')
def probe(host,port,path,headers=None,body=None,method='GET',ca=None):
    # Connect to the local published port but validate the original SNI/cert.
    ctx=ssl.create_default_context(cafile=ca)
    with socket.create_connection(('127.0.0.1',port),timeout=5) as sock:
        with ctx.wrap_socket(sock,server_hostname=host) as conn:
            fields={'Host':host+(':'+str(port) if port!=443 else ''),'Connection':'close',**(headers or {})}
            raw=(method+' '+path+' HTTP/1.1\r\n'+''.join(k+': '+v+'\r\n' for k,v in fields.items())+'\r\n').encode()
            conn.sendall(raw+(body or b''));r=http.client.HTTPResponse(conn);r.begin()
            return r.status,dict(r.getheaders()),r.read(1024*1024+1)
def wait_probe(host,port,path,expected,**kwargs):
    for _ in range(35):
        try:
            r=probe(host,port,path,**kwargs)
            if r[0] in expected:return r
        except (OSError,ValueError,http.client.HTTPException):pass
        time.sleep(1)
    raise RuntimeError('GATEWAY_HEALTH_FAILED')
def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('--admin-cidr',action='append',default=[],help='trusted administrator/VPN network, repeatable')
    p.add_argument('--apply',action='store_true')
    p.add_argument('--refresh-peer',action='store_true',help='repair pinned bridge peer after authorized gateway recreation')
    args=p.parse_args()
    need(os.geteuid()==0,'ROOT_REQUIRED')
    cfg=json.loads(read(UP/'config.json',32768));old=state();root=Path(cfg['project']).resolve()
    # Config's origin and .env must agree, no untrusted request-provided hostname.
    u=urlsplit(cfg['origin']);host=u.hostname
    need(u.scheme=='https' and host and re.fullmatch(r'[a-z0-9](?:[a-z0-9.-]{0,251}[a-z0-9])?',host) and '.' in host and not u.port and not u.username and not u.password and not u.path and not u.query and not u.fragment,'PUBLIC_ORIGIN_INVALID')
    envpath=root/'.env';env=read(envpath,1024*1024).decode()
    need([s.split('=',1)[1] for s in env.splitlines() if s.startswith('NP_PUBLIC_ORIGIN=')]==[cfg['origin']],'PUBLIC_ORIGIN_MISMATCH')
    need(run('systemctl','is-active','--quiet',SERVICE,check=False).returncode==0,'DEPLOYMENT_CENTER_NOT_ACTIVE')
    service_env=CONF/'service.env';prior_env=read(service_env,32768)
    need(b'AILAB_DEPLOY_ORIGIN=' not in prior_env,'STANDALONE_TLS_CONFLICT')
    composepath=root/'compose.yaml';route=root/'runtime/routes'/ROUTE
    bridge,peer=live_gateway(root,cfg)
    def proxy_env(old_bytes,bridge,peer):
        lines=[s for s in old_bytes.decode().splitlines() if not s.startswith('AILAB_DEPLOY_PROXY_')]
        lines+=['AILAB_DEPLOY_PROXY_ORIGIN=https://'+host+':8443','AILAB_DEPLOY_PROXY_LISTEN='+bridge+':8788','AILAB_DEPLOY_PROXY_PEER='+peer]
        return ('\n'.join(lines)+'\n').encode()
    if args.refresh_peer:
        need(args.apply and BACK.is_dir() and owned(route) and owned(composepath),'REFRESH_REQUIRES_INSTALLED_GATEWAY')
        current=json.loads(read(route,32768));cidrs=current['http']['middlewares']['ailab-deploy-admin']['ipAllowList']['sourceRange']
        need(current==make_route(host,current['http']['services']['ailab-deploy-ui']['loadBalancer']['servers'][0]['url'].split('/')[2].split(':')[0],source_ranges(cidrs)),'ROUTE_DRIFT')
        need(state()==old,'UPDATER_STATE_CHANGED')
        atomic(service_env,proxy_env(prior_env,bridge,peer),0o600)
        atomic(route,(json.dumps(make_route(host,bridge,cidrs),indent=2)+'\n').encode(),0o644)
        run('systemctl','restart',SERVICE)
        print(json.dumps({'status':'PEER_REFRESHED','url':cfg['origin']+':8443/deploy/'}));return
    cidrs=source_ranges(args.admin_cidr)
    need(not BACK.exists() and not BACK.is_symlink() and not route.exists() and not route.is_symlink(),'GATEWAY_ALREADY_CONFIGURED')
    need(b'AILAB_DEPLOY_PROXY_' not in prior_env,'PROXY_CONFIG_CONFLICT')
    original=read(composepath,1024*1024);patched=modify_compose(original)
    before=json.loads(compose(root,cfg,'config','--format','json'))
    # Verify gateway actually uses the expected provider and no alternate TLS/forwarded-header trust.
    command=before['services']['gateway']['command']
    need('--providers.file.directory=/routes' in command and not any(x.lower().startswith(('--providers.docker','--providers.http','--entrypoints.deployment','--entrypoints.websecure.forwardedheaders.insecure','--entrypoints.web.forwardedheaders.insecure')) for x in command),'GATEWAY_UNSUPPORTED_PROVIDER')
    # Existing route files are generated JSON-in-YAML; reject unknown formats or
    # conflicts rather than silently altering an operator's customized routing.
    for f in (root/'runtime/routes').iterdir():
        if f.suffix not in ('.yml','.yaml','.json'):continue
        raw=read(f,1024*1024)
        obj=json.loads(raw);need(isinstance(obj,dict),'ROUTE_FORMAT')
        for proto in ('http','tcp','udp'):
            for name,r in obj.get(proto,{}).get('routers',{}).items():
                need(not name.startswith('ailab-deploy-') and 'deployment' not in r.get('entryPoints',[]) and '/deploy' not in r.get('rule',''),'ROUTE_CONFLICT')
                need(int(r.get('priority',0))<100000,'ROUTE_PRIORITY_CONFLICT')
    # Verify existing trusted TLS before touching gateway; no cert extraction.
    wait_probe(host,443,'/',{200,302,303,307,308,401,403})
    with socket.socket() as s:
        try:s.bind(('0.0.0.0',PORT))
        except OSError:raise RuntimeError('DEPLOYMENT_PORT_IN_USE')
    print(json.dumps({'status':'GATEWAY_PRECHECK_PASS','entry':cfg['origin']+'/deploy/','management':cfg['origin']+':8443/deploy/','gatewayRecreateRequired':True,'apply':args.apply}))
    if not args.apply:return
    need(state()==old,'UPDATER_STATE_CHANGED')
    BACK.mkdir(mode=0o700)
    atomic(BACK/'compose.yaml',original,0o600);atomic(BACK/'service.env',prior_env,0o600)
    changed=False;recreated=False
    try:
        atomic(composepath,patched,0o644);changed=True
        after=json.loads(compose(root,cfg,'config','--format','json'));config_check(before,after)
        # Recreate only gateway and preserve the running immutable image. No pull.
        need(state()==old,'UPDATER_STATE_CHANGED')
        recreated=True
        compose(root,cfg,'up','-d','--no-deps','--pull','never','gateway',timeout=180)
        bridge,peer=live_gateway(root,cfg)
        atomic(service_env,proxy_env(prior_env,bridge,peer),0o600);run('systemctl','restart',SERVICE)
        atomic(route,(json.dumps(make_route(host,bridge,cidrs),indent=2)+'\n').encode(),0o644)
        status,headers,_=wait_probe(host,443,'/deploy/',{302,307})
        need(headers.get('Location')==cfg['origin']+':8443/deploy/','DEPLOY_REDIRECT_MISMATCH')
        wait_probe(host,443,'/',{200,302,303,307,308,401,403})
        status,_,_=wait_probe(host,8443,'/deploy/',{401,403})
        # A host outside the approved CIDR is expected to receive 403.
        # Full browser/auth probe from permitted admin network remains required.
        need(probe(host,8443,'/')[0]==404,'MANAGEMENT_ORIGIN_PLATFORM_EXPOSED')
        # Emergency listener must survive independently.
        token=read(CONF/'admin-token',256).strip()
        import urllib.request
        auth='Basic '+base64.b64encode(b'admin:'+token).decode()
        with urllib.request.urlopen(urllib.request.Request('http://127.0.0.1:8787/api/status',headers={'Authorization':auth}),timeout=5) as resp:
            need(json.load(resp)['version']==old['version'],'EMERGENCY_STATUS')
        need(state()==old,'UPDATER_STATE_CHANGED')
        print(json.dumps({'status':'GATEWAY_CONFIGURED','entry':cfg['origin']+'/deploy/','management':cfg['origin']+':8443/deploy/','managementProbe':status,'loopback':'http://127.0.0.1:8787/','coreRecreated':False,'gatewayRecreated':True}))
    except Exception:
        route.unlink(missing_ok=True)
        atomic(service_env,prior_env,0o600);run('systemctl','restart',SERVICE,check=False)
        if changed:atomic(composepath,original,0o644)
        if recreated:
            compose(root,cfg,'up','-d','--no-deps','--pull','never','gateway',timeout=180)
            wait_probe(host,443,'/',{200,302,303,307,308,401,403})
        raise
if __name__=='__main__':
    try:main()
    except (RuntimeError,OSError,ValueError,KeyError,subprocess.SubprocessError) as e:
        print(json.dumps({'status':'BLOCKED','error':str(e) if isinstance(e,RuntimeError) and re.fullmatch(r'[A-Z0-9_]+',str(e)) else type(e).__name__}),file=sys.stderr);sys.exit(1)
