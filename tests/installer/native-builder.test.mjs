import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdir,mkdtemp,writeFile,readFile,rm,symlink,lstat} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {generateKeyPairSync} from 'node:crypto';
import {doctor,prepare,seal} from '../../scripts/native-builder.mjs';
import {inspectPackage,shaFile} from '../../packages/contracts/npkg2.mjs';
const manifest={id:'com.test.builder',slug:'builder',version:'1.0.0',name:'Builder fixture',description:'Synthetic test only',kind:'native',platform:'0.5.x',basePath:'/apps/builder',runtime:'ailab-node22-v1',runtimeDigest:'a'.repeat(64),arch:'linux/amd64',memoryMiB:256,cpu:0.3,stateless:true,pwa:{manifest:'/apps/builder/manifest.webmanifest',serviceWorker:'/apps/builder/sw.js'}};
async function fixture(t){
 const d=await mkdtemp(join(tmpdir(),'native-builder-'));t.after(()=>rm(d,{recursive:true,force:true}));
 const root=join(d,'repo');await mkdir(root);const p=root;
 const put=(n,b)=>writeFile(join(p,n),typeof b==='string'?b:JSON.stringify(b));
 await put('package.json',{name:'fixture',dependencies:{next:'16.5.0'},scripts:{build:'next build'}});
 await put('package-lock.json',{lockfileVersion:3,packages:{'':{name:'fixture'}}});
 await put('next.config.mjs','export default {output:"standalone"}');
 for(const dir of ['.next/static','.next/standalone','public','licenses'])await mkdir(join(p,dir),{recursive:true});
 await put('.next/required-server-files.json',{config:{output:'standalone',basePath:manifest.basePath,outputFileTracingRoot:p}});
 await put('.next/standalone/server.js','// synthetic fixture');
 await put('.next/static/chunk.js','fixture');
 await put('public/manifest.webmanifest',{name:'Fixture',display:'standalone',id:manifest.basePath+'/',scope:manifest.basePath+'/',start_url:manifest.basePath+'/',icons:[192,512].map(n=>({src:manifest.basePath+'/icon'+n+'.png',sizes:n+'x'+n,type:'image/png'}))});
 await put('public/sw.js','self.addEventListener("install",()=>{});');await put('public/icon192.png','fixture');await put('public/icon512.png','fixture');await put('licenses/NOTICE','test only');
 const sbom=join(d,'sbom.json');await writeFile(sbom,JSON.stringify({spdxVersion:'SPDX-2.3',packages:[{name:'synthetic-fixture',licenseDeclared:'MIT'}]}));
 const args={workspace:root,project:'.',manifest,sbom,out:join(d,'prepared')};
 const {privateKey,publicKey}=generateKeyPairSync('ed25519');const keyFile=join(d,'sign.pem'),policyFile=join(d,'policy.json');
 await writeFile(keyFile,privateKey.export({type:'pkcs8',format:'pem'}),{mode:0o600});
 const policy={keys:[{id:'fixture',publicKey:publicKey.export({type:'spki',format:'pem'}),appIds:[manifest.id]}],runtimes:{'ailab-node22-v1':'registry.example/ailab/runtime@sha256:'+manifest.runtimeDigest}};
 await writeFile(policyFile,JSON.stringify(policy));
 return {d,p,put,args,keyFile,policyFile,policy};
}
test('doctor detects lock and rejects workspace escape, ambiguity and missing Next contract',async t=>{
 const f=await fixture(t);const plan=await doctor(f.args);assert.equal(plan.manager,'npm');assert.equal(plan.ready,true);assert.equal(plan.lockSha256,await shaFile(join(f.p,'package-lock.json')));
 await assert.rejects(doctor({...f.args,project:'..'}),/PROJECT_OUTSIDE_WORKSPACE/);
 await f.put('pnpm-lock.yaml','fixture');await assert.rejects(doctor(f.args),/EXACTLY_ONE_LOCKFILE/);await rm(join(f.p,'pnpm-lock.yaml'));
 await f.put('package.json',{dependencies:{next:'16.5.0'},scripts:{build:'next build'},packageManager:'pnpm@10.11.0'});await assert.rejects(doctor(f.args),/PIN_MISMATCH/);
 await f.put('package.json',{dependencies:{next:'16.5.0'},scripts:{build:'next build'}});await rm(join(f.p,'public/sw.js'));assert.deepEqual((await doctor(f.args)).missing,['public/sw.js']);
});
test('reviewed stage, exact key policy, tampering and complete package verification',async t=>{
 const f=await fixture(t);
 const report=await prepare(f.args);assert.equal(report.mode,'existing-build');assert.equal(report.entrypoint,'server.js');assert.ok(report.fileCount>=7);
 const sealArgs={prepared:f.args.out,reviewSha256:report.reviewSha256,policyFile:f.policyFile,keyId:'fixture',keyFile:f.keyFile,out:join(f.d,'app.npkg')};
 await assert.rejects(seal({...sealArgs,reviewSha256:'b'.repeat(64)}),/REVIEW_DIGEST/);
 const linkKey=join(f.d,'link.pem');await symlink(f.keyFile,linkKey);await assert.rejects(seal({...sealArgs,keyFile:linkKey}),/INPUT_FILE_INVALID/);
 const staged=join(f.args.out,'stage/payload/server.js'),original=await readFile(staged);await writeFile(staged,'tampered');await assert.rejects(seal(sealArgs),/STAGE_CHANGED/);await writeFile(staged,original);
 await writeFile(f.policyFile,JSON.stringify({...f.policy,runtimes:{}}));await assert.rejects(seal(sealArgs),/RUNTIME_NOT_APPROVED/);await writeFile(f.policyFile,JSON.stringify(f.policy));
 const result=await seal(sealArgs);assert.equal(result.sha256,await shaFile(sealArgs.out));assert.equal(result.packageDigest,report.indexSha256);assert.equal((await inspectPackage(sealArgs.out,f.policy)).index.manifest.id,manifest.id);
 await assert.rejects(seal(sealArgs),/OUTPUT_INVALID/);
});
test('PWA scope and missing icon fail before signing and output cleaned',async t=>{
 const f=await fixture(t);await rm(join(f.p,'public/icon512.png'));await assert.rejects(prepare(f.args));await assert.rejects(lstat(f.args.out),/ENOENT/);
});
test('reject stage output inside source or unreviewed empty SBOM',async t=>{
 const f=await fixture(t);await assert.rejects(prepare({...f.args,out:join(f.p,'out')}),/OUTPUT_INSIDE_WORKSPACE/);
 await writeFile(f.args.sbom,JSON.stringify({spdxVersion:'SPDX-2.3',packages:[]}));await assert.rejects(prepare(f.args),/NONEMPTY_REVIEWED_SBOM/);
});
