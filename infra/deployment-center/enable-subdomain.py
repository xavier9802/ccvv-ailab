#!/usr/bin/env python3
"""Configure a distinct management host on the existing Traefik HTTPS entrypoint.
No Compose edits, gateway restart, port publication, or production app update.
"""
import argparse,base64,http.client,ipaddress,json,os,re,socket,ssl,subprocess,sys,time
from pathlib import Path
from urllib.parse import urlsplit
from install import UP,CONF,SERVICE,need,run,read,atomic,state,owned

GATE='next-platform-ingress'
ROUTE='deployment-center.yml'
BACK=CONF/'gateway-backup'
DNS=re.compile(r'(?=.{1,253}\Z)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+\Z')
def compose(root,cfg,*args):
    cmd=['docker','compose','--project-directory',str(root),'--env-file',str(root/'.env'),'-f',str(root/'compose.yaml')]
    if cfg.get('databaseOverlay'):cmd+=['-f',str(root/'compose.database.yaml')]
    return run(*cmd,'--profile','*',*args).stdout
def live_gateway(root,cfg):
    ids=compose(root,cfg,'ps','-q','gateway').decode().splitlines()
    need(len(ids)==1 and re.fullmatch('[a-f0-9]{12,64}',ids[0]),'GATEWAY_NOT_RUNNING')
    obj=json.loads(run('docker','inspect',ids[0]).stdout)[0];labels=obj['Config']['Labels']
    need(obj['State']['Running'] and labels.get('com.docker.compose.service')=='gateway' and Path(labels.get('com.docker.compose.project.working_dir','')).resolve()==root,'GATEWAY_IDENTITY')
    need(any(x.get('Source')==str(root/'runtime/routes') and x.get('Destination')=='/routes' and x.get('RW') is False for x in obj['Mounts']),'GATEWAY_ROUTE_MOUNT')
    cmd=obj['Config']['Cmd']
    need('--providers.file.directory=/routes' in cmd and '--entrypoints.websecure.address=:443' in cmd and not any(x.lower().startswith(('--providers.docker','--providers.http','--entrypoints.websecure.forwardedheaders.insecure','--entrypoints.websecure.forwardedheaders.trustedips','--entrypoints.websecure.proxyprotocol')) for x in cmd),'GATEWAY_UNSUPPORTED_PROVIDER')
    net=obj['NetworkSettings']['Networks'].get(GATE);need(bool(net),'GATEWAY_NETWORK')
    bridge=ipaddress.IPv4Address(net['Gateway']);peer=ipaddress.IPv4Address(net['IPAddress'])
    need(bridge.is_private and peer.is_private and not bridge.is_loopback and not peer.is_loopback and bridge!=peer,'GATEWAY_PRIVATE_IP')
    return str(bridge),str(peer),cmd
def source_ranges(raw):
    nets=[]
    for item in raw:
        n=ipaddress.ip_network(item,strict=True)
        need(n.prefixlen>=(24 if n.version==4 else 64) and not n.is_multicast and not n.is_unspecified,'ADMIN_CIDR_TOO_BROAD')
        nets.append(str(n))
    need(bool(nets) and len(nets)<=32,'ADMIN_CIDR_REQUIRED')
    return sorted(set(nets))
def make_route(host,platform,bridge,cidrs,resolver='le'):
    tls={'certResolver':resolver} if resolver else {}
    link='Host(\x60'+platform+'\x60) && (Path(\x60/deploy\x60) || PathPrefix(\x60/deploy/\x60))'
    return {'http':{'routers':{
        'ailab-deploy-link':{'rule':link,'priority':100000,'entryPoints':['websecure'],'tls':{},'middlewares':['ailab-deploy-link'],'service':'noop@internal'},
        'ailab-deploy-ui':{'rule':'Host(\x60'+host+'\x60)','priority':100000,'entryPoints':['websecure'],'tls':tls,'middlewares':['ailab-deploy-admin','ailab-deploy-no-cookie'],'service':'ailab-deploy-ui'}
    },'middlewares':{
        'ailab-deploy-link':{'redirectRegex':{'regex':'^https://'+re.escape(platform)+r'(?::443)?/deploy(?:[/?].*)?$','replacement':'https://'+host+'/','permanent':False}},
        'ailab-deploy-admin':{'ipAllowList':{'sourceRange':cidrs}},
        'ailab-deploy-no-cookie':{'headers':{'customRequestHeaders':{'Cookie':''},'customResponseHeaders':{'Set-Cookie':''}}}
    },'services':{'ailab-deploy-ui':{'loadBalancer':{'passHostHeader':True,'servers':[{'url':'http://'+bridge+':8788'}]}}}}}
