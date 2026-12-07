#!/usr/bin/env python3
"""Derive release approval only from exact, machine-verifiable private CI evidence."""
import argparse, hashlib, json, re, sys
from pathlib import Path

GATES=('stagingUpgrade','rollbackCompatibility','performance','pwa','security','imageLicenses','backupRestore')
def digest(path):
    p=Path(path)
    if not p.is_file() or p.is_symlink(): raise ValueError('EVIDENCE_FILE_MISSING')
    return hashlib.sha256(p.read_bytes()).hexdigest()
def load(path):
    return json.loads(Path(path).read_text(encoding='utf-8'))
UNKNOWN_LICENSES={'','NOASSERTION','NONE','UNKNOWN','UNLICENSED'}
def verified_container_root(sbom,image_ref):
    """Return the sole structural SPDX image root, never a software-package exemption."""
    if not isinstance(image_ref,str) or not re.fullmatch(r'ghcr\.io/[a-z0-9][a-z0-9-]*/ccvv-ailab-(?:core|worker|runtime)@sha256:[a-f0-9]{64}',image_ref):
        return None
    name,version=image_ref.rsplit('@',1)
    packages=sbom.get('packages')
    relationships=sbom.get('relationships')
    if not isinstance(packages,list) or len(packages)<2 or not isinstance(relationships,list):
        return None
    if not all(isinstance(p,dict) and isinstance(p.get('SPDXID'),str) and p['SPDXID'] for p in packages):
        return None
    ids={p['SPDXID'] for p in packages}
    if len(ids)!=len(packages):return None
    roots=[p for p in packages if p.get('primaryPackagePurpose')=='CONTAINER' or p['SPDXID'].startswith('SPDXRef-DocumentRoot-Image-')]
    if len(roots)!=1:return None
    root=roots[0];rid=root['SPDXID']
    if (root.get('primaryPackagePurpose')!='CONTAINER' or root.get('name')!=name
        or root.get('versionInfo')!=version or not rid.startswith('SPDXRef-DocumentRoot-Image-')
        or root.get('filesAnalyzed') is not True or not isinstance(root.get('packageVerificationCode'),dict)):
        return None
    if not all(isinstance(r,dict) for r in relationships):return None
    described=[r.get('relatedSpdxElement') for r in relationships if r.get('spdxElementId')=='SPDXRef-DOCUMENT' and r.get('relationshipType')=='DESCRIBES']
    if sbom.get('SPDXID')!='SPDXRef-DOCUMENT' or described!=[rid]:return None
    contained={r.get('relatedSpdxElement') for r in relationships if r.get('spdxElementId')==rid and r.get('relationshipType')=='CONTAINS'}
    if not ids-{rid}<=contained or rid in contained:return None
    return rid

def license_gaps(sbom,image_ref=None):
    packages=sbom.get('packages')
    if not isinstance(packages,list) or not packages:
        return [{'reason':'SBOM_EMPTY'}]
    gaps=[]
    root_id=verified_container_root(sbom,image_ref)
    for package in packages:
        if root_id is not None and package.get('SPDXID')==root_id:continue
        declared=str(package.get('licenseDeclared') or '').strip()
        concluded=str(package.get('licenseConcluded') or '').strip()
        raw_info=package.get('licenseInfoInFiles') or []
        info=[v for v in raw_info if isinstance(v,str) and v.strip().upper() not in UNKNOWN_LICENSES] if isinstance(raw_info,list) else []
        if declared.upper() in UNKNOWN_LICENSES and concluded.upper() in UNKNOWN_LICENSES and not info:
            gaps.append({'name':package.get('name'),'version':package.get('versionInfo'),
                'spdxId':package.get('SPDXID'),'purpose':package.get('primaryPackagePurpose'),
                'source':package.get('sourceInfo'),'declared':declared,'concluded':concluded,
                'purl':next((v.get('referenceLocator') for v in package.get('externalRefs',[]) if v.get('referenceType')=='purl'),None),
                'reason':'NO_VERIFIED_LICENSE_METADATA'})
    return gaps

