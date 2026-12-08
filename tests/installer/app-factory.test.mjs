import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,writeFile,rm,realpath} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {approvedRuntime,nativeManifest,validateFactoryManifest,assertUpgrade} from '../../packages/contracts/app-factory.mjs';
import {validateWebManifest} from '../../packages/contracts/app-pwa.mjs';
import {createNativeStarter} from '../../scripts/app-factory-starter.mjs';
import {runFactory} from '../../scripts/app-factory.mjs';
import {validateSigningIntent} from '../../scripts/app-factory-sign.mjs';
const policy={runtimes:{'ailab-node22-v1':'registry.example/runtime@sha256:'+'a'.repeat(64)}};
const input={id:'com.test.factory',slug:'factory',name:'Factory fixture',policy};
test('factory reuses canonical ABI and strict runtime digest',()=>{
 const m=nativeManifest(input);assert.equal(m.platform,'0.5.x');assert.equal(m.basePath,'/apps/factory');
 assert.throws(()=>approvedRuntime({}),/NOT_APPROVED/);
 assert.throws(()=>approvedRuntime({runtimes:{'ailab-node22-v1':'registry.example/runtime@sha256:'+'0'.repeat(64)}}),/NOT_APPROVED/);
 assert.throws(()=>validateFactoryManifest({...m,platform:'0.6.x'}),/ABI_REQUIRED/);
 assert.throws(()=>validateFactoryManifest({...m,unknown:true}),/RUNTIME_PROFILE_INVALID/);
 assert.throws(()=>assertUpgrade(m,m),/VERSION_REQUIRED/);
 assert.throws(()=>assertUpgrade(m,nativeManifest({...input,id:'com.test.other',version:'2.0.0'})),/IDENTITY_CHANGED/);
 assert.equal(assertUpgrade(m,{...m,version:'1.1.0'}).requiresReview,false);
 assert.equal(assertUpgrade(m,{...m,version:'2.0.0',stateless:false,database:'postgresql'}).requiresReview,true);
});
test('starter creates valid scoped PWA, no credentials, and refuses overwrite',async t=>{
 const d=await mkdtemp(join(await realpath(tmpdir()),'app-factory-'));t.after(()=>rm(d,{recursive:true,force:true}));
 const destination=join(d,'app'),r=await createNativeStarter({...input,destination});
 assert.equal(r.status,'SCAFFOLDED');
 const read=n=>readFile(join(destination,n),'utf8');
 const m=JSON.parse(await read('manifest.json'));validateFactoryManifest(m);
 assert.equal(validateWebManifest(JSON.parse(await read('public/manifest.webmanifest')),m.basePath,'https://fixture.invalid'),true);
 assert.match(await read('public/sw.js'),/u.origin!==self.location.origin/);assert.match(await read('public/sw.js'),/r.method!=='GET'/);
 for(const size of [192,512]){const b=await readFile(join(destination,'public/icons/icon-'+size+'.png'));assert.equal(b.readUInt32BE(16),size);assert.equal(b.readUInt32BE(20),size)}
 await assert.rejects(createNativeStarter({...input,destination}),/EEXIST/);
 assert.equal((await runFactory(['validate',join(destination,'manifest.json')])).status,'VALID_DECLARATIONS');
 await assert.rejects(runFactory(['doctor',destination,'.',join(destination,'manifest.json')]),/EXACTLY_ONE_LOCKFILE/);
 await writeFile(join(destination,'package-lock.json'),JSON.stringify({lockfileVersion:3,packages:{'':{name:'factory'}}}));
 assert.equal((await runFactory(['doctor',destination,'.',join(destination,'manifest.json')])).ready,true);
 await assert.rejects(runFactory(['build',destination,'.',join(destination,'manifest.json'),join(d,'missing-sbom.json'),join(d,'out')]),/LICENSE_REVIEW_REQUIRED/);
});
test('signing intent exact binding and expiry, no production key in agent CLI',async()=>{
 const m=nativeManifest(input),now=1000,valid={format:1,appId:m.id,version:m.version,keyId:'fixture',reviewSha256:'b'.repeat(64),issuedAt:now-10,expiresAt:now+10};
 assert.equal(validateSigningIntent(valid,m,now),valid);
 for(const bad of [{...valid,appId:'com.test.other'},{...valid,version:'2.0.0'},{...valid,expiresAt:now},{...valid,reviewSha256:'b'.repeat(63)},{...valid,expiresAt:now+90000},{...valid,privateKey:'forbidden'}])assert.throws(()=>validateSigningIntent(bad,m,now),/INTENT_INVALID/);
 await assert.rejects(runFactory(['sign','key']),/USAGE/);
});
