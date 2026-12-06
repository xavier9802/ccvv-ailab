import test from 'node:test';
import assert from 'node:assert/strict';
import {releaseHandler} from '../../apps/platform-web/lib/releases.mjs';
import {initial,bootstrap,passwordHash,signSession} from '../../apps/platform-web/lib/catalog.mjs';
import {generateKeyPairSync} from 'node:crypto';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

const env={
 NODE_ENV:'development',NP_STORAGE:'local',NP_ADMIN_NAME:'admin',
 NP_ADMIN_PASSWORD_HASH:passwordHash('release test password 123'),
 NP_SESSION_SECRET:'release-session-secret-'.repeat(3),
 NP_PUBLIC_ORIGIN:'http://localhost:3000',
 NP_RELEASE_SIGNER_URL:'https://localhost:3000/_release-signer',NP_RELEASE_SIGNER_INTERNAL_URL:'http://signer.local',NP_RELEASE_KEY_ID:'ccvv-release-1',
 NP_RELEASE_GITHUB_APP_ID:'123',NP_RELEASE_GITHUB_INSTALLATION_ID:'456',
 NP_RELEASE_GITHUB_PRIVATE_KEY_FILE:'/tmp/test-app.pem',
 NP_RELEASE_FEED_BASE_URL:'https://feed.test'
};
const cookie='np_session='+signSession(bootstrap(env),env.NP_SESSION_SECRET);
const feedIndex={format:1,product:'ccvv-ailab',generatedAt:1796534000,channels:{stable:{latest:{channel:'stable',version:'0.4.0-alpha.1',sequence:3,fromSequence:1,issuedAt:1796533831,expiresAt:1797743431,keyId:'ccvv-release-1',payloadSha256:'a'.repeat(64),archivePath:'releases/stable/3/'+ 'a'.repeat(64)+'.json',notes:'Fixture',components:{core:'ghcr.io/example/core@sha256:'+'b'.repeat(64)}},releaseCount:1},beta:{latest:null,releaseCount:0},nightly:{latest:null,releaseCount:0}},releases:[]};

const store={read:async()=>initial()};
let tempDir,privateKeyFile;
test.before(async()=>{tempDir=await mkdtemp(join(tmpdir(),'ccvv-release-api-'));privateKeyFile=join(tempDir,'app.pem');const pair=generateKeyPairSync('rsa',{modulusLength:2048});await writeFile(privateKeyFile,pair.privateKey.export({format:'pem',type:'pkcs8'}),{mode:0o600});env.NP_RELEASE_GITHUB_PRIVATE_KEY_FILE=privateKeyFile;});
test.after(async()=>{if(tempDir)await rm(tempDir,{recursive:true,force:true});});
const request=(method,body)=>new Request('http://localhost:3000/api/releases',{
 method,headers:{cookie,origin:'http://localhost:3000','content-type':'application/json'},
 ...(body?{body:JSON.stringify(body)}:{})
});

test('release API dispatches a valid administrator request through a GitHub App',async()=>{
 const calls=[];
 const fake=async(url,options)=>{
  calls.push({url,options});
  if(url.endsWith('/release-index.json'))return new Response(JSON.stringify(feedIndex),{status:200});
  if(url.endsWith('/healthz'))return new Response(JSON.stringify({status:'ok'}),{status:200});
  if(url.endsWith('/v1/public-key'))return new Response(JSON.stringify({keyId:'ccvv-release-1',publicKey:'-----BEGIN PUBLIC KEY-----\\ntest\\n-----END PUBLIC KEY-----'}),{status:200});
  if(url.endsWith('/access_tokens'))return new Response(JSON.stringify({token:'ghs_test',permissions:{actions:'write',contents:'read'}}),{status:201});
  if(url.endsWith('/dispatches'))return new Response(null,{status:204});
  throw Error('unexpected endpoint');
 };
 const response=await releaseHandler(request('POST',{
  version:'0.4.0-alpha.3',channel:'stable',releaseStage:'alpha',sourceSequence:3,
  notes:'Add automated release center and signer.',worker:true,rollbackCompatible:true
 }),store,env,fake);
 assert.equal(response.status,200,await response.clone().text());
 assert.equal(calls.length,5);
 const dispatch=JSON.parse(calls[4].options.body);
 assert.equal(dispatch.ref,'main');
 assert.equal(dispatch.inputs.source_sequence,'3');
 assert.equal(dispatch.inputs.release_stage,'alpha');
 assert.equal(dispatch.inputs.rollback_compatible,'true');
});

