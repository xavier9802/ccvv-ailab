// Two-runner acceptance: generated real Next app, actual npm SBOM, tar transport,
// fixture key generated only on signing runner. Never a production release.
import assert from 'node:assert/strict';
import {mkdir,writeFile,readFile,realpath,mkdtemp,rm} from 'node:fs/promises';
import {join,dirname,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {spawnSync,spawn} from 'node:child_process';
import {createServer} from 'node:net';
import {generateKeyPairSync} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {createNativeStarter} from '../../scripts/app-factory-starter.mjs';
import {runFactory} from '../../scripts/app-factory.mjs';
import {autoSign} from '../../scripts/app-factory-auto-sign.mjs';
import {checkSbom} from '../../scripts/app-factory-license.mjs';
import {inspectPackage,extractPackage} from '../../packages/contracts/npkg2.mjs';
const repo=resolve(dirname(fileURLToPath(import.meta.url)),'../..');
const [op,folder]=process.argv.slice(2),root=resolve(folder);
const id='com.test.factoryestimate',slug='factoryestimate',runtime={'ailab-node22-v1':'registry.example/runtime@sha256:'+'a'.repeat(64)};
const request={appId:id,version:'1.0.0',repository:'fixture/estimate',commit:'b'.repeat(40),requestId:'00000000-0000-4000-8000-000000000002'};
const source={id:123,full_name:request.repository,default_branch:'main',commit:request.commit};
const autoPolicy={format:1,grants:[{appId:id,repository:request.repository,repositoryId:123,slug,keyId:'fixture',capabilities:{allowConfiguration:false,allowDatabase:false,allowDbSchema:false,allowStatefulUpgrade:false,allowStorage:false}}]};
function cmd(exe,args,cwd){const r=spawnSync(exe,args,{cwd,encoding:'utf8',timeout:600000,maxBuffer:16*1024*1024});if(r.status!==0)throw Error(exe+' '+args[0]+' failed: '+r.stderr?.slice(-2000));return r.stdout}
// Test-only scoped exception; never exported into the production policy.
const reviewedFixtureDependencies=new Set([
 '@img/sharp-libvips-linux-x64@1.3.5|LGPL-3.0-or-later',
 '@img/sharp-libvips-linuxmusl-x64@1.3.5|LGPL-3.0-or-later',
 '@img/sharp-wasm32@0.35.6|Apache-2.0 AND LGPL-3.0-or-later AND MIT',
 'caniuse-lite@1.0.30001832|CC-BY-4.0'
]);
const fixtureReviews=doc=>doc.packages.filter(p=>reviewedFixtureDependencies.has(p.name+'@'+p.versionInfo+'|'+p.licenseDeclared)).map(p=>({appId:id,name:p.name,version:p.versionInfo,license:p.licenseDeclared,reviewer:'fixture-acceptance',reason:'Exercise exact exception machinery on non-distributed test fixture',evidence:'npm SPDX declaration; test only, no production rights approval',scope:'fixture-only',expires:'2099-12-31'}));
const checkFixtureSbom=doc=>checkSbom(doc,{appId:id,reviews:fixtureReviews(doc),fixture:true});
const pause=ms=>new Promise(r=>setTimeout(r,ms));
if(op==='build'){
 await mkdir(root);const app=join(root,'source'),prepared=join(root,'prepared');
 const {manifest}=await createNativeStarter({destination:app,id,slug,name:'工时预算工具',policy:{runtimes:runtime}});
 await mkdir(join(app,'app/api/estimate'),{recursive:true});
 await writeFile(join(app,'lib/estimate.mjs'),"export function estimate(hours,rate){if(!Number.isFinite(hours)||!Number.isFinite(rate)||hours<0||hours>10000||rate<0||rate>100000)throw Error('invalid input');return Math.round(hours*rate*100)/100}\n");
 await writeFile(join(app,'app/api/estimate/route.js'),"import {estimate} from '../../../lib/estimate.mjs';export async function POST(req){try{const {hours,rate}=await req.json();return Response.json({total:estimate(hours,rate)})}catch{return Response.json({error:'invalid input'},{status:400})}}\n");
 await writeFile(join(app,'app/page.tsx'),`'use client';import {useState} from 'react';export default function Page(){const [hours,H]=useState(2),[rate,R]=useState(100),[result,S]=useState('');return <main><h1>工时预算工具</h1><label>工时<input type="number" value={hours} onChange={e=>H(Number(e.target.value))}/></label><label>时薪<input type="number" value={rate} onChange={e=>R(Number(e.target.value))}/></label><button onClick={async()=>{const r=await fetch('/apps/factoryestimate/api/estimate',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({hours,rate})});const j=await r.json();S(r.ok?String(j.total):'输入错误')}}>计算</button><output>{result}</output></main>}\n`);
 const pkg=JSON.parse(await readFile(join(app,'package.json'),'utf8'));pkg.scripts.test='node --test tests/estimate.test.mjs';await writeFile(join(app,'package.json'),JSON.stringify(pkg,null,2));
 await mkdir(join(app,'tests'));await writeFile(join(app,'tests/estimate.test.mjs'),"import test from 'node:test';import assert from 'node:assert/strict';import {estimate} from '../lib/estimate.mjs';test('business total and invalid input',()=>{assert.equal(estimate(2.5,120),300);assert.throws(()=>estimate(-1,120));assert.throws(()=>estimate('2',120));});\n");
 cmd('npm',['install','--package-lock-only','--ignore-scripts','--no-audit','--no-fund'],app);
 cmd('npm',['ci','--no-audit','--no-fund'],app);cmd('npm',['run','typecheck'],app);cmd('npm',['test'],app);
 const sbom=join(root,'sbom.json'),raw=cmd('npm',['sbom','--omit=dev','--sbom-format=spdx'],app);
 await writeFile(sbom,raw);const checked=checkFixtureSbom(JSON.parse(raw));console.log('Actual npm SPDX gate:',checked);
 // This fixture has no distribution authorization. The actual SPDX is retained
 // for dependency validation; its notice is explicitly test-only.
 await writeFile(join(app,'licenses/NOTICE'),'FIXTURE ONLY - NOT APPROVED FOR DISTRIBUTION\n');
 const review=await runFactory(['build',app,'.',join(app,'manifest.json'),sbom,prepared]);assert.equal(review.status,'PREPARED_NOT_SIGNED');
 await writeFile(join(root,'committed-manifest.json'),JSON.stringify(manifest));
 cmd('tar',['-C',root,'-czf',join(root,'prepared.tar.gz'),'prepared'],repo);
 console.log('PASS: real application business tests and actual SPDX, prepared archive without signing key');
}else if(op==='sign'){
 const prepared=join(root,'verified');cmd('python3',[join(repo,'infra/app-factory/unpack-prepared.py'),join(root,'prepared.tar.gz'),prepared],repo);
 checkFixtureSbom(JSON.parse(await readFile(join(prepared,'stage/sbom.spdx.json'),'utf8')));
 const manifest=JSON.parse(await readFile(join(root,'committed-manifest.json'),'utf8'));
 const {privateKey,publicKey}=generateKeyPairSync('ed25519'),policy={keys:[{id:'fixture',appIds:[id],publicKey:publicKey.export({type:'spki',format:'pem'})}],runtimes:runtime};
 const d=await mkdtemp(join(await realpath(tmpdir()),'factory-sign-fixture-'));let child;
 try{
  const keyFile=join(d,'key.pem'),trustPolicyFile=join(d,'policy.json'),out=join(d,'test.npkg');
  await writeFile(keyFile,privateKey.export({format:'pem',type:'pkcs8'}),{mode:0o600});await writeFile(trustPolicyFile,JSON.stringify(policy));
  const signed=await autoSign({request,source,autoPolicy,trustPolicy:policy,trustPolicyFile,prepared,keyFile,out,committedManifest:manifest});
  assert.equal((await runFactory(['inspect',out,trustPolicyFile])).sha256,signed.sha256);
  const info=await inspectPackage(out,policy),dest=join(d,'extracted');await extractPackage(out,info,dest);
  const server=createServer();await new Promise((r,j)=>{server.once('error',j);server.listen(0,'127.0.0.1',r)});const port=server.address().port;await new Promise(r=>server.close(r));
  const entry=join(dest,'payload',info.index.manifest.entrypoint),base=manifest.basePath,origin='http://127.0.0.1:'+port;
  child=spawn(process.execPath,[entry],{cwd:dirname(entry),env:{PATH:process.env.PATH,PORT:String(port),HOSTNAME:'127.0.0.1',NODE_ENV:'production',AILAB_APP_ID:id,AILAB_APP_VERSION:manifest.version,AILAB_BASE_PATH:base},stdio:'inherit'});
  let health;for(let i=0;i<60;i++){try{const r=await fetch(origin+base+'/api/health',{signal:AbortSignal.timeout(1000)});if(r.ok){health=await r.json();break}}catch{}await pause(250)}
  assert.equal(health?.appId,id);assert.equal(health?.version,manifest.version);
  const result=await fetch(origin+base+'/api/estimate',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({hours:2.5,rate:120})});assert.equal(result.status,200);assert.equal((await result.json()).total,300);
  const invalid=await fetch(origin+base+'/api/estimate',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({hours:-1,rate:120})});assert.equal(invalid.status,400);
  assert.equal((await fetch(origin+base)).status,200);assert.equal((await fetch(origin+manifest.pwa.manifest)).status,200);
  console.log('PASS: independent runner artifact transfer, fixture auto-sign, verified real Next business API, health and invalid-input rejection');
 }finally{if(child){child.kill('SIGTERM');await Promise.race([new Promise(r=>child.once('exit',r)),pause(2000)]);if(child.exitCode===null)child.kill('SIGKILL')}await rm(d,{recursive:true,force:true})}
}else throw Error('usage: build|sign DIRECTORY');
