#!/usr/bin/env python3
"""Actual standalone systemd installation and IPC smoke on a disposable hosted runner only."""
import base64, hashlib, http.client, json, os, secrets, shutil, stat, subprocess, sys, tempfile, time, urllib.request, urllib.error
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
        print('PASS: actual systemd bootstrap, independent non-root HTTP UI, real Unix HMAC updater status with no Core process, unauthorized/CSRF/invalid ZIP rejection, exact old state preserved.')
    finally:
        run('systemctl','disable','--now','ailab-deployment-center.service',check=False)
        run('systemctl','stop','ailab-updater.service',check=False)
        for p in (deploy,binary,unit):p.unlink(missing_ok=True)
        for p in (conf,up,code,project):
            if p.exists():shutil.rmtree(p)
        run('systemctl','daemon-reload',check=False)
if __name__=='__main__':main()
