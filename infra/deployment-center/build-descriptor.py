#!/usr/bin/env python3
"""Emit only an exact reviewed candidate descriptor. No signing secrets or deployment."""
import argparse,hashlib,json,os,sys
from pathlib import Path
ROOT=Path(__file__).resolve().parents[2]
sys.path.insert(0,str(ROOT/'infra/updater'))
from agent import direct_descriptor,DIRECT_GATES,DIRECT_SMOKE,DIRECT_REPO,parse
sys.path.insert(0,str(ROOT/'infra/release-toolkit'))
import release as rt
import gates
def require(ok,code):
    if not ok:raise ValueError(code)
def build(root,smoke_path,baseline_path):
    c,ch=rt.candidate(root/'candidate.json')
    req=rt.load(root/'release-request.json');g=rt.load(root/'release-gates.json')
    s=rt.load(smoke_path);b=rt.load(baseline_path)
    require(c['sourceCommit']==os.environ['GITHUB_SHA'] and c['run']==os.environ['GITHUB_RUN_ID']+'-'+os.environ['GITHUB_RUN_ATTEMPT'],'BUILD_IDENTITY')
    require(req.get('stage')=='stable' and req.get('channel')=='stable' and req.get('version')==c['version'] and req.get('rollbackCompatible') is True and req.get('worker') is True and req.get('waivers')=={} and req.get('catchupCompatibility') is None,'DIRECT_ZERO_WAIVER')
    require(g.get('status')=='PASS' and g.get('errors')==[] and g.get('sourceCommit')==c['sourceCommit'] and g.get('run')==c['run'] and g.get('candidateSha256')==ch,'GATE_BINDING')
    require(set(g['checks'])==DIRECT_GATES and all(v['status']=='PASS' for v in g['checks'].values()),'GATE_CHECKS')
    names={'ci-tests.log','performance.json','security-evidence.json','license-report.json','core.spdx.json','worker.spdx.json'}
    require(set(g['evidence'])==names and all(rt.sha(rt.read(root/n,64*1024*1024))==h for n,h in g['evidence'].items()),'GATE_EVIDENCE')
    for k in ('core','worker'):
        require(not gates.license_gaps(rt.load(root/(k+'.spdx.json'),64*1024*1024),c['components'][k]),'IMAGE_LICENSE_GATE')
    require(s.get('status')=='PASS' and s.get('sourceCommit')==c['sourceCommit'] and s.get('candidateSha256')==ch and s.get('run')==c['run'] and s.get('components')==c['components'] and s.get('baseline')==b['core'] and s.get('baselineVersion')==b['version'] and s.get('baselineWorker')==b['worker'] and s.get('checks')==dict.fromkeys(DIRECT_SMOKE,'PASS'),'SMOKE_BINDING')
    if tuple(map(int,c['version'].split('.')))>=(0,5,3):require(s.get('identitySmoke')=='PASS','IDENTITY_IMAGE_SMOKE_REQUIRED')
    if tuple(map(int,c['version'].split('.')))>=(0,5,4):require(s.get('marketplaceSmoke')=='PASS','MARKETPLACE_IMAGE_SMOKE_REQUIRED')
    if tuple(map(int,c['version'].split('.')))>=(0,7,0):require(s.get('factoryGatewaySmoke')=='PASS','FACTORY_GATEWAY_IMAGE_SMOKE_REQUIRED')
    d={'format':1,'product':'ccvv-ailab','repository':DIRECT_REPO,'sourceCommit':c['sourceCommit'],'run':c['run'],'version':c['version'],'baseline':b,'components':c['components'],'candidateSha256':ch,'gateSha256':rt.sha((root/'release-gates.json').read_bytes()),'smokeSha256':rt.sha(smoke_path.read_bytes()),'checks':dict.fromkeys(DIRECT_GATES,'PASS'),'smokeChecks':s['checks'],'rollbackCompatible':True}
    raw=rt.encode(d);direct_descriptor(raw);return raw
if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('--candidate',type=Path,required=True);p.add_argument('--smoke',type=Path,required=True);p.add_argument('--baseline',type=Path,required=True);p.add_argument('--output',type=Path,required=True);a=p.parse_args()
    raw=build(a.candidate,a.smoke,a.baseline);a.output.parent.mkdir(parents=True,exist_ok=True);a.output.write_bytes(raw)
