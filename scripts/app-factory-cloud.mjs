// Agent client: browser login, local scoped session, release/status/download.
// No GitHub token or password. Python 3 used only for bounded ZIP extraction.
import {randomBytes,randomUUID,createHash} from 'node:crypto';
import {readFile,writeFile,mkdir,lstat,rm,mkdtemp,readdir} from 'node:fs/promises';
import {createWriteStream} from 'node:fs';
import {join,resolve,dirname} from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {spawnSync} from 'node:child_process';
import {Readable,Transform} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import {inspectPackage,extractPackage,shaFile} from '../packages/contracts/npkg2.mjs';
import {releaseRequest} from '../packages/contracts/app-factory-auto.mjs';
const fail=c=>{throw Error(c)};
const opaque=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{43}$/.test(v);
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
function origin(v){const u=new URL(v);if(u.protocol!=='https:'||u.origin!==v||u.username||u.password)fail('FACTORY_HTTPS_ORIGIN_REQUIRED');return u.origin}
async function read(path,secret=false){const s=await lstat(path);if(!s.isFile()||s.isSymbolicLink()||s.size>1024*1024||secret&&(s.mode&0o077))fail('FACTORY_LOCAL_FILE');return JSON.parse(await readFile(path,'utf8'))}
async function api(base,op,data,token,fetcher=fetch){
 const r=await fetcher(origin(base)+'/api/app-factory/'+op,{method:'POST',redirect:'error',signal:AbortSignal.timeout(20000),headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},body:JSON.stringify(data)});
 let j;try{j=await r.json()}catch{fail('FACTORY_RESPONSE_INVALID')}if(!r.ok)fail(/^FACTORY_[A-Z0-9_]+$/.test(j.error??'')?j.error:'FACTORY_GATEWAY_ERROR');return j;
}
export async function deviceLogin(base,sessionFile,{fetcher=fetch,onPair=console.error,pause=sleep}={}){
 origin(base);try{await lstat(sessionFile);fail('FACTORY_SESSION_FILE_EXISTS')}catch(e){if(e.code!=='ENOENT')throw e}
 const verifier=randomBytes(32).toString('base64url'),challenge=createHash('sha256').update(verifier).digest('base64url');
 const d=await api(base,'device',{challenge},null,fetcher);
 const url=new URL(d.verificationUri);if(!opaque(d.device)||!(/^[A-F0-9]{12}$/).test(d.userCode)||url.origin!==base||url.pathname!=='/api/app-factory/authorize'||url.searchParams.get('device')!==d.device)fail('FACTORY_PAIR_INVALID');
 onPair('打开 '+url.href+'，登录 AILAB 并输入配对码 '+d.userCode+'。不要向智能体提供密码。');
 const end=Date.now()+600000;while(Date.now()<end){
  const a=await api(base,'exchange',{device:d.device,verifier},null,fetcher);
  if(a.status==='AUTHORIZED'){if(!opaque(a.accessToken)||!Number.isSafeInteger(a.expiresAt)||a.expiresAt<=Date.now())fail('FACTORY_SESSION_INVALID');await writeFile(sessionFile,JSON.stringify({origin:base,accessToken:a.accessToken,expiresAt:a.expiresAt})+'\n',{flag:'wx',mode:0o600});return {status:'AUTHORIZED',expiresAt:a.expiresAt}}
  if(a.status!=='PENDING')fail('FACTORY_PAIR_INVALID');await pause(5000)
 }fail('FACTORY_DEVICE_EXPIRED');
}
async function session(file){const s=await read(file,true);origin(s.origin);if(!opaque(s.accessToken)||s.expiresAt<=Date.now())fail('FACTORY_LOGIN_REQUIRED');return s}
const call=(s,op,p,fetcher)=>api(s.origin,op,p,s.accessToken,fetcher);
export async function cloudProfile(file,fetcher=fetch){const s=await session(file);return call(s,'profile',{},fetcher)}
export async function cloudRequest(file,appId,commit,version,output,fetcher=fetch){
 const s=await session(file),p=await call(s,'profile',{},fetcher),a=p.apps.find(x=>x.appId===appId);if(!a)fail('FACTORY_APP_FORBIDDEN');
 const r=releaseRequest({appId,commit,version,repository:a.repository,requestId:randomUUID()}),out=resolve(output);
 await mkdir(out,{mode:0o700});await writeFile(join(out,'request.json'),JSON.stringify({origin:s.origin,request:r},null,2)+'\n',{flag:'wx',mode:0o600});
 return call(s,'release',r,fetcher);
}
export async function cloudResume(file,output,{fetcher=fetch,pause=sleep,waitMs=30*60000}={}){
 const s=await session(file),out=resolve(output),saved=await read(join(out,'request.json')),r=releaseRequest(saved.request);if(saved.origin!==s.origin)fail('FACTORY_ORIGIN_MISMATCH');
 const p=await call(s,'profile',{},fetcher),a=p.apps.find(x=>x.appId===r.appId&&x.repository===r.repository);if(!a)fail('FACTORY_APP_FORBIDDEN');
 const end=Date.now()+waitMs;let v;do{v=await call(s,'status',{requestId:r.requestId},fetcher);if(v.status==='COMPLETED')break;if(Date.now()>=end)fail('FACTORY_PENDING_RESUME');await pause(10000)}while(true);
 if(v.conclusion!=='success')fail('FACTORY_RELEASE_FAILED');
 const d=await call(s,'download',{requestId:r.requestId},fetcher);
 if(d.runId!==v.runId||d.requestId!==r.requestId||!(/^[a-f0-9]{64}$/).test(d.artifactSha256)||!Number.isSafeInteger(d.size)||d.size<1||d.size>220*1024**2)fail('FACTORY_ARTIFACT_INVALID');
 const url=new URL(d.downloadUrl);if(url.protocol!=='https:'||url.username||url.password||!(/\.blob\.core\.windows\.net$|\.actions\.githubusercontent\.com$|^github-production-repository-file-.*\.s3\.amazonaws\.com$/.test(url.hostname)))fail('FACTORY_ARTIFACT_INVALID');
 const dir=await mkdtemp(join(tmpdir(),'factory-cloud-')),signed=join(out,'signed');let created=false;
 try{
  const zip=join(dir,'artifact.zip'),resp=await fetcher(url,{redirect:'error',signal:AbortSignal.timeout(180000)});if(!resp.ok||!resp.body)fail('FACTORY_ARTIFACT_DOWNLOAD');
  let count=0;const bound=new Transform({transform(chunk,enc,cb){count+=chunk.length;cb(count>d.size?Error('FACTORY_ARTIFACT_SIZE'):null,chunk)}});
  await pipeline(Readable.fromWeb(resp.body),bound,createWriteStream(zip,{flags:'wx',mode:0o600}));
  if(count!==d.size||await shaFile(zip)!==d.artifactSha256)fail('FACTORY_ARTIFACT_DIGEST');
  const stage=join(dir,'signed'),unzip=spawnSync('python3',[fileURLToPath(new URL('./app-factory-unzip.py',import.meta.url)),zip,stage],{timeout:120000,stdio:'ignore'});if(unzip.status!==0)fail('FACTORY_ARTIFACT_EXTRACT');
  const pack=join(stage,'app.npkg'),info=await inspectPackage(pack,p.trust),m=info.index.manifest,digest=await shaFile(pack),report=await read(join(stage,'sign-result.json'));
  if(m.id!==r.appId||m.version!==r.version||info.keyId!==a.keyId||report.requestId!==r.requestId||report.sourceCommit!==r.commit||report.sha256!==digest||report.packageDigest!==info.packageDigest||report.keyId!==info.keyId||report.status!=='SIGNED_NOT_DEPLOYED'||(await readFile(join(stage,'app.npkg.sha256'),'utf8')).trim()!==digest+'  app.npkg')fail('FACTORY_RELEASE_BINDING');
  await extractPackage(pack,info,join(dir,'verified'));if(await shaFile(pack)!==digest)fail('FACTORY_PACKAGE_CHANGED');
  await mkdir(signed,{mode:0o700});created=true;const {copyFile}=await import('node:fs/promises');for(const n of ['app.npkg','app.npkg.sha256','sign-result.json'])await copyFile(join(stage,n),join(signed,n));
  return {status:'VERIFIED_PACKAGE_NOT_DEPLOYED',appId:m.id,version:m.version,package:join(signed,'app.npkg'),sha256:digest,runId:v.runId};
 }catch(e){if(created)await rm(signed,{recursive:true,force:true});throw e}finally{await rm(dir,{recursive:true,force:true})}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 try{const [op,...a]=process.argv.slice(2);let r;
 if(op==='login'&&a.length===2)r=await deviceLogin(a[0],a[1]);
 else if(op==='profile'&&a.length===1)r=await cloudProfile(a[0]);
 else if(op==='jobs'&&a.length===1)r=await call(await session(a[0]),'jobs',{});
 else if(op==='release'&&a.length===5){await cloudRequest(...a);r=await cloudResume(a[0],a[4])}
 else if(op==='resume'&&a.length===2)r=await cloudResume(a[0],a[1]);
 else if(op==='logout'&&a.length===1){const s=await session(a[0]);await call(s,'logout',{});await rm(a[0]);r={status:'LOGGED_OUT'}}
 else fail('USAGE: login ORIGIN SESSION | profile SESSION | jobs SESSION | release SESSION APP_ID COMMIT VERSION NEW_OUTPUT | resume SESSION OUTPUT | logout SESSION');
 console.log(JSON.stringify(r,null,2));
 }catch(e){console.error(e.message);process.exitCode=1}
}
