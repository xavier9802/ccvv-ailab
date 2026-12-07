import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,rm,symlink,lstat} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {generateKeyPairSync} from 'node:crypto';
import {nativeLayout} from '../../packages/contracts/native-layout.mjs';
import {stageNative} from '../../scripts/stage-native.mjs';
import {buildPackage,inspectPackage,extractPackage} from '../../packages/contracts/npkg2.mjs';
import {specFrom,nativeArgs,prepareNativeCache,requireNativeV5Policy,databaseBootstrap,nativeCommand} from '../../services/selfhost-worker/installer-engine.mjs';
test('legacy and bounded nested layout',()=>{
  assert.deepEqual(nativeLayout(),{entrypoint:'server.js',root:'',cache:'.next/cache'});
  assert.deepEqual(nativeLayout('apps/web/server.js'),{entrypoint:'apps/web/server.js',root:'apps/web',cache:'apps/web/.next/cache'});
  for(const v of [null,'','/server.js','../server.js','apps/../server.js','apps/.next/server.js','apps/node_modules/server.js','apps/web/evil.js','apps\\web\\server.js','app:other/server.js','a'.repeat(201)+'/server.js'])assert.throws(()=>nativeLayout(v),/NATIVE_ENTRYPOINT_INVALID/);
});
async function fixture(t,nested=true){
  const d=await mkdtemp(join(tmpdir(),'native-layout-'));t.after(()=>rm(d,{recursive:true,force:true}));
  const p=join(d,'project'),entry=nested?'apps/web/server.js':'server.js';
  for(const dir of ['.next/static','public','licenses','.next/standalone/'+(nested?'apps/web':'')])await mkdir(join(p,dir),{recursive:true});
  await writeFile(join(p,'.next/standalone',entry),'console.log("fixture")');
  await writeFile(join(p,'.next/static','chunk.js'),'static asset');
  await writeFile(join(p,'public','icon.txt'),'public asset');
  await writeFile(join(p,'licenses','NOTICE'),'test license');
  const sbom=join(d,'sbom.json');await writeFile(sbom,JSON.stringify({spdxVersion:'SPDX-2.3',packages:[]}));
  return {d,p,sbom,entry,stage:join(d,'stage')};
}
for(const nested of [false,true])test('stage '+(nested?'nested':'single-root')+' standalone and assets',async t=>{
  const f=await fixture(t,nested),l=await stageNative(f.p,f.stage,f.sbom,f.entry);
  assert.equal(await readFile(join(f.stage,'payload',l.entrypoint),'utf8'),'console.log("fixture")');
  assert.equal(await readFile(join(f.stage,'payload',l.root,'.next/static/chunk.js'),'utf8'),'static asset');
  assert.equal(await readFile(join(f.stage,'payload',l.root,'public/icon.txt'),'utf8'),'public asset');
  await assert.rejects(stageNative(f.p,f.stage,f.sbom,f.entry),/EEXIST/);
});
test('stage rejects symlink entry and unsafe stage location',async t=>{
  const f=await fixture(t);await assert.rejects(stageNative(f.p,join(f.p,'stage'),f.sbom,f.entry),/STAGE_LOCATION_INVALID/);
  await rm(join(f.p,'.next/standalone',f.entry));await symlink('/etc/passwd',join(f.p,'.next/standalone',f.entry));
  await assert.rejects(stageNative(f.p,f.stage,f.sbom,f.entry),/NATIVE_ENTRYPOINT_NOT_FILE/);
  await assert.rejects(lstat(f.stage),/ENOENT/);
});
test('signed nested layout round trip and constrained runtime command',async t=>{
  const f=await fixture(t);await stageNative(f.p,f.stage,f.sbom,f.entry);
  const {privateKey,publicKey}=generateKeyPairSync('ed25519');
  const m={id:'com.test.web',slug:'web',version:'1.0.0',name:'Fixture',description:'Test',kind:'native',basePath:'/apps/web',platform:'0.4.x',runtime:'ailab-node22-v1',runtimeDigest:'a'.repeat(64),arch:'linux/amd64',memoryMiB:256,cpu:0.3,stateless:true,entrypoint:f.entry};
  const policy={keys:[{id:'test',publicKey:publicKey.export({type:'spki',format:'pem'}),appIds:[m.id]}],runtimes:{'ailab-node22-v1':'registry.example/ailab/runtime@sha256:'+m.runtimeDigest}};
  const pack=(manifest,out)=>buildPackage({root:f.stage,manifest,keyId:'test',privateKey:privateKey.export({type:'pkcs8',format:'pem'}),out:join(f.d,out)});
  await assert.rejects(pack({...m,entrypoint:'apps/missing/server.js'},'missing.npkg'),/NPKG_REQUIRED_FILES/);
  await assert.rejects(pack({...m,entrypoint:'../server.js'},'bad.npkg'),/NATIVE_ENTRYPOINT_INVALID/);
  await pack(m,'app.npkg');const path=join(f.d,'app.npkg'),info=await inspectPackage(path,policy);await extractPackage(path,info,join(f.d,'extracted'));
  const spec=specFrom(info,policy),args=nativeArgs(spec,'instance','/opt/ailab');
  assert.equal(spec.entrypoint,f.entry);assert.equal(args[args.indexOf('--workdir')+1],'/app/apps/web');assert.equal(args.at(-1),'/app/apps/web/server.js');
  assert.ok(args.includes('/app/apps/web/.next/cache:rw,nosuid,noexec,size=32m,uid=1000,gid=1000'));assert.ok(args.includes('--read-only'));assert.ok(!args.includes('--privileged'));
});

