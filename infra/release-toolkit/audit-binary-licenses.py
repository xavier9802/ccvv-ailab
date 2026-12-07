#!/usr/bin/env python3
"""Read-only audit of exact candidate binaries and official upstream notices.
Evidence collection only: does not clear a license or authorize a release.
"""
import argparse, hashlib, json, re, subprocess, tempfile
from pathlib import Path

NODE_HASH='2f822d544601dfff107f57d945b649d15c5bf6302595735a6bd9cdc7ee9669bd'
CLI_HASH='6820392e4066adec6915f5e70bba0d287242dd13cae80f401d9a9eaa6361f3c9'
CLI_COMMIT='ecc694264de6b34e4b59d16245603382f22fa813'
VENDOR_TREE='4435739099930ff73dde5e664713ab10e57a13a2'
NOTICES={'Node-v22.23.5-LICENSE.txt':'a640a1f4708257449c53645022c8762488d7261f',
         'Docker-CLI-v28.5.2-LICENSE.txt':'9c8e20ab85c1d538df580fdf137c933707fc92b1',
         'Docker-CLI-v28.5.2-NOTICE.txt':'1c40faaec612667a766c3f53e61845d042e8147a'}
NOTICE_RE=re.compile(r'^(?:licen[cs]e|copying|notice|copyright|unlicense|patents|authors|third[-_ ]party)(?:[._ -].*)?$',re.I)
def need(ok,code):
    if not ok: raise ValueError(code)
def cmd(*args):
    return subprocess.run(args,check=True,capture_output=True,timeout=180).stdout
def sha(data): return hashlib.sha256(data).hexdigest()
def blob(data): return hashlib.sha1(b'blob '+str(len(data)).encode()+b'\0'+data).hexdigest()
def extract(ref,kind,root,final=False):
    need(re.fullmatch(r'ghcr\.io/xavier9802/ccvv-ailab-'+kind+r'@sha256:[0-9a-f]{64}',ref),'IMAGE_REF')
    cmd('docker','pull','--platform','linux/amd64',ref)
    img=json.loads(cmd('docker','image','inspect',ref))[0]
    need(ref in img.get('RepoDigests',[]) and img.get('Architecture')=='amd64' and img.get('Os')=='linux','IMAGE_IDENTITY')
    ident=cmd('docker','create','--network','none',ref).decode().strip()
    results=[]
    try:
        binaries=[('node',NODE_HASH,'22.23.5',['Node-v22.23.5-LICENSE.txt'])]
        if kind=='worker': binaries.append(('docker',CLI_HASH,'28.5.2',['Docker-CLI-v28.5.2-LICENSE.txt','Docker-CLI-v28.5.2-NOTICE.txt']))
        for name,expected,version,notices in binaries:
            location='/usr/local/bin/'+name; path=root/(kind+'-'+name)
            cmd('docker','cp',ident+':'+location,str(path))
            need(path.is_file() and not path.is_symlink(),'BINARY_NOT_REGULAR')
            actual=sha(path.read_bytes());need(actual==expected,'BINARY_HASH')
            entry={'binary':location,'version':version,'sha256':actual,'notices':{}}
            for filename in notices:
                loc='/usr/share/doc/ccvv-ailab/upstream/'+filename
                target=root/(kind+'-'+filename)
                cmd('docker','cp',ident+':'+loc,str(target))
                need(target.is_file() and not target.is_symlink(),'NOTICE_NOT_REGULAR')
                raw=target.read_bytes();need(blob(raw)==NOTICES[filename],'NOTICE_BLOB_MISMATCH')
                entry['notices'][filename]={'path':loc,'sha256':sha(raw),'upstreamGitBlob':NOTICES[filename]}
            if name=='docker':
                for filename,expected_blob in ({'Go-v1.25.3-LICENSE.txt':'2a7cf70da6e498df9c11ab6a5eaa2ddd7af34da4','Go-v1.25.3-PATENTS.txt':'733099041f84fa1e58611ab2e11af51c1f26d1d2'} if final else {}).items():
                    loc='/usr/share/doc/ccvv-ailab/upstream/'+filename;target=root/(kind+'-'+filename)
                    cmd('docker','cp',ident+':'+loc,str(target))
                    need(target.is_file() and not target.is_symlink() and blob(target.read_bytes())==expected_blob,'GO_NOTICE_MISMATCH')
                    entry['notices'][filename]={'path':loc,'sha256':sha(target.read_bytes()),'upstreamGitBlob':expected_blob}
                entry['goBuildInfo']=cmd('go','version','-m',str(path)).decode('utf-8',errors='replace')
            results.append(entry)
    finally: cmd('docker','rm','-v',ident)
    return {'image':ref,'imageId':img['Id'],'binaries':results}
