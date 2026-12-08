// Run only in an isolated CI checkout. Fixture packages are never production releases.
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,rm,cp,lstat,symlink,realpath} from 'node:fs/promises';
import {join,resolve,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {tmpdir} from 'node:os';
import {spawn,spawnSync} from 'node:child_process';
import {createServer} from 'node:net';
import {generateKeyPairSync} from 'node:crypto';
import {prepareNative} from '../../scripts/build-native.mjs';
import {doctor,prepare,seal} from '../../scripts/native-builder.mjs';
import {verifyPwa} from '../../services/selfhost-worker/app-pwa-check.mjs';
import {buildRuntime3Fixture} from './runtime3-build.mjs';
import {browserSmoke} from './browser-smoke.mjs';
import {fixturePng} from './png-fixture.mjs';
import {buildPackage,inspectPackage,extractPackage} from '../../packages/contracts/npkg2.mjs';
const repo=resolve(dirname(fileURLToPath(import.meta.url)),'../..'),app=join(repo,'apps/notes');
const fixture=join(repo,'tests/runtime-compat/fixtures');
const additions=['app/runtime-check','pages/compat-legacy.tsx','public/runtime-check.json','public/manifest.webmanifest','public/sw.js','public/runtime-offline.html','licenses','proxy.ts'];
const exists=async p=>{try{await lstat(p);return true;}catch(e){if(e.code==='ENOENT')return false;throw e}};
const pause=ms=>new Promise(r=>setTimeout(r,ms));
const work=await mkdtemp(join(tmpdir(),'ailab-native-real-'));
let child,output='',created=[],oldConfig,oldHealth;const configPath=join(app,'next.config.mjs');
try{
 for(const rel of additions)if(await exists(join(app,rel)))throw Error('FIXTURE_DESTINATION_EXISTS '+rel);
 for(const rel of additions){const target=join(app,rel);await mkdir(dirname(target),{recursive:true});created.push(target);await cp(join(fixture,rel),target,{recursive:true});}
 for(const size of [192,512]){const p=join(app,'public','runtime-icon-'+size+'.png');if(await exists(p))throw Error('FIXTURE_DESTINATION_EXISTS');created.push(p);await writeFile(p,fixturePng(size),{flag:'wx'});}
 const healthFile=join(app,'app/api/health/route.ts');oldHealth=await readFile(healthFile,'utf8');
 await writeFile(healthFile,"export const dynamic='force-dynamic';export function GET(){return Response.json({status:process.env.APP_MODE==='fixture-unhealthy'?'failed':'ok',appId:'com.xavier.notes',version:process.env.AILAB_APP_VERSION||'1.3.0',basePath:process.env.NEXT_PUBLIC_APP_BASE_PATH||''});}");
 const pgLink=join(app,'node_modules/postgres');if(await exists(pgLink))throw Error('FIXTURE_DESTINATION_EXISTS');await symlink(await realpath(join(repo,'apps/platform-web/node_modules/postgres')),pgLink,'dir');created.push(pgLink);
 const readyPath=join(app,'app/api/ready');if(await exists(readyPath))throw Error('FIXTURE_DESTINATION_EXISTS');await cp(join(fixture,'ready'),readyPath,{recursive:true});created.push(readyPath);
 oldConfig=await readFile(configPath,'utf8');const handler=join(app,'runtime-cache-handler.cjs');if(await exists(handler))throw Error('FIXTURE_DESTINATION_EXISTS');created.push(handler);await cp(join(repo,'sdk/native/cache-handler.cjs'),handler);await writeFile(configPath,oldConfig.replace("  poweredByHeader: false","  cacheHandler: fileURLToPath(new URL('./runtime-cache-handler.cjs',import.meta.url)),\n  cacheMaxMemorySize: 0,\n  poweredByHeader: false"));
 const build=spawnSync('pnpm',['--filter','@next-platform/notes','build'],{cwd:repo,env:{...process.env,APP_BASE_PATH:'/apps/notes',NEXT_TELEMETRY_DISABLED:'1',AILAB_INCREMENTAL_CACHE_DIR:join(work,'build-cache'),AILAB_CACHE_NAMESPACE:'fixture-build'},stdio:'inherit',timeout:240000});
 if(build.status!==0)throw Error('NEXT_FIXTURE_BUILD_FAILED');
 const sbom=join(work,'fixture-sbom.json');
 await writeFile(sbom,JSON.stringify({spdxVersion:'SPDX-2.3',packages:[],comment:'TEST FIXTURE ONLY; not distribution evidence'}));
 const stage=join(work,'stage');
 const {privateKey,publicKey}=generateKeyPairSync('ed25519');
 const draft={id:'com.xavier.notes',slug:'notes',version:'1.3.0',name:'Runtime compatibility fixture',description:'Not a production release',kind:'native',basePath:'/apps/notes',platform:'0.5.x',pwa:{manifest:'/apps/notes/manifest.webmanifest',serviceWorker:'/apps/notes/sw.js'},runtime:'ailab-node22-v1',runtimeDigest:'a'.repeat(64),arch:'linux/amd64',memoryMiB:320,cpu:.5,stateless:true,entrypoint:'apps/notes/server.js'};
 const {manifest}=await prepareNative({project:app,manifest:draft,stage,sbom,outputManifest:join(work,'normalized.json')});
 const builderSbom=join(work,'builder-sbom.json');await writeFile(builderSbom,JSON.stringify({spdxVersion:'SPDX-2.3',packages:[{name:'synthetic-fixture',licenseDeclared:'MIT'}]}));
 const builderPlan=await doctor({workspace:repo,project:'apps/notes',manifest:draft});assert.equal(builderPlan.manager,'pnpm');
 const builderOutput=join(work,'builder-prepared'),review=await prepare({workspace:repo,project:'apps/notes',manifest:draft,sbom:builderSbom,out:builderOutput});
 const builderKey=join(work,'builder-fixture.pem'),builderPolicy=join(work,'builder-policy.json');await writeFile(builderKey,privateKey.export({type:'pkcs8',format:'pem'}),{mode:0o600});await writeFile(builderPolicy,JSON.stringify({keys:[{id:'fixture',appIds:[manifest.id],publicKey:publicKey.export({type:'spki',format:'pem'})}],runtimes:{'ailab-node22-v1':'registry.example/ailab/runtime@sha256:'+manifest.runtimeDigest}}));
 const builderResult=await seal({prepared:builderOutput,reviewSha256:review.reviewSha256,policyFile:builderPolicy,keyId:'fixture',keyFile:builderKey,out:join(work,'builder-fixture.npkg')});assert.equal(builderResult.packageDigest,review.indexSha256);
 console.log('PASS: generic pnpm workspace discovery, real built monorepo staging, reviewed NPKG3 sealing and full extraction verification.');
 const pkg=join(work,'fixture.npkg');
 await buildPackage({format:3,root:stage,manifest,keyId:'fixture',privateKey:privateKey.export({type:'pkcs8',format:'pem'}),out:pkg});
 const info=await inspectPackage(pkg,{keys:[{id:'fixture',publicKey:publicKey.export({type:'spki',format:'pem'}),appIds:[manifest.id]}]});
 const extracted=join(work,'extracted');await extractPackage(pkg,info,extracted);
 const listener=createServer();await new Promise((r,j)=>{listener.once('error',j);listener.listen(0,'127.0.0.1',r);});const port=listener.address().port;await new Promise(r=>listener.close(r));
 const dir=join(extracted,'payload/apps/notes');
 child=spawn(process.execPath,[join(dir,'server.js')],{cwd:dir,env:{...process.env,PORT:String(port),HOSTNAME:'127.0.0.1',APP_MODE:'runtime-fixture',NODE_ENV:'production',AILAB_INCREMENTAL_CACHE_DIR:join(work,'runtime-cache'),AILAB_CACHE_NAMESPACE:'fixture-runtime'},stdio:['ignore','pipe','pipe']});
 for(const s of [child.stdout,child.stderr])s.on('data',c=>{output=(output+c.toString()).slice(-12000)});
 const origin='http://127.0.0.1:'+port+'/apps/notes';
 async function req(path,opts={}){const r=await fetch(origin+path,{...opts,signal:AbortSignal.timeout(5000)});assert.equal(r.status,200,path);return r;}
 let health;
 for(let i=0;i<40;i++){if(child.exitCode!==null)throw Error('FIXTURE_SERVER_EXIT');try{health=await (await req('/api/health')).json();break;}catch{await pause(250);}}
 assert.equal(health?.appId,manifest.id);assert.equal(health?.version,manifest.version);assert.equal(health?.basePath,manifest.basePath);
 const html=await (await req('/')).text();assert.match(html,/Notes/);
 const asset=html.match(/(?:src|href)="(\/apps\/notes\/_next\/static\/[^"]+)"/)?.[1];assert.ok(asset,'prefixed build asset');await req(asset.slice('/apps/notes'.length));
 assert.match(await (await req('/about')).text(),/Notes|应用/);
 const ssr=await req('/runtime-check/ssr');assert.equal(ssr.headers.get('x-ailab-fixture'),'proxy-ok');assert.match(await ssr.text(),/runtime-fixture/);
 assert.match(await (await req('/runtime-check/static')).text(),/static-fixture/);
 assert.match(await (await req('/compat-legacy')).text(),/pages-fixture/);
 assert.deepEqual(await (await req('/runtime-check/api')).json(),{mode:'runtime-fixture'});
 assert.deepEqual(await (await req('/runtime-check/api',{method:'POST',headers:{'content-type':'application/json'},body:'{"value":"posted"}'})).json(),{value:'posted'});
 assert.equal(await (await req('/runtime-check/stream')).text(),'stream-one-stream-two');
 assert.equal((await (await req('/runtime-check.json')).json()).scope,'/apps/notes/');
 const isr=async()=>{const text=await (await req('/runtime-check/isr/probe')).text();const value=text.match(/ISR:(?:<!-- -->)?(\d{10,})/)?.[1];assert.ok(value,'ISR marker');return value;};
 const before=await isr();assert.equal(await isr(),before,'cached ISR');await pause(2400);let after=before;for(let i=0;i<15&&after===before;i++){after=await isr();if(after===before)await pause(400);}assert.notEqual(after,before,'ISR revalidation');
 const pathValue=async()=>{const text=await (await req('/runtime-check/on-demand/probe')).text();const match=text.match(/ONDEMAND:(?:<!-- -->)?([a-f0-9-]{36})/);assert.ok(match,'on-demand marker');return match[1];};
 const pathBefore=await pathValue();assert.equal(await pathValue(),pathBefore,'on-demand page cached');
 await req('/runtime-check/revalidate',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({kind:'path'})});
 let pathAfter=pathBefore;for(let i=0;i<20&&pathAfter===pathBefore;i++){await pause(250);pathAfter=await pathValue();}assert.notEqual(pathAfter,pathBefore,'on-demand revalidatePath');
 const tagValue=async()=>{const r=await req('/runtime-check/tag');return (await r.json()).value;};
 const tagBefore=await tagValue();assert.equal(await tagValue(),tagBefore,'tagged data cached');
 await req('/runtime-check/revalidate',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({kind:'tag'})});
 let tagAfter=tagBefore;for(let i=0;i<20&&tagAfter===tagBefore;i++){await pause(250);tagAfter=await tagValue();}assert.notEqual(tagAfter,tagBefore,'on-demand revalidateTag');
 console.log('PASS: real Next proxy, time-based ISR, on-demand revalidatePath and tagged data invalidation.');
 console.log('PASS: signed real Next standalone package, basePath, asset, deep link, SSR/RSC, static generation, Pages Router, GET/POST route handlers, runtime environment, streaming response body, public asset.');
 await verifyPwa({basePath:manifest.basePath,pwa:manifest.pwa},origin.slice(0,-manifest.basePath.length));
 const image=await req('/_next/image?url=%2Fapps%2Fnotes%2Fruntime-icon-192.png&w=128&q=75');assert.match(image.headers.get('content-type')||'',/^image\//);assert.ok((await image.arrayBuffer()).byteLength>16);
 await browserSmoke(origin,work);
 console.log('PASS: V5 PWA contract, real Next image optimizer, Native Builder 2.0 detection.');
 const runtime3=await buildRuntime3Fixture(repo,work);
 const dockerArgs=['-n','env'];if(process.env.AILAB_PERFORMANCE_REPORT)dockerArgs.push('AILAB_PERFORMANCE_REPORT='+process.env.AILAB_PERFORMANCE_REPORT);dockerArgs.push(process.execPath,join(repo,'tests/runtime-compat/docker-native-smoke.mjs'),stage,join(work,'normalized.json'),runtime3.stage,runtime3.manifestFile);const dockerResult=spawnSync('sudo',dockerArgs,{cwd:repo,stdio:'inherit',timeout:600000});if(dockerResult.status!==0)throw Error('DOCKER_NATIVE_FIXTURE_FAILED');
 console.log('NOT_RUN: production Traefik/TLS, production storage/database, distributed caches and arbitrary ORM migrations.');
}catch(e){console.error(output);throw e;}
finally{
 if(child){child.kill('SIGTERM');await Promise.race([new Promise(r=>child.once('exit',r)),pause(3000)]);if(child.exitCode===null)child.kill('SIGKILL');}
 if(oldConfig!==undefined)await writeFile(configPath,oldConfig);
 if(oldHealth!==undefined)await writeFile(join(app,'app/api/health/route.ts'),oldHealth);
 for(const p of created.reverse())await rm(p,{recursive:true,force:true});
 await rm(work,{recursive:true,force:true});
}