test('native cache mount refuses package-controlled symlinks',async t=>{
 const root=await mkdtemp(join(tmpdir(),'native-cache-path-'));t.after(()=>rm(root,{recursive:true,force:true}));
 await mkdir(join(root,'payload'));await mkdir(join(root,'target'));await symlink(join(root,'target'),join(root,'payload','.next'));
 await assert.rejects(prepareNativeCache(join(root,'payload'),'server.js'),/NATIVE_CACHE_PATH_UNSAFE/);
 await rm(join(root,'payload','.next'));assert.equal(await prepareNativeCache(join(root,'payload'),'server.js'),join(root,'payload','.next/cache'));
 await rm(join(root,'payload','.next/cache'),{recursive:true});await symlink(join(root,'target'),join(root,'payload','.next/cache'));
 await assert.rejects(prepareNativeCache(join(root,'payload'),'server.js'),/NATIVE_CACHE_PATH_UNSAFE/);
});
test('V5 install requires reviewed host readiness without blocking legacy V2',()=>{
 requireNativeV5Policy({index:{format:2,manifest:{}}},{});
 for(const index of [{format:3,manifest:{}},{format:2,manifest:{entrypoint:'apps/web/server.js'}}]){
  assert.throws(()=>requireNativeV5Policy({index},{}),/NATIVE_V5_HOST_READINESS_REQUIRED/);
  requireNativeV5Policy({index},{enableNativeV5:true});
 }
});

test('V3 database bootstrap does not expose credential values in Docker metadata',()=>{
 const spec={packageFormat:3,appId:'com.example.notes',database:'postgresql',entrypoint:'apps/web/server.js'};
 const script=Buffer.from(databaseBootstrap(spec).split(',')[1],'base64').toString();
 assert.ok(script.includes("readFileSync('/run/ailab-db-url'"));assert.ok(script.includes('process.env.DATABASE_URL=url'));assert.ok(script.includes('AILAB_DATABASE_URL_INVALID'));
 assert.deepEqual(nativeCommand(spec),['--import',databaseBootstrap(spec),'/app/apps/web/server.js']);
 assert.deepEqual(nativeCommand({...spec,packageFormat:undefined}),['/app/apps/web/server.js']);
});