def vendor_notices(root,out):
    source=root/'docker-cli-source';source.mkdir()
    cmd('git','-C',str(source),'init','-q')
    cmd('git','-C',str(source),'remote','add','origin','https://github.com/docker/cli.git')
    cmd('git','-C',str(source),'fetch','--depth=1','origin',CLI_COMMIT)
    need(cmd('git','-C',str(source),'rev-parse','FETCH_HEAD').decode().strip()==CLI_COMMIT,'CLI_SOURCE_COMMIT')
    need(cmd('git','-C',str(source),'rev-parse',CLI_COMMIT+':vendor').decode().strip()==VENDOR_TREE,'CLI_VENDOR_TREE')
    result=[];bundle=out/'docker-cli-vendor-notices';bundle.mkdir()
    entries=cmd('git','-C',str(source),'ls-tree','-r','-z',CLI_COMMIT,'vendor').split(b'\0')
    for item in entries:
        if not item:continue
        meta,rawpath=item.split(b'\t',1);mode,typ,gitsha=meta.decode().split();path=rawpath.decode()
        p=Path(path)
        if typ!='blob' or not NOTICE_RE.fullmatch(p.name):continue
        need(mode in ('100644','100755') and not p.is_absolute() and '..' not in p.parts,'VENDOR_NOTICE_PATH')
        raw=cmd('git','-C',str(source),'show',CLI_COMMIT+':'+path)
        need(blob(raw)==gitsha,'VENDOR_NOTICE_BLOB')
        target=bundle/p.relative_to('vendor');target.parent.mkdir(parents=True,exist_ok=True);target.write_bytes(raw)
        result.append({'path':path,'sha256':sha(raw),'gitBlob':gitsha,'bytes':len(raw)})
    need(len(result)>=116,'VENDOR_NOTICE_SET_INCOMPLETE')
    modules=cmd('git','-C',str(source),'show',CLI_COMMIT+':vendor/modules.txt')
    (out/'vendor-modules.txt').write_bytes(modules)
    return {'sourceCommit':CLI_COMMIT,'vendorTree':VENDOR_TREE,'modulesSha256':sha(modules),'noticeCount':len(result),'notices':result,
            'scope':'pinned upstream vendored notices; not proof all modules were linked or obligations discharged'}
def main():
    p=argparse.ArgumentParser();p.add_argument('--core');p.add_argument('--worker');p.add_argument('--output',required=True);p.add_argument('--prepare-vendor',action='store_true');a=p.parse_args()
    out=Path(a.output);out.mkdir(parents=True,exist_ok=False)
    if a.prepare_vendor:
        need(a.core is None and a.worker is None,'PREPARE_MODE')
        with tempfile.TemporaryDirectory(prefix='ota-vendor-') as tmp:
            vendor=vendor_notices(Path(tmp),out)
        need(vendor['noticeCount']==128 and vendor['modulesSha256']=='c7297bf2534160963bfff6747ea07a1072a05fa0c772a9ef410c836ccbceb1c6','VENDOR_REVIEW_BASELINE')
        (out/'vendor-evidence.json').write_text(json.dumps(vendor,sort_keys=True,indent=2)+'\n')
        print('Prepared 128 pinned vendor notices for runtime packaging; not release approval.')
        return
    need(a.core and a.worker,'AUDIT_IMAGES_REQUIRED')
    with tempfile.TemporaryDirectory(prefix='ota-binary-audit-') as tmp:
        root=Path(tmp);images={k:extract(getattr(a,k),k,root) for k in ('core','worker')}
        vendor=vendor_notices(root,out)
    report={'format':1,'status':'EVIDENCE_COLLECTED','images':images,'dockerCliVendor':vendor,
            'releaseApproval':False,'scope':'actual immutable candidate files and pinned source notices; unresolved licenses still block release'}
    (out/'binary-evidence.json').write_text(json.dumps(report,sort_keys=True,indent=2)+'\n')
    print(json.dumps({'status':report['status'],'binaryCount':sum(len(x['binaries']) for x in images.values()),'vendorNoticeCount':vendor['noticeCount'],'releaseApproval':False},sort_keys=True))
if __name__=='__main__':main()
