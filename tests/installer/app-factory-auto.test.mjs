import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,readFile,rm,realpath,copyFile,mkdir} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {generateKeyPairSync} from 'node:crypto';
import {autoGrant,bindSource,bindManifest} from '../../packages/contracts/app-factory-auto.mjs';
import {nativeManifest} from '../../packages/contracts/app-factory.mjs';
import {versionGate} from '../../scripts/app-factory-request.mjs';
import {checkSbom} from '../../scripts/app-factory-license.mjs';
import {requestRelease,fetchRelease,matchingRun} from '../../scripts/app-factory-release-client.mjs';
import {buildPackage,inspectPackage,shaFile} from '../../packages/contracts/npkg2.mjs';
const request={requestId:'00000000-0000-4000-8000-000000000001',repository:'fixture/source',commit:'b'.repeat(40),appId:'com.fixture.auto',version:'1.0.1'};
const source={id:123,full_name:request.repository,default_branch:'main',commit:request.commit};
const caps={allowConfiguration:false,allowDatabase:false,allowDbSchema:false,allowStatefulUpgrade:false,allowStorage:false};
const grant={appId:request.appId,repository:request.repository,repositoryId:source.id,slug:'auto',keyId:'fixture',capabilities:caps};
const policy={format:1,grants:[grant]};
const trust={keys:[{id:'fixture',appIds:[request.appId]}],runtimes:{'ailab-node22-v1':'registry.example/runtime@sha256:'+'a'.repeat(64)}};
const m=nativeManifest({id:request.appId,slug:'auto',name:'Fixture',version:request.version,policy:trust});
test('auto signing binds repository ID, main commit, app version and granted capabilities',()=>{
 assert.equal(autoGrant(policy,request),grant);bindSource(request,grant,source);
 assert.throws(()=>autoGrant(policy,{...request,repository:'other/source'}),/NOT_AUTHORIZED/);
 assert.throws(()=>autoGrant({format:1,grants:[grant,grant]},request),/POLICY_INVALID/);
 for(const bad of [{...source,id:999},{...source,commit:'c'.repeat(40)},{...source,default_branch:'dev'}])assert.throws(()=>bindSource(request,grant,bad),/SOURCE_IDENTITY/);
 assert.equal(bindManifest(request,grant,m,trust).tag,'app-auto-v1.0.1');
 assert.throws(()=>bindManifest(request,grant,{...m,version:'1.0.2'},trust),/MANIFEST_BINDING/);
 assert.throws(()=>bindManifest(request,grant,{...m,configuration:[{name:'APP_KEY',secret:true,required:true}]},trust),/CAPABILITY_DENIED/);
 assert.throws(()=>bindManifest(request,grant,{...m,storage:{quotaMiB:64,cache:false}},trust),/CAPABILITY_DENIED/);
 assert.throws(()=>bindManifest(request,grant,m,{...trust,keys:[]}),/AUTO_PUBLISHER/);
 assert.equal(versionGate(grant,'refs/tags/app-auto-v1.0.0\n','1.0.1'),true);
 for(const v of ['1.0.0','0.9.9'])assert.throws(()=>versionGate(grant,'refs/tags/app-auto-v1.0.0',v),/VERSION_NOT_NEW/);
});
test('SBOM gate rejects unapproved and unknown dependencies',()=>{
 const doc={spdxVersion:'SPDX-2.3',documentDescribes:['SPDXRef-root'],packages:[{SPDXID:'SPDXRef-root',name:'app',versionInfo:'1.0.0',licenseDeclared:'UNLICENSED'},{SPDXID:'SPDXRef-dep',name:'dep',versionInfo:'2.0.0',licenseDeclared:'MIT'}]};
 assert.equal(checkSbom(doc).packages,2);
 for(const licenseDeclared of ['NOASSERTION','GPL-3.0-only','MIT OR GPL-3.0-only'])assert.throws(()=>checkSbom({...doc,packages:[doc.packages[0],{...doc.packages[1],licenseDeclared}]}),/LICENSE_REVIEW_REQUIRED/);
});
test('release client verifies fixed private controller and downloads exact fully verified artifact',async t=>{
 const root=await mkdtemp(join(await realpath(tmpdir()),'factory-client-'));t.after(()=>rm(root,{recursive:true,force:true}));
 const c={format:1,controlRepo:'fixture/control',controlRepoId:234,controlCommit:'c'.repeat(40)},output=join(root,'delivery');
 const pair=generateKeyPairSync('ed25519'),p={...trust,keys:[{...trust.keys[0],publicKey:pair.publicKey.export({type:'spki',format:'pem'})}]};
 const stage=join(root,'stage');await mkdir(join(stage,'payload'),{recursive:true});await mkdir(join(stage,'licenses'));
 await writeFile(join(stage,'payload/server.js'),'// test only');await writeFile(join(stage,'licenses/NOTICE'),'test only');await writeFile(join(stage,'sbom.spdx.json'),'{}');
 const pack=join(root,'fixture.npkg');await buildPackage({root:stage,manifest:m,keyId:'fixture',privateKey:pair.privateKey.export({type:'pkcs8',format:'pem'}),out:pack,format:3});
 const info=await inspectPackage(pack,p),digest=await shaFile(pack);let dispatched,run;
 const call=(args,input)=>{
  if(args[0]==='api'&&args[1]==='repos/'+c.controlRepo)return JSON.stringify({id:c.controlRepoId,full_name:c.controlRepo,private:true,default_branch:'main'});
  if(args[0]==='api'&&args[1]==='repos/'+c.controlRepo+'/commits/main')return JSON.stringify({sha:c.controlCommit});
  if(args[0]==='api'&&args[1]==='-X'){dispatched=JSON.parse(input);return ''}
  if(args[0]==='api'&&args[1].includes('/runs?'))return JSON.stringify({workflow_runs:[run]});
  if(args[0]==='run')return '';throw Error('unexpected '+args.join(' '));
 };
 const result=await requestRelease({config:c,repository:request.repository,commit:request.commit,appId:request.appId,version:request.version,output,call});
 assert.equal(result.requestId,dispatched.inputs.request_id);assert.equal(dispatched.ref,'main');
 run={id:999,display_title:'app-sign '+result.requestId,head_sha:c.controlCommit,head_branch:'main',event:'workflow_dispatch',status:'completed',conclusion:'success'};
 assert.throws(()=>matchingRun([{...run,head_sha:'d'.repeat(40)}],{...request,requestId:result.requestId},c),/RUN_IDENTITY/);
 // The client's gh adapter is synchronous; write downloaded fixture bytes synchronously.
 const {writeFileSync,copyFileSync}=await import('node:fs');
 const download=(args,input)=>{
  if(args[0]!=='run')return call(args,input);
  const out=args.at(-1);copyFileSync(pack,join(out,'app.npkg'));
  writeFileSync(join(out,'app.npkg.sha256'),digest+'  app.npkg\n');
  writeFileSync(join(out,'sign-result.json'),JSON.stringify({requestId:result.requestId,sourceCommit:request.commit,sha256:digest,packageDigest:info.packageDigest,keyId:'fixture',status:'SIGNED_NOT_DEPLOYED'}));return '';
 };
 const delivered=await fetchRelease({output,policy:p,call:download,waitMs:0});assert.equal(delivered.sha256,digest);assert.equal(delivered.status,'VERIFIED_PACKAGE_NOT_DEPLOYED');
 assert.equal(await shaFile(delivered.package),digest);
});

