#!/usr/bin/env python3
"""Export only deliberately public release-control files, never source or secrets."""
import argparse, shutil
from pathlib import Path
ROOT=Path(__file__).resolve().parents[2]
MAP={
 'infra/ota-control/controller.py':'infra/ota-control/controller.py',
 'infra/release-toolkit/ota.py':'infra/release-toolkit/ota.py',
 'infra/release-toolkit/release.py':'infra/release-toolkit/release.py',
 'infra/release-toolkit/trust.py':'infra/release-toolkit/trust.py',
 'infra/release-toolkit/publish-release.mjs':'infra/release-toolkit/publish-release.mjs',
 'infra/updater/release-sign.py':'infra/updater/release-sign.py',
 'infra/ota-control/templates/ci.yml':'.github/workflows/control-ci.yml',
 'infra/ota-control/templates/release.yml':'.github/workflows/control-release.yml',
 'infra/ota-control/templates/readiness.yml':'.github/workflows/control-readiness.yml',
 'infra/ota-control/templates/README.md':'README.md',
 'infra/ota-control/templates/test_controller.py':'tests/test_controller.py',
 'infra/ota-control/templates/gitignore':'.gitignore',
}
def export(out):
    out.mkdir(mode=0o700,parents=False,exist_ok=False)
    for src,dst in MAP.items():
        p=out/dst;p.parent.mkdir(parents=True,exist_ok=True);shutil.copyfile(ROOT/src,p)
    # Only the wire-format verifier. Explicit boundaries exclude the entire
    # privileged Host, Engine, Unix IPC, service and database code.
    agent=(ROOT/'infra/updater/agent.py').read_text()
    start=agent.index('MAX=256*1024');end=agent.index('\nclass NoRedirect',start)
    shim='"""Public OTA format-1 verification primitives only."""\nimport base64,hashlib,json,os,re,subprocess,tempfile,time\nfrom pathlib import Path\n'+agent[start:end]+'\n'
    (out/'infra/updater/agent.py').write_text(shim)
if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('--out',type=Path,required=True);a=p.parse_args();export(a.out);print('Public-only controller export prepared:',a.out)