def probe(host,path,headers=None,body=None,method='GET'):
    ctx=ssl.create_default_context()
    with socket.create_connection(('127.0.0.1',443),timeout=5) as sock:
        with ctx.wrap_socket(sock,server_hostname=host) as conn:
            fields={'Host':host,'Connection':'close',**(headers or {})}
            raw=(method+' '+path+' HTTP/1.1\r\n'+''.join(k+': '+v+'\r\n' for k,v in fields.items())+'\r\n').encode()
            conn.sendall(raw+(body or b''));r=http.client.HTTPResponse(conn);r.begin()
            return r.status,dict(r.getheaders()),r.read(1024*1024+1)
def wait_probe(host,path,expected,attempts=60,**kwargs):
    for _ in range(attempts):
        try:
            r=probe(host,path,**kwargs)
            if r[0] in expected:return r
        except (OSError,ValueError,http.client.HTTPException):pass
        time.sleep(2)
    raise RuntimeError('GATEWAY_TLS_OR_ROUTE_HEALTH_FAILED')
def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('--hostname',required=True,help='dedicated DNS hostname on existing server')
    p.add_argument('--admin-cidr',action='append',default=[])
    p.add_argument('--apply',action='store_true')
    p.add_argument('--refresh-peer',action='store_true')
    args=p.parse_args();need(os.geteuid()==0,'ROOT_REQUIRED')
    cfg=json.loads(read(UP/'config.json',32768));old=state();root=Path(cfg['project']).resolve()
    origin=urlsplit(cfg['origin']);platform=origin.hostname;host=args.hostname
    need(origin.scheme=='https' and platform and DNS.fullmatch(platform) and not origin.port and not origin.username and not origin.password and not origin.path and not origin.query and not origin.fragment,'PUBLIC_ORIGIN_INVALID')
    need(DNS.fullmatch(host) and host!=platform,'DISTINCT_HOSTNAME_REQUIRED')
    env=(root/'.env').read_text()
    need([s.split('=',1)[1] for s in env.splitlines() if s.startswith('NP_PUBLIC_ORIGIN=')]==[cfg['origin']],'PUBLIC_ORIGIN_MISMATCH')
    need(run('systemctl','is-active','--quiet',SERVICE,check=False).returncode==0,'DEPLOYMENT_CENTER_NOT_ACTIVE')
    service_env=CONF/'service.env';prior=read(service_env,32768)
    need(b'AILAB_DEPLOY_ORIGIN=' not in prior,'STANDALONE_TLS_CONFLICT')
    routes=root/'runtime/routes';route=routes/ROUTE
    need(routes.is_dir() and not routes.is_symlink(),'ROUTE_DIRECTORY_INVALID')
    bridge,peer,cmd=live_gateway(root,cfg)
    resolver='le'
    need(any(x.startswith('--certificatesresolvers.le.acme.') for x in cmd),'ACME_RESOLVER_REQUIRED')
    # For peer refresh preserve the exact reviewed hostname and allowlist.
    if args.refresh_peer:
        need(args.apply and BACK.is_dir() and owned(route),'REFRESH_REQUIRES_INSTALLED_GATEWAY')
        existing=json.loads(read(route,32768));cidrs=source_ranges(existing['http']['middlewares']['ailab-deploy-admin']['ipAllowList']['sourceRange'])
        oldbridge=existing['http']['services']['ailab-deploy-ui']['loadBalancer']['servers'][0]['url'].split('/')[2].split(':')[0]
        need(existing==make_route(host,platform,oldbridge,cidrs,resolver),'ROUTE_DRIFT')
    else:
        cidrs=source_ranges(args.admin_cidr)
        need(not BACK.exists() and not BACK.is_symlink() and not route.exists() and not route.is_symlink() and b'AILAB_DEPLOY_PROXY_' not in prior,'GATEWAY_ALREADY_CONFIGURED')
        # Existing managed app routes are JSON-in-YAML. Do not follow symlinks
        # or permit a hostname/priority collision with another router.
        for f in routes.iterdir():
            if f.suffix not in ('.yml','.yaml','.json'):continue
            need(f.is_file() and not f.is_symlink() and f.stat().st_size<=1024*1024,'UNSAFE_ROUTE_FILE')
            obj=json.loads(f.read_bytes());need(isinstance(obj,dict),'ROUTE_FORMAT')
            for proto in ('http','tcp','udp'):
                for name,r in obj.get(proto,{}).get('routers',{}).items():
                    rule=r.get('rule','')
                    need(not name.startswith('ailab-deploy-') and host not in rule and '/deploy' not in rule and 'HostRegexp' not in rule and 'HostSNIRegexp' not in rule and int(r.get('priority',0))<100000,'ROUTE_CONFLICT')
    wait_probe(platform,'/',{200,302,303,307,308,401,403},attempts=5)
    # DNS must already exist; never modify DNS or expose another public port.
    records=socket.getaddrinfo(host,443,type=socket.SOCK_STREAM)
    need(bool(records),'DNS_NOT_CONFIGURED')
    print(json.dumps({'status':'GATEWAY_PRECHECK_PASS','url':'https://'+host+'/','platform':cfg['origin'],'gatewayRecreateRequired':False,'apply':args.apply}))
    if not args.apply:return
    need(state()==old,'UPDATER_STATE_CHANGED')
    if not args.refresh_peer:
        BACK.mkdir(mode=0o700);atomic(BACK/'service.env',prior,0o600)
    previous_route=read(route,32768) if args.refresh_peer else None
    lines=[s for s in prior.decode().splitlines() if not s.startswith('AILAB_DEPLOY_PROXY_')]
    lines+=['AILAB_DEPLOY_PROXY_ORIGIN=https://'+host,'AILAB_DEPLOY_PROXY_LISTEN='+bridge+':8788','AILAB_DEPLOY_PROXY_PEER='+peer]
    try:
        atomic(service_env,('\n'.join(lines)+'\n').encode(),0o600);run('systemctl','restart',SERVICE)
        atomic(route,(json.dumps(make_route(host,platform,bridge,cidrs,resolver),indent=2)+'\n').encode(),0o644)
        status,headers,_=wait_probe(platform,'/deploy/',{302,307})
        need(headers.get('Location')=='https://'+host+'/','DEPLOY_REDIRECT_MISMATCH')
        status,_,_=wait_probe(host,'/',{401,403},attempts=90)
        token=read(CONF/'admin-token',256).strip()
        import urllib.request
        auth='Basic '+base64.b64encode(b'admin:'+token).decode()
        with urllib.request.urlopen(urllib.request.Request('http://127.0.0.1:8787/api/status',headers={'Authorization':auth}),timeout=5) as resp:
            need(json.load(resp)['version']==old['version'],'EMERGENCY_STATUS')
        wait_probe(platform,'/',{200,302,303,307,308,401,403},attempts=5)
        need(state()==old,'UPDATER_STATE_CHANGED')
        print(json.dumps({'status':'GATEWAY_CONFIGURED','url':'https://'+host+'/','gatewayProbe':status,'loopback':'http://127.0.0.1:8787/','gatewayRecreated':False,'coreRecreated':False,'adminNetworkBrowserAcceptanceRequired':True}))
    except Exception:
        if previous_route is None:route.unlink(missing_ok=True)
        else:atomic(route,previous_route,0o644)
        atomic(service_env,prior,0o600);run('systemctl','restart',SERVICE,check=False)
        if not args.refresh_peer:
            (BACK/'service.env').unlink(missing_ok=True);BACK.rmdir()
        raise
if __name__=='__main__':
    try:main()
    except (RuntimeError,OSError,ValueError,KeyError,subprocess.SubprocessError) as e:
        print(json.dumps({'status':'BLOCKED','error':str(e) if isinstance(e,RuntimeError) and re.fullmatch(r'[A-Z0-9_]+',str(e)) else type(e).__name__}),file=sys.stderr);sys.exit(1)