test('trusted signer rejects manifest replacement even within authorized capabilities',async()=>{
 const {bindCommittedManifest}=await import('../../scripts/app-factory-auto-sign.mjs');
 assert.equal(bindCommittedManifest(m,Object.fromEntries(Object.entries(m).reverse())),true);
 for(const bad of [{...m,name:'changed'},{...m,entrypoint:'other/server.js'},{...m,cpu:.5},{...m,pwa:{...m.pwa,serviceWorker:'/apps/other/sw.js'}}])assert.throws(()=>bindCommittedManifest(m,bad),/COMMITTED_MANIFEST_MISMATCH/);
});
test('administrator bootstrap fails closed before remote writes for unapproved key and broad grants',async t=>{
 const {bootstrap}=await import('../../scripts/app-factory-bootstrap.mjs');
 const root=await mkdtemp(join(await realpath(tmpdir()),'factory-bootstrap-'));t.after(()=>rm(root,{recursive:true,force:true}));
 const a=generateKeyPairSync('ed25519'),b=generateKeyPairSync('ed25519');
 const keyFile=join(root,'key.pem'),sourceTokenFile=join(root,'token'),autoPolicyFile=join(root,'auto.json'),trustPolicyFile=join(root,'trust.json'),output=join(root,'config.json');
 await writeFile(keyFile,a.privateKey.export({type:'pkcs8',format:'pem'}),{mode:0o600});await writeFile(sourceTokenFile,'fixture-no-real-token',{mode:0o600});
 await writeFile(autoPolicyFile,JSON.stringify(policy));
 await writeFile(trustPolicyFile,JSON.stringify({...trust,keys:[{...trust.keys[0],publicKey:b.publicKey.export({type:'spki',format:'pem'})}]}));
 await assert.rejects(bootstrap({repository:'fixture/private-control',autoPolicyFile,trustPolicyFile,keyFile,sourceTokenFile,output,apply:true}),/TRUST_MISMATCH/);
 await assert.rejects(readFile(output),/ENOENT/);
});

