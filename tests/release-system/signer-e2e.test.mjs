import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,sign,createHash} from 'node:crypto';
import {mkdtemp,writeFile,chmod,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createServer,createSignerConfig} from '../../services/release-signer/server.mjs';

const sha=value=>createHash('sha256').update(value).digest('hex');
const json=value=>Buffer.from(JSON.stringify(value,null,2)+'\n');
const b64=value=>Buffer.from(value).toString('base64');
const b64url=value=>Buffer.from(value).toString('base64url');

function oidcToken(pair,claims){
 const head=b64url(JSON.stringify({alg:'RS256',typ:'JWT',kid:'e2e-test-key'}));
 const payload=b64url(JSON.stringify(claims));
 const input=head+'.'+payload;
 return input+'.'+sign('RSA-SHA256',Buffer.from(input),pair.privateKey).toString('base64url');
}

test('OIDC-protected signer validates evidence and returns an Update-Agent-compatible Ed25519 envelope',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'ccvv-release-e2e-'));
 let server;
 try{
  const signing=generateKeyPairSync('ed25519');
  const oidc=generateKeyPairSync('rsa',{modulusLength:2048});
  const privatePath=join(dir,'release-private.pem'),publicPath=join(dir,'release-public.pem'),policyPath=join(dir,'policy.json');
  await writeFile(privatePath,signing.privateKey.export({format:'pem',type:'pkcs8'}),{mode:0o400});
  await chmod(privatePath,0o400);
  await writeFile(publicPath,signing.publicKey.export({format:'pem',type:'spki'}));
  await writeFile(policyPath,JSON.stringify({keyId:'ccvv-release-1',repositories:{core:['ghcr.io/xavier9802/ccvv-ailab-core']}}));

  const config=await createSignerConfig({
   RELEASE_SIGNER_PRIVATE_KEY_FILE:privatePath,
   RELEASE_SIGNER_PUBLIC_KEY_FILE:publicPath,
   RELEASE_SIGNER_BASE_POLICY_FILE:policyPath,
   RELEASE_SIGNER_ALLOWED_REPOSITORY:'xavier9802/ccvv-ailab',
   RELEASE_SIGNER_WORKFLOW_REF:'xavier9802/ccvv-ailab/.github/workflows/release-v2.yml@refs/heads/main',
   RELEASE_SIGNER_AUDIENCE:'ccvv-ailab-release-signer',
   RELEASE_SIGNER_REPLAY_DIR:join(dir,'replay'),
   RELEASE_SIGNER_CHANNELS:'nightly,beta,stable',
   RELEASE_SIGNER_RELEASE_TOOLKIT_PATH:join(process.cwd(),'infra/release-toolkit/release.py')
  });
  config.jwks={keys:[{...oidc.publicKey.export({format:'jwk'}),kid:'e2e-test-key',kty:'RSA',use:'sig',alg:'RS256'}]};

  const now=Math.floor(Date.now()/1000),commit='a'.repeat(40),runId='987654321',runAttempt='1';
  const image='ghcr.io/xavier9802/ccvv-ailab-core@sha256:'+'b'.repeat(64);
  const evidence={
   'ci-tests.log':Buffer.from('typecheck, build and release tests passed'),
   'license-report.json':json({status:'PASS',blockedCount:0}),
   'sbom.spdx.json':json({spdxVersion:'SPDX-2.3',packages:[{name:'core-fixture'}]}),
   'THIRD_PARTY_NOTICES.txt':Buffer.from('Fixture notice'),
   'core.spdx.json':json({spdxVersion:'SPDX-2.3',packages:[{name:'core-fixture'}]}),
   'core.image.json':json({ref:image,platform:'linux/amd64',manifestType:'application/vnd.oci.image.manifest.v1+json'})
  };
  const candidate={
   format:1,version:'0.4.0-alpha.3',sourceCommit:commit,run:runId+'-'+runAttempt,
   components:{core:image},evidence:Object.fromEntries(Object.entries(evidence).map(([name,bytes])=>[name,sha(bytes)]))
  };
  const candidateBytes=json(candidate);
  const manifest={
   format:1,product:'ccvv-ailab',version:candidate.version,sequence:4,fromSequence:3,
   channel:'stable',issuedAt:now-1,expiresAt:now+86400,components:{core:image},
   migrations:[],notes:'Release System V2.0 end-to-end signer fixture.',rollbackCompatible:true
  };
  const manifestBytes=json(manifest);
  const report=Buffer.from('Alpha maturity release; explicit test waivers are recorded and not represented as PASS.');
  const checks={
   stagingUpgrade:'WAIVED',rollbackCompatibility:'PASS',performance:'WAIVED',pwa:'WAIVED',
   security:'WAIVED',imageLicenses:'WAIVED',backupRestore:'WAIVED'
  };
  const waivers=Object.fromEntries(Object.entries(checks).filter(([k,v])=>v==='WAIVED').map(([k])=>[
   k,'Explicit E2E fixture waiver; this check was not run and is not claimed as PASS.'
  ]));
  const approval={
   reviewer:'GitHub protected environment: release-signing',
   approvalSource:'https://github.com/xavier9802/ccvv-ailab/actions/runs/'+runId,
   releaseStage:'alpha',candidateSha256:sha(candidateBytes),manifestSha256:sha(manifestBytes),
   reportSha256:sha(report),checks,waivers
  };
  const files={
   'candidate.json':candidateBytes,'manifest.json':manifestBytes,'approval.json':json(approval),
   'report.md':report,...Object.fromEntries(Object.entries(evidence))
  };
  const claims={
   iss:'https://token.actions.githubusercontent.com',aud:'ccvv-ailab-release-signer',
   sub:'repo:xavier9802/ccvv-ailab:environment:release-signing',
   repository:'xavier9802/ccvv-ailab',repository_owner:'xavier9802',
   ref:'refs/heads/main',
   workflow_ref:'xavier9802/ccvv-ailab/.github/workflows/release-v2.yml@refs/heads/main',
   event_name:'workflow_dispatch',environment:'release-signing',
   sha:commit,run_id:runId,run_attempt:runAttempt,actor:'release-owner',
   iat:now-5,exp:now+240
  };
  const token=oidcToken(oidc,claims);
  server=createServer(config);
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
  const address=server.address();
  const requestBody=JSON.stringify({channel:'stable',source:3,highest:3,files:Object.fromEntries(Object.entries(files).map(([name,bytes])=>[name,b64(bytes)]))});
  const response=await fetch('http://127.0.0.1:'+address.port+'/v1/sign',{
   method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
   body:requestBody
  });
  const result=await response.json();
  assert.equal(response.status,200,JSON.stringify(result));
  assert.equal(result.keyId,'ccvv-release-1');
  assert.equal(result.envelope.keyId,'ccvv-release-1');
  assert.ok(result.envelope.payload);
  assert.ok(result.envelope.signature);
  assert.equal(result.provenance.sha,commit);
  assert.equal(result.provenance.runId,runId);
  const replay=await fetch('http://127.0.0.1:'+address.port+'/v1/sign',{
   method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:requestBody
  });
  assert.equal(replay.status,409);
  assert.equal((await replay.json()).detail,'OIDC_RUN_REPLAY');
 }finally{
  if(server)await new Promise(resolve=>server.close(resolve));
  await rm(dir,{recursive:true,force:true});
 }
});
