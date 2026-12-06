import test from 'node:test';
import assert from 'node:assert/strict';
import {releaseHandler,publishSignedReleaseHandler} from '../../apps/platform-web/lib/releases.mjs';
import {initial,bootstrap,passwordHash,signSession} from '../../apps/platform-web/lib/catalog.mjs';
import {generateKeyPairSync,sign} from 'node:crypto';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

const env={
 NODE_ENV:'development',NP_STORAGE:'local',NP_ADMIN_NAME:'admin',
 NP_ADMIN_PASSWORD_HASH:passwordHash('release test password 123'),
 NP_SESSION_SECRET:'release-session-secret-'.repeat(3),
 NP_PUBLIC_ORIGIN:'http://localhost:3000',
 NP_RELEASE_KEY_ID:'ccvv-release-1',
 NP_RELEASE_GITHUB_APP_ID:'123',NP_RELEASE_GITHUB_INSTALLATION_ID:'456',
 NP_RELEASE_GITHUB_PRIVATE_KEY_FILE:'/tmp/test-app.pem',
 NP_RELEASE_PUBLIC_KEY_FILE:'/tmp/test-public.pem'
};
const cookie='np_session='+signSession(bootstrap(env),env.NP_SESSION_SECRET);
const store={read:async()=>initial()};
let tempDir,publicKeyPair;
test.before(async()=>{
 tempDir=await mkdtemp(join(tmpdir(),'ccvv-release-api-'));
 const app=generateKeyPairSync('rsa',{modulusLength:2048});
 env.NP_RELEASE_GITHUB_PRIVATE_KEY_FILE=join(tempDir,'app.pem');
 env.NP_RELEASE_PUBLIC_KEY_FILE=join(tempDir,'release-public.pem');
 await writeFile(env.NP_RELEASE_GITHUB_PRIVATE_KEY_FILE,app.privateKey.export({format:'pem',type:'pkcs8'}),{mode:0o600});
 publicKeyPair=generateKeyPairSync('ed25519');
 await writeFile(env.NP_RELEASE_PUBLIC_KEY_FILE,publicKeyPair.publicKey.export({format:'pem',type:'spki'}),{mode:0o444});
});
test.after(async()=>{if(tempDir)await rm(tempDir,{recursive:true,force:true});});
const request=(method,body)=>new Request('http://localhost:3000/api/releases',{
 method,headers:{cookie,origin:'http://localhost:3000','content-type':'application/json'},
 ...(body?{body:JSON.stringify(body)}:{})
});
const appTokenResponse=options=>new Response(JSON.stringify({token:'ghs_test',permissions:JSON.parse(options.body).permissions}),{status:201});
const manifest=()=>{const now=Math.floor(Date.now()/1000);return {
 format:1,product:'ccvv-ailab',version:'0.4.0-alpha.3',sequence:4,fromSequence:3,channel:'stable',
 issuedAt:now-1,expiresAt:now+86400,
 components:{core:'ghcr.io/xavier9802/ccvv-ailab-core@sha256:'+'a'.repeat(64)},
 migrations:[],notes:'Offline signing release API test.',rollbackCompatible:true
};};
const signedEnvelope=()=>{
 const payload=Buffer.from(JSON.stringify(manifest(),null,2)+'\n');
 const signature=sign(null,payload,publicKeyPair.privateKey);
 return {keyId:env.NP_RELEASE_KEY_ID,payload:payload.toString('base64'),signature:signature.toString('base64')};
};

test('release API dispatches a valid administrator build request through a GitHub App',async()=>{
 const calls=[];
 const fake=async(url,options)=>{
  calls.push({url,options});
  if(url.endsWith('/access_tokens'))return appTokenResponse(options);
  if(url.endsWith('/dispatches'))return new Response(null,{status:204});
  throw Error('unexpected endpoint '+url);
 };
 const response=await releaseHandler(request('POST',{
  version:'0.4.0-alpha.3',channel:'stable',releaseStage:'alpha',sourceSequence:3,
  notes:'Build an offline signing bundle.',worker:true,rollbackCompatible:true
 }),store,env,fake);
 assert.equal(response.status,200,await response.clone().text());
 assert.equal(calls.length,2);
 const dispatch=JSON.parse(calls[1].options.body);
 assert.equal(dispatch.ref,'main');
 assert.equal(dispatch.inputs.source_sequence,'3');
 assert.equal(dispatch.inputs.release_stage,'alpha');
 assert.equal(dispatch.inputs.rollback_compatible,'true');
});

