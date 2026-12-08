// Actual npm clean checkout build and signed NPKG3 candidate. Synthetic
// manifest/SBOM/key are test-only and never distributed as production evidence.
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,rm,realpath} from 'node:fs/promises';
import {join,resolve,dirname} from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath} from 'node:url';
import {spawnSync,spawn} from 'node:child_process';
import {createServer} from 'node:net';
import {generateKeyPairSync} from 'node:crypto';
import {doctor,prepare,seal} from '../../scripts/native-builder.mjs';
import {inspectPackage,extractPackage} from '../../packages/contracts/npkg2.mjs';
import {buildAppZip,inspectAppZip,extractAppZip} from '../../packages/contracts/app-zip.mjs';
import {inspectAppPackage,specFrom} from '../../services/selfhost-worker/installer-engine.mjs';
import {packageConfigurationPreview} from '../../apps/platform-web/lib/config-envelope-browser.mjs';
import {fixturePng} from './png-fixture.mjs';
const repo=resolve(dirname(fileURLToPath(import.meta.url)),'../..');
const root=await mkdtemp(join(tmpdir(),'ailab-npm-build-'));
let child;
const pause=ms=>new Promise(r=>setTimeout(r,ms));
try{
 const p=join(root,'source');await mkdir(p);const put=(name,value)=>writeFile(join(p,name),typeof value==='string'||Buffer.isBuffer(value)?value:JSON.stringify(value));
 const pkg=JSON.parse(await readFile(join(repo,'apps/notes/package.json'),'utf8'));
 const npm=spawnSync('npm',['--version'],{encoding:'utf8'});assert.equal(npm.status,0);
 await put('package.json',{name:'ailab-builder-fixture',version:'1.0.0',private:true,packageManager:'npm@'+npm.stdout.trim(),scripts:{build:'next build'},dependencies:pkg.dependencies});
 for(const dir of ['app/api/health','public','licenses'])await mkdir(join(p,dir),{recursive:true});
 await put('next.config.mjs',"export default {output:'standalone',basePath:process.env.APP_BASE_PATH,poweredByHeader:false}");
 await put('app/layout.jsx',"export default function RootLayout({children}){return <html><body>{children}</body></html>}");
 await put('app/page.jsx',"export default function Page(){return <main>Generic Builder Fixture</main>}");
 await put('app/api/health/route.js',"export const dynamic='force-dynamic';export function GET(){return Response.json({status:'ok',appId:'com.test.npmbuilder',version:'1.0.0',basePath:'/apps/npmbuilder'})}");
 const base='/apps/npmbuilder';await put('public/manifest.webmanifest',{name:'Fixture',id:base+'/',scope:base+'/',start_url:base+'/',display:'standalone',icons:[192,512].map(n=>({src:base+'/icon'+n+'.png',sizes:n+'x'+n,type:'image/png'}))});
 await put('public/sw.js',"self.addEventListener('install',()=>self.skipWaiting());");
 for(const n of [192,512])await put('public/icon'+n+'.png',fixturePng(n));
 await put('licenses/NOTICE','TEST FIXTURE ONLY');
 // Resolve a fresh fixture lock once, then the builder must use npm ci
 // against precisely those bytes; this is not a production lock generator.
 const lock=spawnSync('npm',['install','--package-lock-only','--ignore-scripts','--no-audit','--no-fund'],{cwd:p,stdio:'inherit',timeout:180000});assert.equal(lock.status,0);
 const manifest={id:'com.test.npmbuilder',slug:'npmbuilder',version:'1.0.0',name:'Fixture',description:'Test only',kind:'native',platform:'0.5.x',basePath:base,runtime:'ailab-node22-v1',runtimeDigest:'a'.repeat(64),arch:'linux/amd64',memoryMiB:256,cpu:.3,stateless:true,pwa:{manifest:base+'/manifest.webmanifest',serviceWorker:base+'/sw.js'}};
 const sbom=join(root,'sbom.json');await writeFile(sbom,JSON.stringify({spdxVersion:'SPDX-2.3',packages:[{name:'synthetic-fixture',licenseDeclared:'MIT'}]}));
 const prepared=join(root,'prepared');const plan=await doctor({workspace:p,project:'.',manifest});assert.equal(plan.manager,'npm');
 const review=await prepare({workspace:p,project:'.',manifest,sbom,out:prepared,build:true,install:true});assert.equal(review.mode,'locked-install-build');assert.equal(review.lockSha256,plan.lockSha256);
 const {privateKey,publicKey}=generateKeyPairSync('ed25519'),keyFile=join(root,'fixture.pem'),policyFile=join(root,'policy.json');
 await writeFile(keyFile,privateKey.export({type:'pkcs8',format:'pem'}),{mode:0o600});
 const policy={keys:[{id:'fixture',appIds:[manifest.id],publicKey:publicKey.export({type:'spki',format:'pem'})}],runtimes:{'ailab-node22-v1':'registry.example/ailab/runtime@sha256:'+manifest.runtimeDigest}};
 await writeFile(policyFile,JSON.stringify(policy));const out=join(root,'candidate.npkg');
 const result=await seal({prepared,reviewSha256:review.reviewSha256,policyFile,keyId:'fixture',keyFile,out});assert.equal(result.packageDigest,review.indexSha256);
 const info=await inspectPackage(out,policy);const dest=join(root,'extracted');await extractPackage(out,info,dest);
 const server=createServer();await new Promise((r,j)=>{server.once('error',j);server.listen(0,'127.0.0.1',r)});const port=server.address().port;await new Promise(r=>server.close(r));
 const entry=join(dest,'payload',info.index.manifest.entrypoint);child=spawn(process.execPath,[entry],{cwd:dirname(entry),env:{PATH:process.env.PATH,PORT:String(port),HOSTNAME:'127.0.0.1',NODE_ENV:'production'},stdio:'inherit'});
 let ok=false;for(let i=0;i<40;i++){try{const r=await fetch('http://127.0.0.1:'+port+base+'/api/health',{signal:AbortSignal.timeout(1000)});if(r.ok&&(await r.json()).appId===manifest.id){ok=true;break;}}catch{}await pause(250);}
 assert.ok(ok);const html=await fetch('http://127.0.0.1:'+port+base);assert.equal(html.status,200);assert.match(await html.text(),/Generic Builder Fixture/);
 console.log('PASS: generic npm locked install, Next standalone build, exact reviewed NPKG3 sealing and extracted application health.');
 // Stop the signed fixture before launching the independently extracted unsigned ZIP.
 child.kill('SIGTERM');await Promise.race([new Promise(r=>child.once('exit',r)),pause(2000)]);if(child.exitCode===null){child.kill('SIGKILL');await new Promise(r=>child.once('exit',r));}child=undefined;
 const normalized=JSON.parse(await readFile(join(prepared,'manifest.json'),'utf8'));
 const zipManifest={...normalized,format:1,platform:'0.7.x',configuration:[{name:'APP_DEMO_MODE',required:false,secret:false}]};
 const zip=join(root,'candidate.zip');
 await buildAppZip({stage:join(prepared,'stage'),manifest:zipManifest,out:zip});
 const zipInfo=await inspectAppPackage(zip,policy);
 assert.equal(zipInfo.unsigned,true);assert.equal(zipInfo.keyId,'admin-upload');
 const zipSpec=specFrom(zipInfo,policy);assert.equal(zipSpec.packageDigest,zipInfo.packageDigest);assert.equal(zipSpec.manifestDigest,zipInfo.manifestDigest);assert.equal(zipSpec.image,policy.runtimes['ailab-node22-v1']);
 const preview=await packageConfigurationPreview(new Blob([await readFile(zip)]));assert.equal(preview.digest,zipInfo.manifestDigest);assert.deepEqual(preview.declarations,zipManifest.configuration);
 const zipDest=join(root,'zip-extracted');await extractAppZip(zip,await inspectAppZip(zip),zipDest);
 const zipEntry=join(zipDest,'payload',zipManifest.entrypoint);
 child=spawn(process.execPath,[zipEntry],{cwd:dirname(zipEntry),env:{PATH:process.env.PATH,PORT:String(port),HOSTNAME:'127.0.0.1',NODE_ENV:'production',AILAB_APP_ID:zipManifest.id,AILAB_APP_VERSION:zipManifest.version,AILAB_BASE_PATH:base},stdio:'inherit'});
 let zipOK=false;for(let i=0;i<40;i++){try{const r=await fetch('http://127.0.0.1:'+port+base+'/api/health',{signal:AbortSignal.timeout(1000)});if(r.ok&&(await r.json()).appId===manifest.id){zipOK=true;break;}}catch{}await pause(250);}
 assert.ok(zipOK);assert.match(await (await fetch('http://127.0.0.1:'+port+base)).text(),/Generic Builder Fixture/);
 assert.equal((await fetch('http://127.0.0.1:'+port+base+'/manifest.webmanifest')).status,200);
 assert.equal((await fetch('http://127.0.0.1:'+port+base+'/sw.js')).status,200);
 console.log('PASS: unsigned App ZIP 1.0, installer spec binding, browser configuration preview, full extraction, actual Next server and PWA endpoints (fixture only).');

}finally{if(child){child.kill('SIGTERM');await Promise.race([new Promise(r=>child.once('exit',r)),pause(2000)]);if(child.exitCode===null)child.kill('SIGKILL');}await rm(root,{recursive:true,force:true});}
