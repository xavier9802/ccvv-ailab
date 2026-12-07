#!/usr/bin/env python3
"""Developer-side authorization preparation; never uploads anything or signs."""
import argparse, os, sys, tempfile
from pathlib import Path
import controller as c
import ota, release as rt, trust
from agent import require, Reject
def main():
    p=argparse.ArgumentParser();p.add_argument('--request',type=Path,required=True);p.add_argument('--candidate-zip',type=Path,required=True);p.add_argument('--source-commit',required=True);p.add_argument('--run-id',type=int,required=True);p.add_argument('--run-attempt',type=int,required=True);p.add_argument('--artifact-id',type=int,required=True);p.add_argument('--artifact-sha256',required=True);p.add_argument('--site',type=Path,required=True);p.add_argument('--public-key',type=Path,required=True);p.add_argument('--trust-registry',type=Path,required=True);p.add_argument('--out',type=Path,required=True);p.add_argument('--final-review',type=Path);a=p.parse_args()
    import zipfile
    require(a.candidate_zip.stat().st_size<=c.LIMIT and rt.sha(a.candidate_zip.read_bytes())==a.artifact_sha256,'CONTROL_DOWNLOADED_DIGEST')
    with zipfile.ZipFile(a.candidate_zip) as z:
        info=z.getinfo('candidate.json');require(info.file_size<=rt.MAX,'CONTROL_CANDIDATE_SIZE')
        raw=z.read(info);candidate=rt.parse(raw)
    request=ota.validate_request(rt.load(a.request),candidate['version'])
    os.environ['OTA_TRUST_REGISTRY']=a.trust_registry.read_text()
    registry=trust.validate(a.trust_registry.read_bytes())
    highest,_,_,_=ota.read_history(a.site,ota.make_policy('stable',registry['active']['keyId']),a.public_key)
    auth={'format':1,'sourceCommit':a.source_commit,'runId':a.run_id,'runAttempt':a.run_attempt,'artifactId':a.artifact_id,'artifactSha256':a.artifact_sha256,'candidateSha256':rt.sha(raw),'components':candidate['components'],'expectedFeedSequence':highest,'expectedFeedSha256':rt.sha((a.site/'stable.json').read_bytes()),'request':request}
    if a.final_review:auth['finalReview']=rt.load(a.final_review)
    with tempfile.TemporaryDirectory(prefix='ota-auth-') as d:
        tmp=Path(d);path=tmp/'authorization.json';path.write_bytes(rt.encode(auth));c.read_auth(path)
        c.safe_extract(a.candidate_zip,tmp/'candidate',auth)
    rt.write_new(a.out,rt.encode(auth));print('Prepared public authorization for developer review; not submitted.')
if __name__=='__main__':
    try:main()
    except Exception as e:
        print('Authorization blocked: '+(str(e) if isinstance(e,Reject) else type(e).__name__),file=sys.stderr);sys.exit(1)