test('release API reports ready only when signer, public feed and GitHub workflow access are healthy',async()=>{
 const fake=async(url)=>{
  if(url.endsWith('/release-index.json'))return new Response(JSON.stringify(feedIndex),{status:200});
  if(url.endsWith('/healthz'))return new Response(JSON.stringify({status:'ok'}),{status:200});
  if(url.endsWith('/v1/public-key'))return new Response(JSON.stringify({keyId:'ccvv-release-1',publicKey:'-----BEGIN PUBLIC KEY-----\\ntest\\n-----END PUBLIC KEY-----'}),{status:200});
  if(url.endsWith('/access_tokens'))return new Response(JSON.stringify({token:'ghs_test',permissions:{actions:'read',contents:'read'}}),{status:201});
  if(url.includes('/actions/workflows/release-v2.yml/runs'))return new Response(JSON.stringify({workflow_runs:[{id:7,run_number:2,status:'completed',conclusion:'success',created_at:'2026-12-06T10:00:00Z',updated_at:'2026-12-06T10:01:00Z',html_url:'https://github.com/xavier9802/ccvv-ailab/actions/runs/7',head_sha:'a'.repeat(40),actor:{login:'release-owner'}}]}),{status:200});
  throw Error('unexpected endpoint '+url);
 };
 const response=await releaseHandler(request('GET'),store,env,fake);
 const data=await response.json();
 assert.equal(response.status,200);
 assert.equal(data.configured,true);
 assert.equal(data.signerHealthy,true);
 assert.equal(data.feedHealthy,true);
 assert.equal(data.feedChannels.stable.latest.version,'0.4.0-alpha.1');
 assert.equal(data.feedUrl,'https://feed.test/');
 assert.equal(data.keyId,'ccvv-release-1');
 assert.equal(data.runs[0].conclusion,'success');
});

test('release API refuses to dispatch when the public release index is unavailable',async()=>{
 const fake=async(url)=>{
  if(url.endsWith('/healthz'))return new Response(JSON.stringify({status:'ok'}),{status:200});
  if(url.endsWith('/v1/public-key'))return new Response(JSON.stringify({keyId:'ccvv-release-1',publicKey:'-----BEGIN PUBLIC KEY-----\\ntest\\n-----END PUBLIC KEY-----'}),{status:200});
  if(url.endsWith('/release-index.json'))return new Response('not found',{status:404});
  throw Error('unexpected endpoint '+url);
 };
 const response=await releaseHandler(request('POST',{
  version:'0.4.0-alpha.3',channel:'stable',releaseStage:'alpha',sourceSequence:3,
  notes:'Add automated release center and signer.',worker:true,rollbackCompatible:true
 }),store,env,fake);
 assert.equal(response.status,503);
 assert.equal((await response.json()).error,'RELEASE_FEED_UNAVAILABLE');
});

test('release API rejects a release stage outside the controlled maturity levels',async()=>{
 const response=await releaseHandler(request('POST',{
  version:'0.4.0-alpha.3',channel:'stable',releaseStage:'preview',sourceSequence:3,
  notes:'Add automated release center and signer.',worker:true,rollbackCompatible:true
 }),store,env,async()=>{throw Error('must not call GitHub');});
 assert.equal(response.status,400);
 assert.equal((await response.json()).error,'RELEASE_STAGE_INVALID');
});

test('release API rejects a request without rollback attestation',async()=>{
 const response=await releaseHandler(request('POST',{
  version:'0.4.0-alpha.3',channel:'stable',releaseStage:'alpha',sourceSequence:3,
  notes:'Add automated release center and signer.',worker:true,rollbackCompatible:false
 }),store,env,async()=>{throw Error('must not call GitHub');});
 assert.equal(response.status,400);
 assert.equal((await response.json()).error,'ROLLBACK_ATTESTATION_REQUIRED');
});

test('release API requires administrator authentication',async()=>{
 const req=new Request('http://localhost:3000/api/releases',{method:'GET'});
 const response=await releaseHandler(req,store,env,async()=>{throw Error('must not call GitHub');});
 assert.equal(response.status,403);
});
