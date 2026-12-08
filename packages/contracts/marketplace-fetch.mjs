// Fixed GitHub public release transport. No user URL, token, cookies, proxy
// headers or arbitrary redirect target. Bound total time, bytes and concurrency
// (one installer job). TLS validation remains on.
import {createHash} from 'node:crypto';
import {open,unlink,statfs} from 'node:fs/promises';
import {repoValid,releaseDescriptor,releaseUrl} from './marketplace.mjs';
const fail=c=>{throw Error(c)};
const releaseHosts=new Set(['release-assets.githubusercontent.com','objects.githubusercontent.com']);
function redirectAllowed(u){return u.protocol==='https:'&&releaseHosts.has(u.hostname)&&!u.port&&!u.username&&!u.password&&!u.hash&&u.pathname.startsWith('/github-production-release-asset-')&&u.href.length<=16384}
async function get(url,{asset=false,fetcher=fetch,signal=AbortSignal.timeout(120000)}={}){
 let current=new URL(url);
 for(let i=0;i<3;i++){
  const r=await fetcher(current.href,{method:'GET',redirect:'manual',credentials:'omit',cache:'no-store',headers:{Accept:asset?'application/octet-stream':'application/vnd.github+json','Accept-Encoding':'identity','User-Agent':'CCVV-AILAB-Marketplace/1.0'},signal});
  if([301,302,303,307,308].includes(r.status)){
   const loc=r.headers.get('location');await r.body?.cancel();if(!asset||!loc)fail('MARKET_REDIRECT_REJECTED');let next;try{next=new URL(loc,current)}catch{fail('MARKET_REDIRECT_REJECTED')}
   if(!redirectAllowed(next))fail('MARKET_REDIRECT_REJECTED');current=next;continue;
  }
  if(r.status!==200||!r.body){await r.body?.cancel();fail('MARKET_HTTP_FAILED')}
  if(r.headers.has('content-encoding')&&r.headers.get('content-encoding')!=='identity'){await r.body.cancel();fail('MARKET_ENCODING_REJECTED')}
  return r
 }
 fail('MARKET_REDIRECT_LIMIT')
}
async function boundedJson(r,max,expected){let n=0,parts=[];try{for await(const c of r.body){n+=c.length;if(n>max)fail('MARKET_METADATA_LIMIT');parts.push(c)}const raw=Buffer.concat(parts);if(expected&&(raw.length!==expected.size||'sha256:'+createHash('sha256').update(raw).digest('hex')!==expected.digest))fail('MARKET_METADATA_DIGEST_MISMATCH');return JSON.parse(raw.toString('utf8'))}catch(e){await r.body?.cancel().catch(()=>{});throw e}}
export async function discoverRelease(repository,{fetcher=fetch}={}){
 if(!repoValid(repository))fail('MARKET_REPOSITORY_INVALID');
 const signal=AbortSignal.timeout(20000);
 const meta=await boundedJson(await get('https://api.github.com/repos/'+repository+'/releases/latest',{fetcher,signal}),256*1024);
 if(meta.draft!==false||meta.prerelease!==false||typeof meta.tag_name!=='string'||!/^v(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/.test(meta.tag_name)||meta.tag_name.length>33||!Array.isArray(meta.assets)||meta.assets.length>100)fail('MARKET_STABLE_RELEASE_REQUIRED');
 const descriptors=meta.assets.filter(a=>a.name==='ailab-release.json');
 if(descriptors.length!==1||!Number.isSafeInteger(descriptors[0].size)||descriptors[0].size<1||descriptors[0].size>16384)fail('MARKET_METADATA_MISSING');
 const r=await get('https://github.com/'+repository+'/releases/download/'+meta.tag_name+'/ailab-release.json',{asset:true,fetcher,signal});
 const d=releaseDescriptor(await boundedJson(r,16384,descriptors[0]));
 if(d.repository!==repository||d.tag!==meta.tag_name)fail('MARKET_REPOSITORY_BINDING');
 const assets=meta.assets.filter(a=>a.name===d.asset);
 if(assets.length!==1||assets[0].size!==d.size||assets[0].digest!=='sha256:'+d.sha256)fail('MARKET_ASSET_BINDING');
 return d
}
export async function downloadRelease(d,path,{fetcher=fetch,diskRoot,signal=AbortSignal.timeout(300000)}={}){
 d=releaseDescriptor(d);const fs=await statfs(diskRoot);if(fs.bavail*fs.bsize<2*d.size+5*1024**3)fail('HOST_DISK_LOW');
 let file;const hash=createHash('sha256');let n=0;
 try{
  file=await open(path,'wx',0o600);
  const r=await get(releaseUrl(d),{asset:true,fetcher,signal});
  const length=r.headers.get('content-length');
  if(length!==null&&(!/^\d+$/.test(length)||Number(length)!==d.size)){await r.body.cancel();fail('MARKET_SIZE_MISMATCH')}
  for await(const c of r.body){n+=c.length;if(n>d.size)fail('MARKET_SIZE_MISMATCH');hash.update(c);await file.writeFile(c)}
  if(n!==d.size||hash.digest('hex')!==d.sha256)fail('MARKET_PACKAGE_DIGEST_MISMATCH');
  await file.sync();await file.close();file=undefined;return path
 }catch(e){if(file){await file.close().catch(()=>{});await unlink(path).catch(()=>{})}throw e}
}
