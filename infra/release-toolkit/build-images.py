#!/usr/bin/env python3
"""External Linux/amd64 builder; pushes only to the approved GitHub owner namespace."""
import argparse,json,os,re,subprocess,shutil,sys
from pathlib import Path
from release import VERSION,IMAGE,require,sha,read,encode,candidate,Reject

def cmd(*args):return subprocess.run(args,check=True,capture_output=True,text=True).stdout

def main():
    p=argparse.ArgumentParser(description=__doc__);p.add_argument('--version',required=True);p.add_argument('--owner',required=True);p.add_argument('--run',required=True);p.add_argument('--source-commit',required=True);p.add_argument('--worker',action='store_true');p.add_argument('--runtime-base');p.add_argument('--syft',required=True);p.add_argument('--output',required=True);p.add_argument('--evidence',required=True);a=p.parse_args()
    require(VERSION.fullmatch(a.version) and len(a.version)<=64 and re.fullmatch(r'[a-z0-9][a-z0-9-]{0,38}',a.owner),'BUILD_IDENTITY')
    require(re.fullmatch('[a-f0-9]{40}',a.source_commit) and re.fullmatch('[0-9]+-[0-9]+',a.run),'BUILD_RUN')
    require(cmd('git','rev-parse','HEAD').strip()==a.source_commit,'BUILD_COMMIT_MISMATCH')
    require(not cmd('git','status','--porcelain','--untracked-files=no').strip(),'DIRTY_TRACKED_SOURCE')
    require(not a.runtime_base or (a.worker and re.fullmatch(r'node:22-bookworm-slim@sha256:[a-f0-9]{64}',a.runtime_base) and not a.runtime_base.endswith('0'*64)),'PINNED_RUNTIME_BASE_REQUIRED')
    dest=Path(a.output);require(not dest.exists(),'OUTPUT_EXISTS');dest.mkdir(parents=True);evidence=Path(a.evidence)
    names=['ci-tests.log','license-report.json','sbom.spdx.json','THIRD_PARTY_NOTICES.txt']
    for n in names:shutil.copyfile(evidence/n,dest/n)
    require(json.loads((dest/'license-report.json').read_bytes()).get('status')=='PASS','LICENSE_GATE')
    packaged=Path('compliance/packaged/THIRD_PARTY_NOTICES.txt')
    require(not packaged.exists() and not packaged.is_symlink(),'PACKAGED_NOTICES_ALREADY_EXISTS')
    with packaged.open('xb') as f:f.write((dest/'THIRD_PARTY_NOTICES.txt').read_bytes())
    vendor=packaged.parent/'docker-cli-attribution'
    require(not vendor.exists() and not vendor.is_symlink(),'VENDOR_OUTPUT_EXISTS')
    components={};kinds=['core']+(['worker'] if a.worker else [])+(['runtime'] if a.runtime_base else [])
    try:
        if a.worker:
            subprocess.run([sys.executable,'infra/release-toolkit/audit-binary-licenses.py','--prepare-vendor','--output',str(vendor)],check=True)
        for k in kinds:
            repo=f'ghcr.io/{a.owner}/ccvv-ailab-{k}';tag=f'{repo}:candidate-{a.version}-{a.run}';metadata=dest/f'{k}.build.json'
            dockerfile={'core':'Dockerfile.selfhost','worker':'Dockerfile.worker','runtime':'Dockerfile.runtime'}[k]
            args=['docker','buildx','build','--platform','linux/amd64','--provenance=false','--sbom=false','--push','--metadata-file',str(metadata),'--tag',tag,'--label',f'org.opencontainers.image.revision={a.source_commit}','--file',dockerfile]
            if k=='core':args+=['--build-arg','NP_BUILD_VERSION='+a.version]
            if k=='runtime':args+=['--build-arg','NODE_BASE='+a.runtime_base]
            subprocess.run(args+['.'],check=True);digest=json.loads(metadata.read_text())['containerimage.digest'];ref=repo+'@'+digest
            require(IMAGE.fullmatch(ref) and not ref.endswith('0'*64),'BUILD_DIGEST')
            manifest=json.loads(cmd('docker','buildx','imagetools','inspect','--raw',ref));mt=manifest.get('mediaType');require(mt in ['application/vnd.oci.image.manifest.v1+json','application/vnd.docker.distribution.manifest.v2+json'] and 'manifests' not in manifest,'NOT_SINGLE_IMAGE_MANIFEST')
            subprocess.run(['docker','pull','--platform','linux/amd64',ref],check=True)
            image=json.loads(cmd('docker','image','inspect',ref))[0];require(image.get('Os')=='linux' and image.get('Architecture')=='amd64' and ref in image.get('RepoDigests',[]),'IMAGE_PLATFORM_OR_DIGEST')
            (dest/f'{k}.image.json').write_bytes(encode({'ref':ref,'platform':'linux/amd64','manifestType':mt}))
            subprocess.run([a.syft,'scan','docker:'+ref,'-o','spdx-json='+str(dest/f'{k}.spdx.json')],check=True)
            if k in ('core','worker'):
                subprocess.run([sys.executable,'infra/release-toolkit/audit-binary-licenses.py','--annotate-image',ref,'--kind',k,'--output',str(dest/f'{k}.spdx.json')],check=True)
            components[k]=ref;names.extend([f'{k}.image.json',f'{k}.spdx.json'])
    finally:
        packaged.unlink(missing_ok=True)
        if vendor.is_dir() and not vendor.is_symlink():shutil.rmtree(vendor)
    result={'format':1,'version':a.version,'sourceCommit':a.source_commit,'run':a.run,'components':components,'evidence':{n:sha(read(dest/n,64*1024*1024)) for n in names}}
    (dest/'candidate.json').write_bytes(encode(result));candidate(dest/'candidate.json');print('Private candidate artifact ready; NOT signed or published to update feed.')
if __name__=='__main__':
    try:main()
    except (Reject,ValueError,KeyError,OSError,subprocess.SubprocessError) as e:sys.exit('BUILD BLOCKED: '+str(e))
