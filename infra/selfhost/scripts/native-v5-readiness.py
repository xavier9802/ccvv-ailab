#!/usr/bin/env python3
"""Read-only V5 activation gate on the actual host. No policy, Compose or service changes."""
import argparse, hashlib, json, os, re, shutil, stat, subprocess, sys
from pathlib import Path

HEX = re.compile(r"^[a-f0-9]{64}$")
REF = re.compile(r"^[a-z0-9./_-]+@sha256:[a-f0-9]{64}$")
ACTIVE = {"UPLOADING","AWAITING_CONFIG","QUEUED","RUNNING","NEEDS_ATTENTION"}

def protected(path):
    st=path.lstat()
    return stat.S_ISREG(st.st_mode) and st.st_uid==0 and not st.st_mode&0o022 and not path.is_symlink()

def digest(p):
    return hashlib.sha256(p.read_bytes()).hexdigest()

def validate_state(state, catalog, policy, expected_version, expected_core, expected_worker, actual_core, actual_worker):
    checks={}
    checks["target_version"]=state.get("version")==expected_version
    checks["sequence_monotonic"]=type(state.get("sequence")) is int and type(state.get("highest")) is int and 0<=state["sequence"]<=state["highest"]
    checks["ota_idle"]=(state.get("job") or {}).get("status") not in ACTIVE
    checks["installer_idle"]=(catalog.get("installerJob") or {}).get("status") not in ACTIVE and not any(j.get("status") in ACTIVE for j in catalog.get("jobs",[]))
    checks["core_digest"]=state.get("coreImage")==expected_core==actual_core and bool(REF.fullmatch(expected_core))
    checks["worker_digest"]=expected_worker==actual_worker and bool(REF.fullmatch(expected_worker))
    checks["trusted_runtime"]=bool(REF.fullmatch(policy.get("runtimes",{}).get("ailab-node22-v1","")))
    checks["publisher_policy"]=isinstance(policy.get("keys"),list) and bool(policy["keys"])
    return checks

