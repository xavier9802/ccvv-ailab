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

# Verified upstream metadata for exact pinned binary records, not a waiver.
BINARY_ANNOTATOR='Tool: CCVV-AILAB-Binary-Evidence-1'
BINARY_NOTICE_ROOT='/usr/share/doc/ccvv-ailab/upstream/'
BINARY_VENDOR_SHA='ac256a1197b47713836348752cca8745012fa779afb9aa0e36ebdd65c7dc91a5'
BINARY_VENDOR_MODULES_SHA='c7297bf2534160963bfff6747ea07a1072a05fa0c772a9ef410c836ccbceb1c6'
BINARY_NODE_NOTICE={'Node-v22.23.5-LICENSE.txt':('a640a1f4708257449c53645022c8762488d7261f','c738ae413cf561f174e34f6961f8ca458aae2369a73640dda6234c629b98bcc4')}
BINARY_DOCKER_NOTICES={
    'Docker-CLI-v28.5.2-LICENSE.txt':('9c8e20ab85c1d538df580fdf137c933707fc92b1','2d81ea060825006fc8f3fe28aa5dc0ffeb80faf325b612c955229157b8c10dc0'),
    'Docker-CLI-v28.5.2-NOTICE.txt':('1c40faaec612667a766c3f53e61845d042e8147a','a8c869fbda819afb8d80e0ac19bac52e766bc6c19cb38cf94f52d64c4be2aab6'),
    'Go-v1.25.3-LICENSE.txt':('2a7cf70da6e498df9c11ab6a5eaa2ddd7af34da4',None),
    'Go-v1.25.3-PATENTS.txt':('733099041f84fa1e58611ab2e11af51c1f26d1d2',None)}
BINARY_IDENTITIES={
    'node':{'name':'node','versionInfo':'22.23.5','purl':'pkg:generic/node@22.23.5',
            'sourceInfo':'acquired package info from the following paths: /usr/local/bin/node',
            'sha256':'2f822d544601dfff107f57d945b649d15c5bf6302595735a6bd9cdc7ee9669bd',
            'version':'22.23.5','notices':BINARY_NODE_NOTICE,
            'upstreamLicense':'Node.js combined upstream LICENSE, including bundled notices',
            'upstreamCommit':'60553651579ec33ca1aef9e1eedab2c3855f1f7e'},
    'docker':{'name':'github.com/docker/cli/cmd/docker','versionInfo':'UNKNOWN','purl':'pkg:golang/github.com/docker/cli/cmd/docker',
              'sourceInfo':'acquired package info from go module information: /usr/local/bin/docker',
              'sha256':'6820392e4066adec6915f5e70bba0d287242dd13cae80f401d9a9eaa6361f3c9',
              'version':'28.5.2','notices':BINARY_DOCKER_NOTICES,
              'upstreamLicense':'Apache-2.0 (Docker CLI source); retain separate vendor and Go runtime notices',
              'upstreamCommit':'ecc694264de6b34e4b59d16245603382f22fa813'}}
