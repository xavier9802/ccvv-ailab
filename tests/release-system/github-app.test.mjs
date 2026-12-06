import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync} from 'node:crypto';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createInstallationToken,githubApi} from '../../apps/platform-web/lib/github-app.mjs';

test('GitHub App helper requests a narrowly scoped installation token',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'ccvv-ghapp-test-'));
 try{
  const pair=generateKeyPairSync('rsa',{modulusLength:2048}),file=join(dir,'app.pem');
  await writeFile(file,pair.privateKey.export({format:'pem',type:'pkcs8'}),{mode:0o600});
  const env={NP_RELEASE_GITHUB_APP_ID:'12345',NP_RELEASE_GITHUB_INSTALLATION_ID:'67890',NP_RELEASE_GITHUB_PRIVATE_KEY_FILE:file};
  let seen;
  const fake=async(url,options)=>{seen={url,options};return new Response(JSON.stringify({token:'ghs_test',permissions:{contents:'write',pull_requests:'write'}}),{status:201,headers:{'content-type':'application/json'}});};
  const token=await createInstallationToken('xavier9802/ccvv-ailab-releases',{contents:'write',pull_requests:'write'},env,fake);
  assert.equal(token,'ghs_test');
  assert.match(seen.url,/app\/installations\/67890\/access_tokens$/);
  const body=JSON.parse(seen.options.body);
  assert.deepEqual(body.repositories,['ccvv-ailab-releases']);
  assert.deepEqual(body.permissions,{contents:'write',pull_requests:'write'});
 }finally{await rm(dir,{recursive:true,force:true});}
});

test('GitHub API helper handles 204 dispatch responses',async()=>{
 const result=await githubApi('token','/repos/xavier9802/ccvv-ailab/actions/workflows/release-v2.yml/dispatches',{
  method:'POST',body:{ref:'main',inputs:{version:'0.4.0-alpha.3'}}
 },async(url,options)=>{assert.equal(options.method,'POST');return new Response(null,{status:204});});
 assert.equal(result,null);
});