def main():
    p=argparse.ArgumentParser()
    p.add_argument('--candidate',required=True);p.add_argument('--request',required=True)
    p.add_argument('--tests-log',required=True);p.add_argument('--performance',required=True)
    p.add_argument('--output',required=True)
    a=p.parse_args()
    candidate=load(a.candidate);request=load(a.request);log=Path(a.tests_log).read_text(encoding='utf-8',errors='replace')
    if candidate.get('sourceCommit') is None or candidate.get('run') is None or candidate.get('version')!=request.get('version'):
        raise ValueError('CANDIDATE_REQUEST_MISMATCH')
    root=Path(a.candidate).parent
    files={'ci-tests.log':digest(a.tests_log),'performance.json':digest(a.performance),
           'license-report.json':digest(root/'license-report.json'),
           'security-evidence.json':digest(root/'security-evidence.json')}
    for kind in candidate.get('components',{}):
        name=kind+'.spdx.json';files[name]=digest(root/name)
    performance=load(a.performance);license_report=load(root/'license-report.json')
    checks={};errors=[]
    def add(name,ok,evidence_names,reason):
        if not ok: errors.append(name+':'+reason)
        material=''.join(k+':'+files[k]+'\n' for k in sorted(evidence_names))
        checks[name]={'status':'PASS' if ok else 'BLOCKED','evidenceSha256':hashlib.sha256(material.encode()).hexdigest()}
    add('stagingUpgrade',
        'PASS: real combined PostgreSQL + filesystem upgrade' in log and 'PASS: actual shared runtime build' in log,
        ['ci-tests.log'],'REAL_STAGING_UPGRADE_EVIDENCE_MISSING')
    add('rollbackCompatibility',
        'failed-health rollback' in log and 'explicit version-and-state rollback' in log,
        ['ci-tests.log'],'REAL_ROLLBACK_EVIDENCE_MISSING')
    add('performance',
        performance.get('format')==1 and performance.get('container',{}).get('memoryLimitBytes',0)>0
        and performance.get('container',{}).get('memoryLimitBytes',2**63)<=2*1024**3
        and performance.get('container',{}).get('nanoCpus',0)>0
        and performance.get('container',{}).get('oomKilled') is False
        and performance.get('container',{}).get('restartCount')==0
        and bool(performance.get('stats',{}).get('MemUsage')),
        ['performance.json'],'BOUNDED_RESOURCE_BUDGET_NOT_PASSED')
    add('pwa',
        'Chrome hydration, Server Action, scoped PWA registration and offline resource' in log
        and 'V5 PWA contract' in log,
        ['ci-tests.log'],'BROWSER_PWA_EVIDENCE_MISSING')
    security=load(root/'security-evidence.json')
    add('security',
        security.get('format')==1 and security.get('sourceCommit')==candidate['sourceCommit']
        and security.get('dependencyAudit')=='PASS' and security.get('unitIntegrationTests')=='PASS'
        and security.get('containerIsolation')=='PASS'
        and 'real non-root read-only Docker' in log
        and 'scoped role, cross-database isolation' in log,
        ['ci-tests.log','security-evidence.json'],'SECURITY_EVIDENCE_MISSING')
    image_files=[k for k in files if k.endswith('.spdx.json')]
    image_files=[k for k in image_files if k!='sbom.spdx.json']
    image_ok=bool(image_files) and license_report.get('status')=='PASS' and license_report.get('blockedCount')==0
    image_findings={}
    for name in image_files:
        gaps=license_gaps(load(root/name),candidate['components'][name.removesuffix('.spdx.json')]);image_findings[name]=gaps
        if gaps:image_ok=False
        for gap in gaps:
            # Private candidate job only; never print private source evidence in the public controller.
            print(json.dumps({'imageLicenseGap':name,**gap},sort_keys=True))
    add('imageLicenses',image_ok,['license-report.json']+image_files,'IMAGE_LICENSE_METADATA_INCOMPLETE_OR_UNREVIEWED')
    add('backupRestore',
        'verified backup/restore' in log and 'real app-role custom archive restore' in log
        and 'retained disabled original database' in log,
        ['ci-tests.log'],'DATABASE_OR_STORAGE_RESTORE_EVIDENCE_MISSING')
    out={'format':1,'sourceCommit':candidate['sourceCommit'],'run':candidate['run'],
         'candidateSha256':digest(a.candidate),'checks':checks,'evidence':files,
         'status':'PASS' if not errors else 'BLOCKED','errors':errors,'imageLicenseFindings':image_findings,
         'scope':{'performance':'per-app cgroup sample, not whole-host capacity certification',
                  'pwa':'real Chrome and local app-origin smoke, not production-domain certification'}}
    Path(a.output).write_text(json.dumps(out,sort_keys=True,indent=2)+'\n',encoding='utf-8')
    print(json.dumps({'status':out['status'],'checks':{k:v['status'] for k,v in checks.items()},'errors':errors},sort_keys=True))
    return 0 if not errors else 1
if __name__=='__main__':
    try:sys.exit(main())
    except (OSError,ValueError,KeyError,TypeError,json.JSONDecodeError) as e:
        print('RELEASE_GATES_BLOCKED: '+(str(e) if str(e).isupper() else type(e).__name__),file=sys.stderr);sys.exit(1)
