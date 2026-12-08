// Factory declarations reuse the installer contract, not a parallel schema.
import {validateIndex} from './npkg2.mjs';
import {nativeLayout} from './native-layout.mjs';
const fail=code=>{throw Error(code)};
export function approvedRuntime(policy){
 const ref=policy?.runtimes?.['ailab-node22-v1'];
 if(typeof ref!=='string'||!/^[-a-z0-9.]+(?::[0-9]+)?\/[a-z0-9._/-]+@sha256:[a-f0-9]{64}$/.test(ref)||ref.endsWith('0'.repeat(64)))fail('FACTORY_RUNTIME_NOT_APPROVED');
 return ref.split('@sha256:')[1];
}
export function validateFactoryManifest(m){
 const entry=m?.kind==='native'?'payload/'+nativeLayout(m.entrypoint).entrypoint:'payload/index.html';
 if(m?.platform!=='0.5.x')fail('FACTORY_ABI_REQUIRED');
 const paths=[entry,'licenses/NOTICE','sbom.spdx.json',...(m.kind==='static'?['payload/manifest.webmanifest','payload/sw.js']:[])];
 validateIndex({format:3,manifest:m,files:paths.map(path=>({path,size:0,sha256:'0'.repeat(64)}))});
 return m;
}
export function nativeManifest({id,slug,name,description='',version='1.0.0',policy,memoryMiB=256,cpu=.3}){
 const basePath='/apps/'+slug;
 return validateFactoryManifest({id,slug,version,name,description,kind:'native',basePath,platform:'0.5.x',runtime:'ailab-node22-v1',runtimeDigest:approvedRuntime(policy),arch:'linux/amd64',memoryMiB,cpu,stateless:true,entrypoint:'server.js',pwa:{manifest:basePath+'/manifest.webmanifest',serviceWorker:basePath+'/sw.js'}});
}
export function assertUpgrade(previous,next){
 validateFactoryManifest(previous);validateFactoryManifest(next);
 for(const k of ['id','slug','kind','basePath','platform'])if(previous[k]!==next[k])fail('FACTORY_UPGRADE_IDENTITY_CHANGED');
 const a=previous.version.split('.').map(BigInt),b=next.version.split('.').map(BigInt);
 const i=a.findIndex((v,i)=>v!==b[i]);
 if(i===-1||b[i]<a[i])fail('FACTORY_UPGRADE_VERSION_REQUIRED');
 // Capability/data changes need explicit independent review. No automatic migration.
 const stable=v=>v&&typeof v==='object'?Array.isArray(v)?v.map(stable):Object.fromEntries(Object.keys(v).sort().map(k=>[k,stable(v[k])])):v;
 const changed=['stateless','database','configuration','storage','dbSchema','runtime','runtimeDigest'].filter(k=>JSON.stringify(stable(previous[k]))!==JSON.stringify(stable(next[k])));
 return {appId:next.id,from:previous.version,to:next.version,capabilityChanges:changed,requiresReview:changed.length>0||!!next.database||!!next.storage};
}
