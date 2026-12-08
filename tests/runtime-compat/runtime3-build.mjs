// Build a second, isolated Next project: Cache Components and the legacy
// route-segment/ISR model cannot be tested by toggling one existing app.
import assert from 'node:assert/strict';
import {mkdir,writeFile,readFile,cp,rm,symlink,realpath} from 'node:fs/promises';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {prepareNative} from '../../scripts/build-native.mjs';
import {fixturePng} from './png-fixture.mjs';
export async function buildRuntime3Fixture(repo,work){
 const project=join(repo,'apps','runtime3-smoke');await mkdir(project);
 try{
  const base=JSON.parse(await readFile(join(repo,'apps/notes/package.json'),'utf8'));
  await writeFile(join(project,'package.json'),JSON.stringify({...base,name:'@next-platform/runtime3-smoke'}));
  await symlink(join(repo,'apps/notes/node_modules'),join(project,'node_modules'),'dir');
  for(const dir of ['app','app/api/health','app/api/revalidate','app/probe','public','licenses'])await mkdir(join(project,dir),{recursive:true});
  await writeFile(join(project,'next.config.mjs'),[
   "import {fileURLToPath} from 'node:url';",
   "export default {output:'standalone',basePath:'/apps/runtime3',outputFileTracingRoot:fileURLToPath(new URL('../..',import.meta.url)),cacheComponents:true,poweredByHeader:false,cacheHandler:fileURLToPath(new URL('./runtime-cache.cjs',import.meta.url)),cacheMaxMemorySize:8*1024*1024};"
  ].join('\n'));
  await cp(join(repo,'sdk/native/cache-handler.cjs'),join(project,'runtime-cache.cjs'));
  await writeFile(join(project,'app/layout.jsx'),"export default function RootLayout({children}){return <html lang='en'><body>{children}</body></html>}");
  await writeFile(join(project,'app/page.jsx'),[
   "import {Suspense} from 'react';import {connection} from 'next/server';import {randomUUID} from 'node:crypto';",
   "async function Dynamic(){await connection();await new Promise(r=>setTimeout(r,2200));return <p>DYNAMIC:{randomUUID()}</p>}",
   "export default function Page(){return <main><h1>RUNTIME3-SHELL</h1><Suspense fallback={<p>RUNTIME3-WAITING</p>}><Dynamic/></Suspense></main>}"
  ].join('\n'));
  await writeFile(join(project,'app/probe/page.jsx'),[
   "import {Suspense} from 'react';import {connection} from 'next/server';import {cacheLife,cacheTag} from 'next/cache';import {randomUUID} from 'node:crypto';",
   "async function value(){'use cache';cacheLife({stale:30,revalidate:3600,expire:86400});cacheTag('runtime3-probe');return randomUUID()}",
   "async function Probe(){await connection();return <p>CACHED:{await value()}</p>}",
   "export default function Page(){return <main><Suspense fallback={<p>PROBE-WAIT</p>}><Probe/></Suspense></main>}"
  ].join('\n'));
  await writeFile(join(project,'app/api/health/route.js'),"export async function GET(){return Response.json({status:'ok',appId:'com.xavier.runtime3fixture',version:'1.0.0',basePath:'/apps/runtime3'})}");
  await writeFile(join(project,'app/api/revalidate/route.js'),"import {revalidateTag} from 'next/cache';export async function POST(){revalidateTag('runtime3-probe',{expire:0});return Response.json({ok:true})}");
  const pwa={id:'/apps/runtime3/',name:'Runtime 3 fixture',short_name:'Runtime 3',scope:'/apps/runtime3/',start_url:'/apps/runtime3/',display:'standalone',icons:[192,512].map(n=>({src:'/apps/runtime3/icon-'+n+'.png',sizes:n+'x'+n,type:'image/png'}))};
  await writeFile(join(project,'public/manifest.webmanifest'),JSON.stringify(pwa));
  await writeFile(join(project,'public/sw.js'),"self.addEventListener('install',()=>self.skipWaiting());self.addEventListener('activate',e=>e.waitUntil(self.clients.claim()));");
  for(const n of [192,512])await writeFile(join(project,'public','icon-'+n+'.png'),fixturePng(n));
  await writeFile(join(project,'licenses/NOTICE'),'Synthetic compatibility fixture; not for production distribution.\n');
  const next=await realpath(join(project,'node_modules/next/dist/bin/next'));
  const build=spawnSync(process.execPath,[next,'build'],{cwd:project,env:{...process.env,NEXT_TELEMETRY_DISABLED:'1',AILAB_INCREMENTAL_CACHE_DIR:join(work,'runtime3-build-cache'),AILAB_CACHE_NAMESPACE:'fixture-build'},encoding:'utf8',timeout:240000,maxBuffer:4*1024*1024});
  console.log(build.stdout||'');if(build.status!==0){console.error(build.stderr||'');throw Error('RUNTIME3_NEXT_BUILD_FAILED');}
  // A dynamic-only build does not qualify as a partial prerender proof.
  const prerender=JSON.parse(await readFile(join(project,'.next/prerender-manifest.json'),'utf8'));
  const routes=Object.entries(prerender.routes||{});assert.ok(routes.some(([p,v])=>(p==='/'||p==='/apps/runtime3')&&(v.renderingMode==='PARTIALLY_STATIC'||v.experimentalPPR===true)),'PPR manifest evidence');
  const sbom=join(work,'runtime3-sbom.json');await writeFile(sbom,JSON.stringify({spdxVersion:'SPDX-2.3',packages:[],comment:'TEST FIXTURE ONLY'}));
  const stage=join(work,'runtime3-stage'),manifestFile=join(work,'runtime3-normalized.json');
  const manifest={id:'com.xavier.runtime3fixture',slug:'runtime3',version:'1.0.0',name:'Runtime 3 fixture',description:'Test only',kind:'native',platform:'0.5.x',basePath:'/apps/runtime3',runtime:'ailab-node22-v1',runtimeDigest:'a'.repeat(64),arch:'linux/amd64',memoryMiB:320,cpu:.5,stateless:true,pwa:{manifest:'/apps/runtime3/manifest.webmanifest',serviceWorker:'/apps/runtime3/sw.js'}};
  await prepareNative({project,manifest,stage,sbom,outputManifest:manifestFile});
  console.log('PASS: real Cache Components build and partial-prerender manifest; staged with existing NPKG3 builder.');
  return {stage,manifestFile};
 }finally{await rm(project,{recursive:true,force:true});}
}