def verified_binary_metadata(sbom,image_ref):
    """Accept only exact package identities with independently pinned image-file evidence.

    The original Syft fields stay NOASSERTION. This is affirmative upstream
    metadata evidence, not a conclusion that all distribution obligations
    have been discharged. Missing, substituted or extra evidence fails closed.
    """
    try:
        if not isinstance(image_ref,str) or not re.fullmatch(r'ghcr\.io/xavier9802/ccvv-ailab-(?:core|worker)@sha256:[a-f0-9]{64}',image_ref):
            return set()
        if verified_container_root(sbom,image_ref) is None:return set()
        anns=[a for a in sbom.get('annotations',[]) if isinstance(a,dict) and a.get('annotator')==BINARY_ANNOTATOR]
        if len(anns)!=1 or anns[0].get('annotationType')!='OTHER':return set()
        report=json.loads(anns[0]['comment'])
        if set(report)!= {'format','image','records','scope'} or type(report['format']) is not int or report['format']!=1 or report['image']!=image_ref or report['scope']!='upstream-license-metadata':return set()
        keys={'node','docker'} if '/ccvv-ailab-worker@' in image_ref else {'node'}
        records=report['records']
        if not isinstance(records,dict) or set(records)!=keys:return set()
        result=set()
        for key in keys:
            expected=BINARY_IDENTITIES[key];item=records[key]
            fields={'spdxId','binary','version','sha256','notices','upstreamLicense','upstreamCommit'}
            if key=='docker':fields|={'goBuildInfo','vendor'}
            if not isinstance(item,dict) or set(item)!=fields:return set()
            if any(item[k]!=expected[k] for k in ('version','sha256','upstreamLicense','upstreamCommit')) or item['binary']!='/usr/local/bin/'+key:return set()
            packages=[p for p in sbom['packages'] if p.get('name')==expected['name']]
            if len(packages)!=1:return set()
            package=packages[0]
            if item['spdxId']!=package.get('SPDXID') or not isinstance(item['spdxId'],str):return set()
            if any(package.get(k)!=expected[k] for k in ('versionInfo','sourceInfo')):return set()
            if [r.get('referenceLocator') for r in package.get('externalRefs',[]) if r.get('referenceType')=='purl']!=[expected['purl']]:return set()
            if package.get('licenseDeclared')!='NOASSERTION' or package.get('licenseConcluded')!='NOASSERTION':return set()
            if set(item['notices'])!=set(expected['notices']):return set()
            for filename,(gitblob,digest) in expected['notices'].items():
                n=item['notices'][filename]
                if set(n)!= {'path','sha256','upstreamGitBlob'} or n['path']!=BINARY_NOTICE_ROOT+filename or n['upstreamGitBlob']!=gitblob or not re.fullmatch('[a-f0-9]{64}',n['sha256']) or (digest is not None and n['sha256']!=digest):return set()
            if key=='docker':
                go=item['goBuildInfo']
                if not isinstance(go,str) or len(go)>16384 or not all(s in go for s in (': go1.25.3','\tpath\tgithub.com/docker/cli/cmd/docker','GitCommit=ecc6942','Version=28.5.2','\tbuild\tGOARCH=amd64','\tbuild\tGOOS=linux')):return set()
                if item['vendor']!={'sourceCommit':'ecc694264de6b34e4b59d16245603382f22fa813','vendorTree':'4435739099930ff73dde5e664713ab10e57a13a2','noticeCount':128,'noticesSha256':BINARY_VENDOR_SHA,'modulesSha256':BINARY_VENDOR_MODULES_SHA}:return set()
            result.add(item['spdxId'])
        return result if len(result)==len(keys) else set()
    except (ValueError,KeyError,TypeError,AttributeError):return set()

def license_gaps(sbom,image_ref=None):
    packages=sbom.get('packages')
    if not isinstance(packages,list) or not packages:
        return [{'reason':'SBOM_EMPTY'}]
    gaps=[]
    root_id=verified_container_root(sbom,image_ref)
    binary_ids=verified_binary_metadata(sbom,image_ref)
    for package in packages:
        if (root_id is not None and package.get('SPDXID')==root_id) or package.get('SPDXID') in binary_ids:continue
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
    version=candidate['version'].split('-',1)[0]
    runtime3_required=tuple(int(x) for x in version.split('.'))>=(0,5,1)
    runtime3_ok=not runtime3_required or all(marker in log for marker in (
        'on-demand revalidatePath and tagged data invalidation',
        'real Cache Components build and partial-prerender manifest',
        'actual TLS Traefik route streams partial-prerender shell before dynamic content',
        'Cache Components use cache/cacheLife/cacheTag, immediate tag invalidation and re-cache',
        'signed NPKG3 Cache Components app installed and removed'))
    builder_required=tuple(int(x) for x in version.split('.'))>=(0,5,2)
    builder_ok=not builder_required or all(marker in log for marker in (
        'generic pnpm workspace discovery, real monorepo build, reviewed NPKG3 sealing and full extraction verification',
        'generic npm locked install, Next standalone build, exact reviewed NPKG3 sealing and extracted application health'))
    market_required=tuple(int(x) for x in version.split('.'))>=(0,5,4)
    market_ok=not market_required or all(marker in log for marker in (
        'marketplace immutable catalog, bounded GitHub download, signed package and exact release binding tests.',
        'marketplace streamed signed release through actual native update and rollback; simulated GitHub HTTP transport.'))
    add('stagingUpgrade',
        'PASS: real combined PostgreSQL + filesystem upgrade' in log and 'PASS: actual shared runtime build' in log and runtime3_ok and builder_ok and market_ok,
        ['ci-tests.log'],'REAL_STAGING_UPGRADE_OR_RUNTIME_COMPATIBILITY_EVIDENCE_MISSING')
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
    identity_required=tuple(int(x) for x in version.split('.'))>=(0,5,3)
    identity_ok=not identity_required or ('PASS: scoped identity client, exact callback, PKCE, atomic code exchange, grant and token revocation tests.' in log and 'application session adapter binds pending cookie, consumes callback, protects logout and hides tokens' in log)
    add('security',
        security.get('format')==1 and security.get('sourceCommit')==candidate['sourceCommit']
        and security.get('dependencyAudit')=='PASS' and security.get('unitIntegrationTests')=='PASS'
        and security.get('containerIsolation')=='PASS'
        and 'real non-root read-only Docker' in log
        and 'scoped role, cross-database isolation' in log and identity_ok,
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