test('release API reports ready when the GitHub App and trusted offline public key are configured',async()=>{
 const fake=async(url,options)=>{
  if(url.endsWith('/access_tokens'))return appTokenResponse(options);
  if(url.includes('/actions/workflows/release-v2.yml/runs'))return new Response(JSON.stringify({workflow_runs:[{id:7,run_number:2,status:'completed',conclusion:'success',created_at:'2026-12-06T10:00:00Z',updated_at:'2026-12-06T10:01:00Z',html_url:'https://github.com/xavier9802/ccvv-ailab/actions/runs/7',head_sha:'a'.repeat(40),actor:{login:'release-owner'}}]}),{status:200});
  if(url.includes('/actions/workflows/publish-signed-release.yml/runs'))return new Response(JSON.stringify({workflow_runs:[]}),{status:200});
  throw Error('unexpected endpoint '+url);
 };
 const response=await releaseHandler(request('GET'),store,env,fake);
 const data=await response.json();
 assert.equal(response.status,200);
 assert.equal(data.configured,true);
 assert.equal(data.publicKeyConfigured,true);
 assert.equal(data.keyId,'ccvv-release-1');
 assert.equal(data.runs[0].workflow,'build');
 assert.match(data.publishWorkflowUrl,/publish-signed-release\.yml$/);
});

test('publish endpoint verifies Ed25519 signature before dispatch and sends public material only',async()=>{
 const calls=[],envelope=signedEnvelope();
 const form=new FormData();
 form.append('signed',new Blob([JSON.stringify(envelope)],{type:'application/json'}),'signed.json');
 const req=new Request('http://localhost:3000/api/releases/publish',{
  method:'POST',headers:{cookie,origin:'http://localhost:3000'},body:form
 });
 const fake=async(url,options)=>{
  calls.push({url,options});
  if(url.endsWith('/access_tokens'))return appTokenResponse(options);
  if(url.endsWith('/dispatches'))return new Response(null,{status:204});
  throw Error('unexpected endpoint '+url);
 };
 const response=await publishSignedReleaseHandler(req,store,env,fake);
 const data=await response.json();
 assert.equal(response.status,200,JSON.stringify(data));
 assert.equal(data.sequence,4);
 assert.equal(calls.length,2);
 const dispatch=JSON.parse(calls[1].options.body);
 assert.equal(dispatch.inputs.channel,'stable');
 assert.equal(dispatch.inputs.source_sequence,'3');
 assert.ok(dispatch.inputs.signed_envelope);
 assert.ok(dispatch.inputs.public_key);
 assert.equal(Object.keys(dispatch.inputs).some(k=>/private|secret/i.test(k)),false);
});

test('publish endpoint rejects a tampered signature before calling GitHub',async()=>{
 const envelope=signedEnvelope();envelope.signature=Buffer.alloc(64,7).toString('base64');
 const form=new FormData();form.append('signed',new Blob([JSON.stringify(envelope)]),'signed.json');
 const req=new Request('http://localhost:3000/api/releases/publish',{method:'POST',headers:{cookie,origin:'http://localhost:3000'},body:form});
 const response=await publishSignedReleaseHandler(req,store,env,async()=>{throw Error('must not call GitHub');});
 assert.equal(response.status,400);
 assert.equal((await response.json()).error,'SIGNATURE_INVALID');
});

test('release API rejects a release stage outside the controlled maturity levels',async()=>{
 const response=await releaseHandler(request('POST',{
  version:'0.4.0-alpha.3',channel:'stable',releaseStage:'preview',sourceSequence:3,
  notes:'Build an offline signing bundle.',worker:true,rollbackCompatible:true
 }),store,env,async()=>{throw Error('must not call GitHub');});
 assert.equal(response.status,400);
 assert.equal((await response.json()).error,'RELEASE_STAGE_INVALID');
});

test('release API rejects a request without rollback attestation',async()=>{
 const response=await releaseHandler(request('POST',{
  version:'0.4.0-alpha.3',channel:'stable',releaseStage:'alpha',sourceSequence:3,
  notes:'Build an offline signing bundle.',worker:true,rollbackCompatible:false
 }),store,env,async()=>{throw Error('must not call GitHub');});
 assert.equal(response.status,400);
 assert.equal((await response.json()).error,'ROLLBACK_ATTESTATION_REQUIRED');
});

test('release API requires administrator authentication',async()=>{
 const req=new Request('http://localhost:3000/api/releases',{method:'GET'});
 const response=await releaseHandler(req,store,env,async()=>{throw Error('must not call GitHub');});
 assert.equal(response.status,403);
});