test('private license review is exact, expires and cannot reuse fixture or unknown evidence',()=>{
 const doc={spdxVersion:'SPDX-2.3',documentDescribes:['SPDXRef-root'],packages:[{SPDXID:'SPDXRef-root',name:'app',versionInfo:'1.0.0',licenseDeclared:'UNLICENSED'},{SPDXID:'SPDXRef-dep',name:'libvips',versionInfo:'1.3.5',licenseDeclared:'LGPL-3.0-or-later'}]};
 const review={appId:m.id,evidence:'independent reviewed obligation record',expires:'2027-01-01',license:'LGPL-3.0-or-later',name:'libvips',reason:'private use only; independently reviewed',reviewer:'fixture-admin',scope:'private-first-party',version:'1.3.5'};
 const opts={appId:m.id,reviews:[review],now:new Date('2026-12-08T00:00:00Z')};
 assert.equal(checkSbom(doc,opts).reviewed.length,1);
 for(const r of [{...review,version:'1.3.6'},{...review,appId:'com.fixture.other'},{...review,expires:'2026-12-01'}])assert.throws(()=>checkSbom(doc,{...opts,reviews:[r]}),/LICENSE_REVIEW_REQUIRED/);
 assert.throws(()=>checkSbom(doc,{...opts,reviews:[{...review,scope:'fixture-only'}]}),/LICENSE_POLICY_INVALID/);
 assert.throws(()=>checkSbom({...doc,packages:[doc.packages[0],{...doc.packages[1],licenseDeclared:'NOASSERTION'}]},{...opts,reviews:[{...review,license:'NOASSERTION'}]}),/LICENSE_REVIEW_REQUIRED/);
});

test('publisher enrollment appends only one exact-scope key without changing the input policy',async t=>{
 const {prepareEnrollment}=await import('../../scripts/app-factory-enroll.mjs');
 const {createPrivateKey,createPublicKey,createHash}=await import('node:crypto');
 const {lstat}=await import('node:fs/promises');
 const root=await mkdtemp(join(await realpath(tmpdir()),'factory-enroll-'));t.after(()=>rm(root,{recursive:true,force:true}));
 const oldKey=generateKeyPairSync('ed25519');
 const baseline={keys:[{id:'existing',publicKey:oldKey.publicKey.export({type:'spki',format:'pem'}),appIds:['com.fixture.existing']}],runtimes:trust.runtimes};
 const policyFile=join(root,'trust.json'),repositoryFile=join(root,'repo.json'),destination=join(root,'secure');
 const raw=JSON.stringify(baseline,null,2)+'\n';await writeFile(policyFile,raw);await writeFile(repositoryFile,JSON.stringify({private:true,default_branch:'main',id:123,full_name:'fixture/source'}));
 const args={policyFile,repositoryFile,appId:m.id,slug:m.slug,keyId:'factory-new',destination};
 const report=await prepareEnrollment(args);assert.equal(report.status,'CANDIDATE_NOT_APPROVED_NOT_APPLIED');
 assert.equal(report.baselineSha256,createHash('sha256').update(raw).digest('hex'));assert.equal(await readFile(policyFile,'utf8'),raw);
 const candidate=JSON.parse(await readFile(join(destination,'installer-trust.candidate.json'),'utf8'));
 assert.deepEqual(candidate.keys[0],baseline.keys[0]);assert.deepEqual(candidate.runtimes,baseline.runtimes);assert.equal(candidate.keys.length,2);
 assert.deepEqual(candidate.keys[1].appIds,[m.id]);assert.equal(candidate.keys[1].allowDatabase,false);assert.equal(candidate.keys[1].allowStorage,false);
 const keyFile=join(destination,'publisher.pem');assert.equal((await lstat(keyFile)).mode&0o777,0o600);
 assert.equal(createPublicKey(createPrivateKey(await readFile(keyFile))).export({type:'spki',format:'pem'}),candidate.keys[1].publicKey);
 const a=JSON.parse(await readFile(join(destination,'auto-sign.json'),'utf8'));assert.equal(autoGrant(a,request).repositoryId,123);
 await assert.rejects(prepareEnrollment(args),/EEXIST/);
 await assert.rejects(prepareEnrollment({...args,appId:'com.fixture.existing',destination:join(root,'second')}),/EXISTING_AUTHORIZATION/);
 await writeFile(policyFile,JSON.stringify({...baseline,runtimes:{}}));await assert.rejects(prepareEnrollment({...args,destination:join(root,'third')}),/RUNTIME_NOT_APPROVED/);
});
