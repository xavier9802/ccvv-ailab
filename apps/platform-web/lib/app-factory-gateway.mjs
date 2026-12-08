// App Factory Gateway: narrow device authorization and release task broker.
// No application code execution, GitHub token or signing key returned to clients.
import {createHash,randomBytes,randomUUID,timingSafeEqual} from 'node:crypto';
import {actor,bootstrap,login,signSession,parseSession} from './catalog.mjs';
import {readFile,lstat} from 'node:fs/promises';
import {createInstallationToken,githubApi} from './github-app.mjs';
import {releaseRequest} from '../../../packages/contracts/app-factory-auto.mjs';
import {approvedRuntime} from '../../../packages/contracts/app-factory.mjs';
const H=v=>createHash('sha256').update(v).digest('hex');
const secret=()=>randomBytes(32).toString('base64url');
const opaque=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{43}$/.test(v);
const hex=v=>typeof v==='string'&&/^[a-f0-9]{40}$/.test(v);
const repo=v=>typeof v==='string'&&/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(v);
const uuid=v=>typeof v==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(v);
const id=v=>typeof v==='string'&&v.length<=100&&/^[a-z][a-z0-9-]*(\.[a-z][a-z0-9-]*){2,}$/.test(v);
const die=(message,status=400)=>{throw Object.assign(Error(message),{status})};
const json=(v,status=200)=>Response.json(v,{status,headers:{'Cache-Control':'no-store','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff'}});
const esc=v=>String(v).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const cookie=req=>req.headers.get('cookie')?.split(';').map(x=>x.trim()).find(x=>x.startsWith('np_session='))?.slice(11)||'';
const audit=(u,action,target)=>({id:randomUUID(),actor:u.name,action,target,createdAt:new Date().toISOString()});
const eq=(a,b)=>typeof a==='string'&&typeof b==='string'&&a.length===b.length&&timingSafeEqual(Buffer.from(a),Buffer.from(b));
const exact=(o,fields)=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).sort().join(',')===fields;
function state(s){return s.appFactory??={devices:[],tokens:[],grants:[],jobs:[]}}
function prune(d,t){d.devices=d.devices.filter(x=>x.exp>t);d.tokens=d.tokens.filter(x=>x.exp>t);d.jobs=d.jobs.filter(x=>x.createdAt>t-30*86400000)}
function size(s){if(Buffer.byteLength(JSON.stringify(s))>480000)die('FACTORY_STORAGE_LIMIT',409)}
function origin(env){let u;try{u=new URL(env.NP_PUBLIC_ORIGIN)}catch{die('FACTORY_ORIGIN',503)}if(u.origin!==env.NP_PUBLIC_ORIGIN||u.protocol!=='https:'&&!(env.NODE_ENV!=='production'&&u.hostname==='localhost'&&u.protocol==='http:'))die('FACTORY_ORIGIN',503);return u.origin}
function user(s,id,env){return id==='root'?bootstrap(env):s.users.find(x=>x.id===id)}
function checkOrigin(req,env){if(req.headers.get('origin')!==origin(env))die('ORIGIN_REJECTED',403)}
function serverOnly(req){if(req.headers.has('origin')||req.headers.has('cookie'))die('FACTORY_SERVER_ONLY',403)}
function admin(s,req,env){const u=actor(s,cookie(req),env);if(u?.role!=='admin')die('FORBIDDEN',403);return u}
function allowed(d,userId){return d.grants.filter(g=>g.userId===userId)}
function authenticate(s,d,req,env,t){
 const token=req.headers.get('authorization')?.match(/^Bearer ([A-Za-z0-9_-]{43})$/)?.[1];
 if(!opaque(token))die('FACTORY_TOKEN_REQUIRED',401);
 const rec=d.tokens.find(x=>eq(x.hash,H(token))&&x.exp>t),u=rec&&user(s,rec.userId,env);
 if(!u||u.rev!==rec.rev||(s.revokedSessions??[]).some(x=>x.exp>t&&x.hash===rec.session)||!allowed(d,u.id).length)die('FACTORY_TOKEN_REVOKED',401);
 return {u,rec};
}
async function body(req,form=false){
 if(req.headers.get('content-type')?.split(';')[0]!== (form?'application/x-www-form-urlencoded':'application/json'))die('FACTORY_CONTENT_TYPE',415);
 const r=req.body?.getReader();if(!r)die('FACTORY_BODY');let n=0,parts=[];
 while(true){const {done,value}=await r.read();if(done)break;n+=value.length;if(n>8192){await r.cancel();die('FACTORY_BODY_LIMIT',413)}parts.push(value)}
 const raw=Buffer.concat(parts).toString();if(form){const p=new URLSearchParams(raw);if(new Set(p.keys()).size!==[...p.keys()].length)die('FACTORY_DUPLICATE_FIELD');return Object.fromEntries(p)}
 let p;try{p=JSON.parse(raw)}catch{die('FACTORY_BODY')}if(!p||typeof p!=='object'||Array.isArray(p))die('FACTORY_BODY');return p;
}
// Image-only upgrades retain the existing Core read-only release-app mount.
// An independent subdirectory and explicit enable marker are required.
const defaultRoot='/run/release-app/app-factory';
async function effectiveEnv(env){
 if(env.NP_FACTORY_ENABLED==='false')die('FACTORY_NOT_CONFIGURED',503);
 if(env.NP_FACTORY_ENABLED==='true')return env;
 const marker=defaultRoot+'/enabled';let st;
 try{st=await lstat(marker)}catch(e){if(e.code==='ENOENT')die('FACTORY_NOT_CONFIGURED',503);throw e}
 if(!st.isFile()||st.isSymbolicLink()||st.size>16||(await readFile(marker,'utf8')).trim()!=='true')die('FACTORY_NOT_CONFIGURED',503);
 return {...env,NP_FACTORY_ENABLED:'true',NP_FACTORY_PROFILE_FILE:defaultRoot+'/profile.json',NP_FACTORY_GITHUB_TOKEN_FILE:defaultRoot+'/controller.token'};
}
async function config(env){
 if(env.NP_FACTORY_ENABLED!=='true'||!env.NP_FACTORY_PROFILE_FILE)die('FACTORY_NOT_CONFIGURED',503);
 const st=await lstat(env.NP_FACTORY_PROFILE_FILE);if(!st.isFile()||st.isSymbolicLink()||st.size>131072)die('FACTORY_PROFILE_INVALID',503);
 const p=JSON.parse(await readFile(env.NP_FACTORY_PROFILE_FILE,'utf8'));
 if(!exact(p,'apps,controlCommit,controlRepo,controlRepoId,format,trust')||p.format!==1||!repo(p.controlRepo)||!hex(p.controlCommit)||!Number.isSafeInteger(p.controlRepoId)||p.controlRepoId<1||!Array.isArray(p.apps)||!p.apps.length||p.apps.length>60||!Array.isArray(p.trust?.keys)||!p.trust?.runtimes)die('FACTORY_PROFILE_INVALID',503);
 approvedRuntime(p.trust);
 const ids=new Set();
 for(const a of p.apps){if(!exact(a,'appId,keyId,repository,repositoryId,slug')||!id(a.appId)||!repo(a.repository)||a.repository===p.controlRepo||!Number.isSafeInteger(a.repositoryId)||a.repositoryId<1||!(/^[a-z][a-z0-9-]{1,39}$/).test(a.slug)||!(/^[A-Za-z0-9_-]{1,64}$/).test(a.keyId)||ids.has(a.appId)||p.trust.keys.filter(k=>k.id===a.keyId&&k.appIds?.includes(a.appId)).length!==1)die('FACTORY_PROFILE_INVALID',503);ids.add(a.appId)}
 return p;
}
const target=(p,appId)=>p.apps.find(x=>x.appId===appId);
const grant=(d,u,p,appId)=>{const a=target(p,appId);if(!a||!allowed(d,u.id).some(g=>g.appId===appId))die('FACTORY_APP_FORBIDDEN',403);return a};
function page(device,u,message=''){
 const hidden='<input type="hidden" name="device" value="'+esc(device)+'">';
 return new Response('<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>AILAB 开发授权</title><style>body{font:16px system-ui;background:#f4f7fb;color:#15243a;margin:0;display:grid;min-height:100vh;place-items:center}main{background:white;padding:32px;border:1px solid #dee7f2;border-radius:20px;width:min(420px,80vw)}input:not([type=hidden]),button{box-sizing:border-box;width:100%;padding:12px;margin:8px 0;border-radius:8px;border:1px solid #ccd7e8}button{background:#2563eb;color:white;border:0}small{color:#52647e}</style><main><small>CCVV AILAB / APP FACTORY</small><h1>授权开发智能体</h1><p>仅允许已分配应用的构建、签名任务与制品下载，不授予平台管理或部署权限。</p><p>'+esc(message)+'</p>'+(u?'<form method="post">'+hidden+'<input type="hidden" name="action" value="approve"><label>输入智能体显示的配对码<input name="code" required maxlength="12" autocomplete="off"></label><button>以 '+esc(u.name)+' 授权</button></form>':'<form method="post">'+hidden+'<input type="hidden" name="action" value="login"><label>平台账号<input name="name" required autocomplete="username"></label><label>密码<input name="password" type="password" required autocomplete="current-password"></label><button>登录 AILAB</button></form>')+'<small>只在你主动发起的开发会话中输入配对码。</small></main></html>',{headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','Referrer-Policy':'no-referrer','Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",'X-Frame-Options':'DENY','X-Content-Type-Options':'nosniff'}});
}
const providerEnv=e=>({NP_RELEASE_GITHUB_APP_ID:e.NP_FACTORY_GITHUB_APP_ID,NP_RELEASE_GITHUB_INSTALLATION_ID:e.NP_FACTORY_GITHUB_INSTALLATION_ID,NP_RELEASE_GITHUB_PRIVATE_KEY_FILE:e.NP_FACTORY_GITHUB_PRIVATE_KEY_FILE});
async function github(p,env,fetcher,write=false){
 let token;
 if(env.NP_FACTORY_GITHUB_TOKEN_FILE){
  if(env.NP_FACTORY_GITHUB_APP_ID||env.NP_FACTORY_GITHUB_INSTALLATION_ID)die('FACTORY_PROVIDER_CONFLICT',503);
  const st=await lstat(env.NP_FACTORY_GITHUB_TOKEN_FILE);if(!st.isFile()||st.isSymbolicLink()||(st.mode&0o077)||st.size>4096)die('FACTORY_PROVIDER_SECRET_INVALID',503);
  token=(await readFile(env.NP_FACTORY_GITHUB_TOKEN_FILE,'utf8')).trim();if(!/^github_pat_[A-Za-z0-9_]+$/.test(token))die('FACTORY_PROVIDER_SECRET_INVALID',503);
 }else token=await createInstallationToken(p.controlRepo,{actions:write?'write':'read',contents:'read'},providerEnv(env),fetcher);
 const call=(path,opts)=>githubApi(token,path,opts,fetcher),r=await call('/repos/'+p.controlRepo),h=await call('/repos/'+p.controlRepo+'/commits/main');
 if(r.id!==p.controlRepoId||r.full_name!==p.controlRepo||r.private!==true||r.default_branch!=='main'||h.sha!==p.controlCommit)die('FACTORY_CONTROLLER_IDENTITY',503);
 return {call,token};
}
function jobView(j){return {requestId:j.request.requestId,appId:j.request.appId,version:j.request.version,commit:j.request.commit,repository:j.request.repository,status:j.status,runId:j.runId??null,conclusion:j.conclusion??null}}
function matching(rows,j,p){const r=rows.filter(x=>x.display_title==='app-sign '+j.request.requestId);if(r.length>1)die('FACTORY_DUPLICATE_RUN',409);if(!r.length)return null;const x=r[0];if(!Number.isSafeInteger(x.id)||x.head_sha!==p.controlCommit||x.head_branch!=='main'||x.event!=='workflow_dispatch'||x.repository?.id!==p.controlRepoId)die('FACTORY_RUN_IDENTITY',409);return x}
export async function factoryGateway(req,store,op,env=process.env,fetcher=fetch){
 try{
  origin(env);if(!env.NP_SESSION_SECRET||env.NP_SESSION_SECRET.length<32||!env.NP_ADMIN_PASSWORD_HASH)die('AUTH_NOT_CONFIGURED',503);
  env=await effectiveEnv(env);
  const p=await config(env),t=Date.now();
  if(op==='admin'){
   if(req.method==='GET'){const s=await store.read();admin(s,req,env);const d=state(s);return json({apps:p.apps,grants:d.grants,devices:d.tokens.filter(x=>x.exp>t).map(({id,userId,exp})=>({id,userId,exp})),users:[{id:'root',name:bootstrap(env).name},...s.users.map(({id,name})=>({id,name}))]})}
   if(req.method!=='POST')die('METHOD',405);checkOrigin(req,env);const b=await body(req);
   return json(await store.transact(s=>{const u=admin(s,req,env),d=state(s);prune(d,t);if(b.action==='grant'){if(!user(s,b.userId,env)||!target(p,b.appId)||d.grants.length>=200)die('FACTORY_GRANT_INVALID');if(!d.grants.some(g=>g.userId===b.userId&&g.appId===b.appId))d.grants.push({userId:b.userId,appId:b.appId})}else if(b.action==='revoke'){d.grants=d.grants.filter(g=>g.userId!==b.userId||g.appId!==b.appId);d.tokens=d.tokens.filter(x=>x.userId!==b.userId)}else if(b.action==='revoke-device'){d.tokens=d.tokens.filter(x=>x.id!==b.id)}else die('FACTORY_ADMIN_ACTION');size(s);return {value:{ok:true},audit:audit(u,'factory-'+b.action,b.appId??b.id)}}));
  }
  if(op==='authorize'){
   if(req.method==='GET'){const device=new URL(req.url).searchParams.get('device');if(!opaque(device))die('FACTORY_DEVICE_INVALID');const s=await store.read(),x=state(s).devices.find(x=>x.device===device&&x.exp>t&&!x.approved);if(!x)die('FACTORY_DEVICE_EXPIRED',410);return page(device,actor(s,cookie(req),env))}
   if(req.method!=='POST')die('METHOD',405);checkOrigin(req,env);const b=await body(req,true);if(!opaque(b.device))die('FACTORY_DEVICE_INVALID');
   if(b.action==='login'){const u=await store.transact(s=>{if(!state(s).devices.some(x=>x.device===b.device&&x.exp>t&&!x.approved))die('FACTORY_DEVICE_EXPIRED',410);return {value:login(s,b,env)}});if(!u)die('LOGIN_FAILED_OR_RATE_LIMITED',401);return new Response(null,{status:303,headers:{Location:'/api/app-factory/authorize?device='+b.device,'Cache-Control':'no-store','Set-Cookie':'np_session='+signSession(u,env.NP_SESSION_SECRET)+'; Path=/; HttpOnly; SameSite=Strict; Max-Age=28800'+(env.NODE_ENV==='production'?'; Secure':'')}})}
   if(b.action!=='approve')die('FACTORY_DEVICE_INVALID');
   const result=await store.transact(s=>{const d=state(s),u=actor(s,cookie(req),env),x=d.devices.find(x=>x.device===b.device&&x.exp>t&&!x.approved);if(!x)die('FACTORY_DEVICE_EXPIRED',410);if(!u||!allowed(d,u.id).length)die('FACTORY_GRANT_REQUIRED',403);if(!eq(x.codeHash,H(b.code??''))){x.attempts++;if(x.attempts>=5)d.devices=d.devices.filter(y=>y!==x);return {value:false}}const rec=user(s,u.id,env);x.approved={userId:u.id,rev:rec.rev,session:H(cookie(req)),sessionExp:parseSession(cookie(req),env.NP_SESSION_SECRET).exp};return {value:true,audit:audit(u,'factory-device-approve',x.device.slice(0,8))}});
   return result?new Response('授权完成，请关闭此页面并返回智能体。',{headers:{'Content-Type':'text/plain; charset=utf-8','Cache-Control':'no-store','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff'}}):page(b.device,actor(await store.read(),cookie(req),env),'配对码错误，请重试。');
  }
  if(req.method!=='POST')die('METHOD',405);serverOnly(req);const b=await body(req);
  if(op==='device'){
   if(!exact(b,'challenge')||!opaque(b.challenge))die('FACTORY_DEVICE_INVALID');
   return json(await store.transact(s=>{const d=state(s);prune(d,t);if(d.devices.length>=40)die('FACTORY_DEVICE_LIMIT',429);const device=secret(),code=randomBytes(6).toString('hex').toUpperCase();d.devices.push({device,challenge:b.challenge,codeHash:H(code),attempts:0,exp:t+600000});size(s);return {value:{device,userCode:code,verificationUri:origin(env)+'/api/app-factory/authorize?device='+device,expiresIn:600,interval:5}}}));
  }
  if(op==='exchange'){
   if(!exact(b,'device,verifier')||!opaque(b.device)||!opaque(b.verifier))die('FACTORY_DEVICE_INVALID');
   return json(await store.transact(s=>{const d=state(s);prune(d,t);const x=d.devices.find(x=>x.device===b.device);if(!x||!eq(x.challenge,createHash('sha256').update(b.verifier).digest('base64url')))die('FACTORY_DEVICE_INVALID',401);if(!x.approved)return {value:{status:'PENDING'}};const a=x.approved,u=user(s,a.userId,env);if(!u||u.rev!==a.rev||a.sessionExp<=t||(s.revokedSessions??[]).some(y=>y.exp>t&&y.hash===a.session)||!allowed(d,u.id).length)die('FACTORY_GRANT_REQUIRED',403);if(d.tokens.length>=40)die('FACTORY_TOKEN_LIMIT',429);const token=secret(),exp=Math.min(t+8*3600000,a.sessionExp);d.tokens.push({id:randomUUID(),hash:H(token),userId:u.id,rev:u.rev,session:a.session,exp});d.devices=d.devices.filter(y=>y!==x);size(s);return {value:{status:'AUTHORIZED',accessToken:token,expiresAt:exp},audit:audit(u,'factory-device-exchange',u.id)}}));
  }
  const s=await store.read(),d=state(s),{u,rec}=authenticate(s,d,req,env,t);
  if(op==='profile'){const apps=p.apps.filter(a=>allowed(d,u.id).some(g=>g.appId===a.appId));return json({user:{id:u.id,name:u.name},expiresAt:rec.exp,apps,trust:{runtimes:p.trust.runtimes,keys:p.trust.keys.filter(k=>apps.some(a=>a.keyId===k.id)).map(k=>({id:k.id,publicKey:k.publicKey,appIds:k.appIds.filter(id=>apps.some(a=>a.appId===id)),idPrefixes:[],allowConfiguration:k.allowConfiguration===true,allowDatabase:k.allowDatabase===true,allowDbSchema:k.allowDbSchema===true,allowStatefulUpgrade:k.allowStatefulUpgrade===true,allowStorage:k.allowStorage===true}))}})}
  if(op==='logout'){await store.transact(s=>{const d=state(s);authenticate(s,d,req,env,t);d.tokens=d.tokens.filter(x=>x.id!==rec.id);return {value:true,audit:audit(u,'factory-device-logout',rec.id)}});return json({ok:true})}
  if(op==='jobs'){if(!exact(b,''))die('FACTORY_ACTION_INVALID');return json({jobs:d.jobs.filter(j=>j.userId===u.id&&j.createdAt>t-30*86400000&&p.apps.some(a=>a.appId===j.request.appId)&&allowed(d,u.id).some(g=>g.appId===j.request.appId)).map(jobView)})}
  if(op==='release'){
   let r;try{r=releaseRequest(b)}catch{die('FACTORY_RELEASE_REQUEST_INVALID')};const a=grant(d,u,p,r.appId);if(a.repository!==r.repository)die('FACTORY_SOURCE_FORBIDDEN',403);
   // Check provider and immutable controller identity before allocating a new task.
   // Replays of persisted requests return their existing record without dispatch.
   const prior=d.jobs.find(x=>x.request.requestId===r.requestId);
   if(prior){if(prior.userId!==u.id||Object.keys(r).some(k=>prior.request[k]!==r[k]))die('FACTORY_REQUEST_CONFLICT',409);return json(jobView(prior))}
   const provider=await github(p,env,fetcher,true);
   const existing=await store.transact(s=>{const d=state(s);authenticate(s,d,req,env,t);grant(d,u,p,r.appId);prune(d,t);const old=d.jobs.find(x=>x.request.requestId===r.requestId);if(old){if(old.userId!==u.id||Object.keys(r).some(k=>old.request[k]!==r[k]))die('FACTORY_REQUEST_CONFLICT',409);return {value:jobView(old)}}if(d.jobs.length>=80||d.jobs.filter(x=>x.userId===u.id&&['DISPATCHING','REQUESTED','DISPATCH_UNKNOWN','RUNNING'].includes(x.status)).length>=3)die('FACTORY_JOB_LIMIT',429);d.jobs.push({request:r,userId:u.id,controlCommit:p.controlCommit,createdAt:t,status:'DISPATCHING'});size(s);return {value:null,audit:audit(u,'factory-release-request',r.requestId)}});
   if(existing)return json(existing);
   let status='REQUESTED';try{await provider.call('/repos/'+p.controlRepo+'/actions/workflows/app-sign.yml/dispatches',{method:'POST',body:{ref:'main',inputs:{request_id:r.requestId,source_repo:r.repository,source_commit:r.commit,app_id:r.appId,version:r.version}}})}catch{status='DISPATCH_UNKNOWN'}
   return json(await store.transact(s=>{const j=state(s).jobs.find(x=>x.request.requestId===r.requestId);if(j.status==='DISPATCHING')j.status=status;return {value:jobView(j)}}),202);
  }
  if(!['status','download'].includes(op)||!exact(b,'requestId')||!uuid(b.requestId))die('FACTORY_ACTION_INVALID');
  const j=d.jobs.find(x=>x.request.requestId===b.requestId&&x.userId===u.id);if(!j)die('FACTORY_JOB_NOT_FOUND',404);grant(d,u,p,j.request.appId);if(j.controlCommit!==p.controlCommit)die('FACTORY_CONTROLLER_CHANGED',409);
  const {call,token}=await github(p,env,fetcher);
  const run=j.runId?matching([await call('/repos/'+p.controlRepo+'/actions/runs/'+j.runId)],j,p):matching((await call('/repos/'+p.controlRepo+'/actions/workflows/app-sign.yml/runs?branch=main&event=workflow_dispatch&per_page=100')).workflow_runs??[],j,p);
  if(!run)return json(jobView(j));
  const v=await store.transact(s=>{const d=state(s);authenticate(s,d,req,env,t);grant(d,u,p,j.request.appId);const x=d.jobs.find(x=>x.request.requestId===b.requestId&&x.userId===u.id);x.runId=run.id;x.status=run.status==='completed'?'COMPLETED':'RUNNING';x.conclusion=run.conclusion;return {value:jobView(x)}});
  if(op==='status')return json(v);
  if(v.status!=='COMPLETED'||v.conclusion!=='success')die('FACTORY_RELEASE_NOT_READY',409);
  const artifacts=await call('/repos/'+p.controlRepo+'/actions/runs/'+run.id+'/artifacts?per_page=100'),a=(artifacts.artifacts??[]).filter(x=>x.name==='ailab-signed-app'&&!x.expired);
  if(a.length!==1||!Number.isSafeInteger(a[0].id)||!Number.isSafeInteger(a[0].size_in_bytes)||a[0].size_in_bytes>220*1024**2||!/^sha256:[a-f0-9]{64}$/.test(a[0].digest??''))die('FACTORY_ARTIFACT_INVALID',409);
  const res=await fetcher('https://api.github.com/repos/'+p.controlRepo+'/actions/artifacts/'+a[0].id+'/zip',{redirect:'manual',headers:{Authorization:'Bearer '+token,Accept:'application/vnd.github+json'}});
  if(res.status!==302)die('FACTORY_ARTIFACT_UNAVAILABLE',503);let url;try{url=new URL(res.headers.get('location'))}catch{die('FACTORY_ARTIFACT_UNAVAILABLE',503)}if(url.protocol!=='https:'||url.username||url.password||!(/\.blob\.core\.windows\.net$|\.actions\.githubusercontent\.com$|^github-production-repository-file-.*\.s3\.amazonaws\.com$/.test(url.hostname)))die('FACTORY_ARTIFACT_UNAVAILABLE',503);
  const latest=await store.read(),latestState=state(latest),authorized=authenticate(latest,latestState,req,env,Date.now());grant(latestState,authorized.u,p,j.request.appId);
  return json({...v,downloadUrl:url.href,artifactSha256:a[0].digest.slice(7),size:a[0].size_in_bytes});
 }catch(e){return json({error:e.status&&e.message.startsWith('FACTORY_')||['AUTH_NOT_CONFIGURED','FORBIDDEN','ORIGIN_REJECTED','METHOD','LOGIN_FAILED_OR_RATE_LIMITED'].includes(e.message)?e.message:'FACTORY_UNAVAILABLE'},e.status>=400&&e.status<500?e.status:503)}
}
