// Server-only SDK. Never place the confidential client secret in browser code.
import {randomBytes,createHash,timingSafeEqual} from 'node:crypto';
const opaque=/^[A-Za-z0-9_-]{43}$/;
export function identityClient({origin,clientId,clientSecret,redirectUri}){
 const host=new URL(origin),callback=new URL(redirectUri);
 if(host.protocol!=='https:'||host.origin!==origin||callback.protocol!=='https:'||callback.username||callback.password||callback.search||callback.hash||!opaque.test(clientSecret)||!/^[a-f0-9-]{36}$/.test(clientId))throw Error('AILAB_IDENTITY_CONFIG');
 async function call(op,params){const r=await fetch(origin+'/api/identity/'+op,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({clientId,clientSecret,...params}),redirect:'error',cache:'no-store',signal:AbortSignal.timeout(5000)});if(!r.ok)throw Error('AILAB_IDENTITY_'+r.status);return r.json()}
 return {
  begin(){const state=randomBytes(32).toString('base64url'),verifier=randomBytes(32).toString('base64url'),challenge=createHash('sha256').update(verifier).digest('base64url');return {state,verifier,expiresAt:Date.now()+300000,url:origin+'/api/identity/authorize?'+new URLSearchParams({clientId,redirectUri,state,challenge})}},
  async exchange({code,state,pending}){if(!opaque.test(code)||!opaque.test(state)||!opaque.test(pending?.state)||!opaque.test(pending?.verifier)||!Number.isSafeInteger(pending.expiresAt)||pending.expiresAt<=Date.now()||!timingSafeEqual(Buffer.from(state),Buffer.from(pending.state)))throw Error('AILAB_IDENTITY_STATE');return call('token',{code,verifier:pending.verifier,redirectUri})},
  profile(accessToken){if(!opaque.test(accessToken))throw Error('AILAB_IDENTITY_TOKEN');return call('profile',{accessToken})},
  revoke(accessToken){if(!opaque.test(accessToken))throw Error('AILAB_IDENTITY_TOKEN');return call('revoke',{accessToken})}
 }
}