def main():
    p=argparse.ArgumentParser()
    p.add_argument("--project",default="/opt/next-platform")
    p.add_argument("--version",required=True)
    p.add_argument("--core",required=True)
    p.add_argument("--worker",required=True)
    p.add_argument("--agent-sha256",required=True)
    p.add_argument("--database",action="store_true")
    a=p.parse_args()
    if os.geteuid()!=0 or not HEX.fullmatch(a.agent_sha256) or not REF.fullmatch(a.core) or not REF.fullmatch(a.worker) or not re.fullmatch(r"0\.5\.\d+(?:-alpha\.\d+)?",a.version):
        raise ValueError("ROOT_OR_EXPECTED_IDENTITY_REQUIRED")
    root=Path(a.project).resolve(); home=Path("/var/lib/ailab-updater")
    cfgpath=home/"config.json"; statepath=home/"state.json"; policy_path=root/"runtime/policy/installer-trust.json"; agent=Path("/usr/local/lib/ailab-updater/agent.py")
    if not all(protected(x) for x in [cfgpath,statepath,policy_path,agent,root/".env",root/"compose.yaml"]):
        raise ValueError("ROOT_OWNED_FILES_REQUIRED")
    cfg=json.loads(cfgpath.read_text()); state=json.loads(statepath.read_text()); policy=json.loads(policy_path.read_text())
    if Path(cfg["project"]).resolve()!=root: raise ValueError("PROJECT_MISMATCH")
    compose=["docker","compose","--project-directory",str(root),"--env-file",str(root/".env"),"-f",str(root/"compose.yaml")]
    if cfg.get("databaseOverlay"):
        overlay=root/"compose.database.yaml"
        if not protected(overlay): raise ValueError("OVERLAY_UNSAFE")
        compose+=["-f",str(overlay)]
    compose+=["--profile","*"]
    env={"PATH":"/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin","HOME":"/root","DOCKER_HOST":"unix:///var/run/docker.sock","LANG":"C.UTF-8"}
    def run(args):
        r=subprocess.run(args,cwd=root,env=env,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,timeout=30,check=True)
        return r.stdout.decode().strip()
    def inspect(service):
        ids=run(compose+["ps","-q","--status","running",service]).splitlines()
        if len(ids)!=1: raise ValueError("SERVICE_NOT_RUNNING_"+service.upper())
        return json.loads(run(["docker","inspect",ids[0]]))[0]
    def actual_ref(info,expected):
        image=json.loads(run(["docker","image","inspect",info["Image"]]))[0]
        if image.get("Architecture")!="amd64" or image.get("Os")!="linux" or expected not in image.get("RepoDigests",[]): return ""
        return expected
    catalog=json.loads(run(compose+["exec","-T","db","psql","-X","-U","postgres","-d","next_platform","-At","-v","ON_ERROR_STOP=1","-c","SELECT catalog::text FROM np_catalog WHERE id=1"]))
    core=inspect("core"); worker=inspect("installer"); db=inspect("db")
    checks=validate_state(state,catalog,policy,a.version,a.core,a.worker,actual_ref(core,a.core),actual_ref(worker,a.worker))
    checks["agent_digest"]=digest(agent)==a.agent_sha256
    checks["agent_active"]=run(["systemctl","is-active","ailab-updater.service"])=="active"
    checks["core_healthy"]=core.get("State",{}).get("Health",{}).get("Status")=="healthy"
    checks["db_healthy"]=db.get("State",{}).get("Health",{}).get("Status")=="healthy"
    checks["legacy_worker_inactive"]=not run(compose+["ps","-q","--status","running","worker"])
    checks["core_has_no_docker_socket"]=not any(m.get("Source")=="/var/run/docker.sock" or m.get("Destination")=="/var/run/docker.sock" for m in core.get("Mounts",[]))
    checks["installer_host_root"]=any(m.get("Destination")=="/installer" and m.get("Source")==str(root/"runtime/installer") and m.get("RW") is True for m in worker.get("Mounts",[]))
    checks["maintenance_clear"]=not (root/"runtime/updater-ipc/maintenance").exists()
    checks["disk_reserve"]=all(shutil.disk_usage(x).free>=5*1024**3 for x in [root,home,run(["docker","info","--format","{{.DockerRootDir}}"])])
    # A mount created after the private bind of /installer is not visible in that worker.
    # Compare the device identity in both namespaces for every prepared app volume.
    mounts=root/"runtime/installer/app-storage"
    volumes=list(mounts.iterdir()) if mounts.is_dir() else []
    checks["storage_mount_visibility"]=True
    for volume in volumes:
        if not HEX.fullmatch(volume.name) or not volume.is_dir() or volume.is_symlink() or volume.stat().st_dev==mounts.stat().st_dev:
            checks["storage_mount_visibility"]=False; break
        device=run(compose+["exec","-T","installer","stat","-c","%d","/installer/app-storage/"+volume.name])
        if device!=str(volume.stat().st_dev):
            checks["storage_mount_visibility"]=False; break
    if a.database:
        checks["database_overlay"]=cfg.get("databaseOverlay") is True
        checks["database_network"]=any(n=="next-platform-appdata" for n in db.get("NetworkSettings",{}).get("Networks",{}))
        checks["database_admin_mount"]=any(m.get("Destination")=="/run/ailab-db-admin/url" and m.get("RW") is False for m in worker.get("Mounts",[]))
        q="SELECT count(*) FROM pg_database d CROSS JOIN LATERAL aclexplode(COALESCE(d.datacl,acldefault('d',d.datdba))) a WHERE d.datallowconn AND a.grantee=0 AND a.privilege_type='CONNECT'"
        checks["database_public_connect_revoked"]=run(compose+["exec","-T","db","psql","-X","-U","postgres","-d","postgres","-At","-v","ON_ERROR_STOP=1","-c",q])=="0"
    # Do not output env, policy, credentials, catalog, application paths or database contents.
    result={"status":"PASS" if all(checks.values()) else "BLOCKED","checks":checks,"policyEnabled":policy.get("enableNativeV5") is True}
    print(json.dumps(result,sort_keys=True)); return 0 if result["status"]=="PASS" else 1

if __name__=="__main__":
    try: sys.exit(main())
    except (OSError,ValueError,KeyError,TypeError,subprocess.SubprocessError) as e:
        print(json.dumps({"status":"BLOCKED","error":"HOST_READINESS_CHECK_FAILED","type":type(e).__name__}));sys.exit(1)
