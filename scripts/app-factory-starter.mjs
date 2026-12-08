// Native Starter 1.0: scaffolding only. No installation, signing or network.
import {mkdir,writeFile,readFile,rm,realpath} from 'node:fs/promises';
import {join,resolve,dirname,basename} from 'node:path';
import {deflateSync} from 'node:zlib';
import {nativeManifest} from '../packages/contracts/app-factory.mjs';
const sdk=new URL('../sdk/native/runtime.mjs',import.meta.url);
const json=v=>JSON.stringify(v,null,2)+'\n';
function crc(b){let c=0xffffffff;for(const x of b){c^=x;for(let i=0;i<8;i++)c=(c>>>1)^((c&1)?0xedb88320:0)}return (c^0xffffffff)>>>0}
function chunk(type,data){const name=Buffer.from(type),n=Buffer.alloc(4),c=Buffer.alloc(4);n.writeUInt32BE(data.length);c.writeUInt32BE(crc(Buffer.concat([name,data])));return Buffer.concat([n,name,data,c])}
function icon(size){
 const h=Buffer.alloc(13);h.writeUInt32BE(size,0);h.writeUInt32BE(size,4);h[8]=8;h[9]=2;
 const raw=Buffer.alloc(size*(size*3+1));
 for(let y=0;y<size;y++)for(let x=0;x<size;x++){const i=y*(size*3+1)+1+x*3;const mark=Math.abs(x/size-.5)+Math.abs(y/size-.5)<.25;raw[i]=mark?255:37;raw[i+1]=mark?255:99;raw[i+2]=mark?255:235;}
 return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',h),chunk('IDAT',deflateSync(raw)),chunk('IEND',Buffer.alloc(0))]);
}
export async function createNativeStarter({destination,...input}){
 const m=nativeManifest(input),base=m.basePath,root=resolve(destination);
 if(await realpath(dirname(root))!==dirname(root))throw Error('FACTORY_DESTINATION_PARENT');
 const runtime=await readFile(sdk,'utf8');
 const packageJson={name:m.slug,version:m.version,private:true,scripts:{dev:'next dev',build:'next build',start:'next start',typecheck:'tsc --noEmit'},dependencies:{next:'16.5.0',react:'19.3.1','react-dom':'19.3.1'},devDependencies:{typescript:'5.9.3','@types/node':'22.15.30','@types/react':'19.2.2','@types/react-dom':'19.2.2'}};
 // Exact starter dependencies mirror the reviewed platform baseline for Next/React.
 // Type packages also pinned; resolve a real lock and audit before building.
 const worker=`const BASE=${JSON.stringify(base+'/')},CACHE=${JSON.stringify('ailab:'+m.id+':'+m.version+':offline')},PREFIX=${JSON.stringify('ailab:'+m.id+':')};
self.addEventListener('install',event=>event.waitUntil((async()=>{const response=await fetch(BASE+'offline.html',{credentials:'omit',cache:'no-store',redirect:'error'});if(!response.ok)throw Error('offline unavailable');await (await caches.open(CACHE)).put(BASE+'offline.html',response)})()));
self.addEventListener('activate',event=>event.waitUntil((async()=>{for(const key of await caches.keys())if(key.startsWith(PREFIX)&&key!==CACHE)await caches.delete(key)})()));
self.addEventListener('fetch',event=>{const r=event.request,u=new URL(r.url);if(r.method!=='GET'||r.mode!=='navigate'||u.origin!==self.location.origin||!u.pathname.startsWith(BASE)||u.search||u.pathname.startsWith(BASE+'api/'))return;event.respondWith(fetch(r).catch(async()=>await (await caches.open(CACHE)).match(BASE+'offline.html')||Response.error()))});
`;
 const files={
  'package.json':json(packageJson),'manifest.json':json(m),'next.config.mjs':`export default {output:'standalone',basePath:${JSON.stringify(base)},poweredByHeader:false};\n`,
  'tsconfig.json':json({compilerOptions:{target:'ES2022',lib:['dom','dom.iterable','esnext'],allowJs:true,skipLibCheck:true,strict:true,noEmit:true,esModuleInterop:true,module:'esnext',moduleResolution:'bundler',resolveJsonModule:true,isolatedModules:true,jsx:'preserve',incremental:true,plugins:[{name:'next'}]},include:['next-env.d.ts','**/*.ts','**/*.tsx','.next/types/**/*.ts'],exclude:['node_modules']}),
  'next-env.d.ts':'/// <reference types="next" />\n/// <reference types="next/image-types/global" />\n',
  '.gitignore':'node_modules/\n.next/\n*.tsbuildinfo\n.env*\n*.pem\n*.npkg\n',
  'app/layout.tsx':`import type {ReactNode} from 'react';\nimport {RegisterPwa} from './register-pwa';\nimport './style.css';\nexport const metadata={title:${JSON.stringify(m.name)},manifest:${JSON.stringify(m.pwa.manifest)}};\nexport default function Layout({children}:{children:ReactNode}){return <html lang="zh-CN"><body><RegisterPwa/>{children}</body></html>}\n`,
  'app/register-pwa.tsx':`'use client';\nimport {useEffect} from 'react';\nexport function RegisterPwa(){useEffect(()=>{if(process.env.NODE_ENV==='production'&&'serviceWorker' in navigator)navigator.serviceWorker.register(${JSON.stringify(m.pwa.serviceWorker)},{scope:${JSON.stringify(base+'/')}}).catch(()=>console.warn('PWA registration failed'));},[]);return null;}\n`,
  'app/page.tsx':`export default function Page(){return <main><span>AILAB Native Starter</span><h1>{${JSON.stringify(m.name)}}</h1><p>标准工程已初始化。请实现实际业务功能并完成验收。</p></main>}\n`,
  'app/style.css':'*{box-sizing:border-box}body{margin:0;font:16px system-ui,sans-serif;background:#f8fafc;color:#172033}main{max-width:760px;margin:8vh auto;padding:32px}h1{font-size:clamp(28px,5vw,48px)}span{color:#2563eb;font-size:13px;font-weight:600}\n',
  'app/api/health/route.ts':`import {healthResponse} from '../../../lib/ailab/runtime.mjs';\nexport const runtime='nodejs';\nexport const dynamic='force-dynamic';\nexport function GET(){return healthResponse()}\n`,
  'lib/ailab/runtime.mjs':runtime,
  'public/manifest.webmanifest':json({id:base+'/',name:m.name,short_name:m.name,start_url:base+'/',scope:base+'/',display:'standalone',background_color:'#ffffff',theme_color:'#2563eb',icons:[192,512].map(n=>({src:base+'/icons/icon-'+n+'.png',sizes:n+'x'+n,type:'image/png'}))}),
  'public/sw.js':worker,'public/offline.html':'<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>离线</title><body><h1>网络连接已断开</h1><p>请恢复联网后重试；操作未提交。</p></body></html>',
  'public/icons/icon-192.png':icon(192),'public/icons/icon-512.png':icon(512),
  'licenses/NOTICE':'STARTER PLACEHOLDER: replace with reviewed actual distribution notices before prepare/sign.\n',
  'AGENTS.md':'# AILAB application\nUse App Factory 1.0 and V0.6.0 Developer Standard. Do not change app identity, approved runtime, PWA scope or security gates. Implement real business logic and tests. No secrets in client or source. Resolve and commit one lockfile; generate reviewed real SBOM and notices. Never sign with production keys in the build environment.\n',
  'README.md':`# ${m.slug}\nNative Starter, not a finished product. Resolve one npm lockfile with npm install --package-lock-only --ignore-scripts; review dependencies, then npm ci. Use npm run dev for UI; production health requires AILAB runtime identity. Read the platform App Factory standard. Do not sign placeholder notices or a synthetic SBOM.\n`
 };
 await mkdir(root,{mode:0o755});
 try{for(const [path,data] of Object.entries(files)){const file=join(root,path);await mkdir(dirname(file),{recursive:true});await writeFile(file,data,{flag:'wx'});}return {destination:root,manifest:m,status:'SCAFFOLDED',next:['implement-business','resolve-lock','review-sbom-and-licenses','test','build','independent-sign']};}
 catch(e){await rm(root,{recursive:true,force:true});throw e}
}