// Optional lightweight session adapter for a single Next.js Node process.
// Use one dynamic route module to avoid duplicate in-memory maps across bundles.
// Tokens never enter browser cookies. Apps with multiple processes must implement
// their own shared server-side session storage using the lower-level client.
export function identitySession({client,appOrigin,basePath='',home=basePath+'/'}) {
 const u=new URL(appOrigin);
 if(u.protocol!=='https:'||u.origin!==appOrigin||! /^(?:\/[A-Za-z0-9_-]+)*$/.test(basePath)||!home.startsWith(basePath+'/')||home.startsWith('//')||new URL(home,appOrigin).origin!==appOrigin||new URL(home,appOrigin).pathname!==home)throw Error('AILAB_SESSION_CONFIG');
 const prefix='__Secure-ailab-'+createHash('sha256').update(appOrigin+basePath).digest('hex').slice(0,16);
 const pending=new Map(),sessions=new Map(),limit=128,ttl=300000;
 const token=()=>randomBytes(32).toString('base64url');
 const clean=()=>{const n=Date.now();for(const map of [pending,sessions])for(const [k,v] of map)if(v.exp<=n)map.delete(k)};
 const cookie=(kind,value,seconds)=>prefix+'-'+kind+'='+value+'; Path='+(basePath||'/')+'; Secure; HttpOnly; SameSite=Lax; Max-Age='+seconds;
 const get=(req,kind)=>{const key=prefix+'-'+kind+'=',parts=(req.headers.get('cookie')||'').split(';').map(x=>x.trim()).filter(x=>x.startsWith(key));return parts.length===1&&opaque.test(parts[0].slice(key.length))?parts[0].slice(key.length):''};
 const headers={'Cache-Control':'no-store','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff'};
 const response=(status,data,extra={})=>Response.json(data,{status,headers:{...headers,...extra}});
 const redirect=(url,extra={})=>new Response(null,{status:303,headers:{...headers,Location:url,...extra}});
 const consume=(map,key)=>{const x=map.get(key);map.delete(key);return x};
 const clear=kind=>cookie(kind,'',0);
 async function current(req){clean();const key=get(req,'session'),entry=sessions.get(key);if(!entry)return null;try{const r=await client.profile(entry.accessToken);if(!r?.profile||r.expiresIn<=0){sessions.delete(key);return null}return r.profile}catch{sessions.delete(key);return null}}
 async function handle(req,action){
  clean();
  if(action==='login'&&req.method==='POST'){
   if(req.headers.get('origin')!==appOrigin)return response(403,{error:'ORIGIN_REJECTED'});
   pending.delete(get(req,'pending'));if(pending.size>=limit)return response(429,{error:'SESSION_LIMIT'});
   const p=client.begin(),key=token();pending.set(key,{...p,exp:Math.min(p.expiresAt,Date.now()+ttl)});
   return redirect(p.url,{'Set-Cookie':cookie('pending',key,300)});
  }
  if(action==='callback'&&req.method==='GET'){
   const p=consume(pending,get(req,'pending')),q=new URL(req.url).searchParams;
   if(!p||q.getAll('code').length!==1||q.getAll('state').length!==1)return response(400,{error:'INVALID_CALLBACK'},{'Set-Cookie':clear('pending')});
   if(sessions.size>=limit)return response(429,{error:'SESSION_LIMIT'},{'Set-Cookie':clear('pending')});
   // Reserve before awaiting remote exchange, bounding concurrent callbacks.
   const key=token();sessions.set(key,{exp:Date.now()+10000});
   try{
    const v=await client.exchange({code:q.get('code'),state:q.get('state'),pending:p});
    if(!opaque.test(v.accessToken)||!Number.isSafeInteger(v.expiresIn)||v.expiresIn<=0||v.expiresIn>300)throw Error('INVALID_TOKEN');
    const old=consume(sessions,get(req,'session'));if(old?.accessToken)await client.revoke(old.accessToken).catch(()=>{});
    if(!sessions.has(key))throw Error('SESSION_EXPIRED');
    sessions.set(key,{accessToken:v.accessToken,exp:Date.now()+v.expiresIn*1000});
    const h=new Headers({...headers,Location:home});h.append('Set-Cookie',clear('pending'));h.append('Set-Cookie',cookie('session',key,v.expiresIn));return new Response(null,{status:303,headers:h});
   }catch{sessions.delete(key);return response(401,{error:'IDENTITY_EXCHANGE_FAILED'},{'Set-Cookie':clear('pending')})}
  }
  if(action==='profile'&&req.method==='GET'){const profile=await current(req);return profile?response(200,{profile}):response(401,{error:'AUTH_REQUIRED'},{'Set-Cookie':clear('session')})}
  if(action==='logout'&&req.method==='POST'){
   if(req.headers.get('origin')!==appOrigin)return response(403,{error:'ORIGIN_REJECTED'});
   const old=consume(sessions,get(req,'session'));pending.delete(get(req,'pending'));
   let revoked=true;if(old?.accessToken)try{await client.revoke(old.accessToken)}catch{revoked=false}
   const h=new Headers(headers);h.append('Set-Cookie',clear('session'));h.append('Set-Cookie',clear('pending'));return Response.json({ok:true,remoteRevoked:revoked},{headers:h})
  }
  return response(405,{error:'METHOD_OR_ACTION'});
 }
 return {handle,current};
}

// Cooperative gateway helpers for apps behind OpenInfinite Traefik forwardAuth.
// Only trust these headers when running inside the platform ingress network.
export function readGatewayIdentity(req){
 const userId=req?.headers?.get?.('x-ailab-user-id')||'';
 const accessMode=req?.headers?.get?.('x-ailab-access-mode')||'public';
 if(!userId)return null;
 let name=req.headers.get('x-ailab-user-name')||'';
 try{name=decodeURIComponent(name);}catch{}
 return {userId,name,role:req.headers.get('x-ailab-user-role')||'viewer',accessMode};
}

export function isGatewayLoginRequired(req){
 const accessMode=req?.headers?.get?.('x-ailab-access-mode')||'';
 return Boolean(accessMode&&accessMode!=='public'&&accessMode!=='probe-exempt');
}
