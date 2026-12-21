import {createHash,randomBytes,randomUUID,timingSafeEqual} from 'node:crypto';
import {actor,bootstrap,login,signSession,parseSession,fail} from './catalog.mjs';
import {wechatPublicView,saveWechatConfig,resolveWechatChannel} from './wechat-auth.mjs';
const hash=v=>createHash('sha256').update(v).digest('hex');
const random=()=>randomBytes(32).toString('base64url');
const opaqueRE=/^[A-Za-z0-9_-]{43}$/;
const uuidRE=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const opaque={test:v=>typeof v==='string'&&opaqueRE.test(v)},uuid={test:v=>typeof v==='string'&&uuidRE.test(v)};
const now=()=>Date.now();
const json=(v,status=200)=>Response.json(v,{status,headers:{'Cache-Control':'no-store','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff'}});
const safe=(v)=>String(v).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const equal=(a,b)=>typeof a==='string'&&typeof b==='string'&&a.length===b.length&&timingSafeEqual(Buffer.from(a),Buffer.from(b));
const session=req=>req.headers.get('cookie')?.split(';').map(x=>x.trim()).find(x=>x.startsWith('np_session='))?.slice(11)||'';
const audit=(u,action,target)=>({id:randomUUID(),action,actor:u.name,target,createdAt:new Date().toISOString()});
function origin(env){const u=new URL(env.NP_PUBLIC_ORIGIN);if(u.origin!==env.NP_PUBLIC_ORIGIN||u.protocol!=='https:'&&!(env.NODE_ENV!=='production'&&u.hostname==='localhost'&&u.protocol==='http:'))fail('IDENTITY_ORIGIN_REQUIRED',503);return u.origin;}
function db(s){return s.identity??={clients:[],grants:[],codes:[],tokens:[]}}
function prune(d){const t=now();d.codes=d.codes.filter(x=>x.exp>t);d.tokens=d.tokens.filter(x=>x.exp>t)}
function limit(s){if(Buffer.byteLength(JSON.stringify(s))>480000)fail('IDENTITY_STORAGE_LIMIT',409)}
function app(s,id){const a=s.apps.find(x=>x.id===id&&!x.archived&&x.visible===true&&(!x.managed||x.managed.status==='RUNNING'));if(!a)fail('IDENTITY_APP_INACTIVE',403);return a}
function callback(s,id,env,trustedPath){
 const a=app(s,id),base=a.managed?.basePath??(a.route?.status==='OPERATOR_CONFIRMED'&&a.route.version===a.version?a.route.basePath:null);
 if(base){if(trustedPath!==true||!/^\/apps\/[a-z][a-z0-9-]{1,39}$/.test(base))fail('IDENTITY_TRUSTED_PATH_REQUIRED');return origin(env)+base+'/api/ailab/callback'}
 const u=new URL(a.url);if(u.protocol!=='https:'||u.origin===origin(env)||u.username||u.password||u.search||u.hash||!/^\/(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_-]*$/.test(u.pathname))fail('IDENTITY_EXTERNAL_HTTPS_REQUIRED');
 return u.origin+u.pathname.replace(/\/$/,'')+'/api/ailab/callback';
}
function active(s,d,id,env){const c=d.clients.find(x=>x.id===id);if(!c||c.appCreatedAt!==app(s,c.appId).createdAt||c.callback!==callback(s,c.appId,env,c.trustedPath))fail('IDENTITY_CLIENT_INACTIVE',403);return c}
function userRecord(s,id,env){return id==='root'?bootstrap(env):s.users.find(x=>x.id===id)}
function permission(s,d,c,userId,rev,env){const u=userRecord(s,userId,env),g=d.grants.find(x=>x.clientId===c.id&&x.userId===userId);if(!u||u.rev!==rev||!g)fail('IDENTITY_GRANT_REQUIRED',403);return {sub:u.id,name:u.name,appId:c.appId,role:g.role,...(u.avatar?{avatar:u.avatar}:{})}}
function invalidate(d,id,userId){const keep=x=>x.clientId!==id||(userId!==undefined&&x.userId!==userId);d.codes=d.codes.filter(keep);d.tokens=d.tokens.filter(keep)}
export function revokePlatformSession(s,value,env){
 if(!value||!actor(s,value,env))return;
 const h=hash(value),p=parseSession(value,env.NP_SESSION_SECRET);
 s.revokedSessions=(s.revokedSessions??[]).filter(x=>x.exp>now());
 if(s.revokedSessions.length>=512)fail('SESSION_REVOCATION_LIMIT',429);
 s.revokedSessions.push({hash:h,exp:p.exp});
 if(s.identity){s.identity.codes=s.identity.codes.filter(x=>x.session!==h);s.identity.tokens=s.identity.tokens.filter(x=>x.session!==h)}
 limit(s);
}
async function body(req,form=false){const mime=req.headers.get('content-type')?.split(';')[0];if(mime!==(form?'application/x-www-form-urlencoded':'application/json'))fail('IDENTITY_CONTENT_TYPE',415);const r=req.body?.getReader();if(!r)fail('IDENTITY_BODY');let size=0,parts=[];while(true){const {done,value}=await r.read();if(done)break;size+=value.length;if(size>8192){await r.cancel();fail('IDENTITY_BODY_LIMIT',413)}parts.push(value)}const raw=Buffer.concat(parts).toString();if(form){const p=new URLSearchParams(raw);if(new Set(p.keys()).size!==[...p.keys()].length)fail('IDENTITY_DUPLICATE_FIELD');return Object.fromEntries(p)}let v;try{v=JSON.parse(raw)}catch{fail('IDENTITY_BODY')}if(!v||Array.isArray(v)||typeof v!=='object')fail('IDENTITY_BODY');return v}
function checkOrigin(req,env){if(req.headers.get('origin')!==origin(env))fail('ORIGIN_REJECTED',403)}
function admin(s,req,env){const u=actor(s,session(req),env);if(u?.role!=='admin')fail('FORBIDDEN',403);return u}
const VALID_ACCESS_MODES = new Set(['public', 'authenticated', 'granted', 'admin']);
const PROBE_EXEMPT_SUFFIXES = [
  '/api/health',
  '/api/ready',
  '/ailab-health.json',
  '/manifest.webmanifest',
  '/sw.js',
  '/icon.svg',
  '/api/ailab/callback',
];

function safeAppReturnTo(raw) {
  if (typeof raw !== 'string' || !raw.startsWith('/') || raw.startsWith('//') || /[\x00-\x1f\\]/.test(raw)) {
    return '/';
  }
  if (raw === '/' || raw === '/applications' || raw === '/apps' || raw.startsWith('/apps/')) {
    return raw;
  }
  return '/';
}

function isProbeExempt(basePath, pathname) {
  if (!basePath || !pathname.startsWith(basePath)) return false;
  const suffix = pathname.slice(basePath.length);
  return PROBE_EXEMPT_SUFFIXES.includes(suffix);
}

function wantsJsonResponse(req, pathname) {
  const accept = (req.headers.get('accept') || '').toLowerCase();
  const xrw = (req.headers.get('x-requested-with') || '').toLowerCase();
  const method = (req.headers.get('x-forwarded-method') || 'GET').toUpperCase();
  return (
    method !== 'GET' ||
    xrw === 'xmlhttprequest' ||
    (accept.includes('application/json') && !accept.includes('text/html')) ||
    pathname.includes('/api/')
  );
}

function loginPage(returnTo, message = '', wechatChannel = null) {
  const safeTarget = safeAppReturnTo(returnTo);
  const wxHref = wechatChannel
    ? '/api/identity/wechat/start?' + new URLSearchParams({ channel: wechatChannel, returnTo: safeTarget }).toString()
    : '';
  const wxBtn = wxHref
    ? '<a class="wx" href="' + safe(wxHref) + '">' + (wechatChannel === 'mp' ? '微信一键登录' : '微信扫码登录') + '</a>'
    : '';
  return new Response(
    '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>OpenInfinite 平台登录</title><style>body{font:16px system-ui;background:#f4f7fb;color:#15243a;margin:0;display:grid;min-height:100vh;place-items:center}main{background:white;padding:32px;border:1px solid #dee7f2;border-radius:16px;width:min(400px,84vw)}input:not([type=hidden]),button,a.wx{box-sizing:border-box;width:100%;padding:12px;margin:8px 0;border-radius:8px;border:1px solid #ccd7e8;display:block;text-align:center;text-decoration:none}button{background:#0860e6;color:white;border:0;cursor:pointer;font-weight:600}a.wx{background:#07c160;color:white;border:0;font-weight:600}small{overflow-wrap:anywhere;color:#52647e}.err{color:#b91c1c;font-size:14px}</style><main><small>CCVV / OPENINFINITE IDENTITY</small><h1>平台统一登录</h1><p>登录后将返回：<code>' +
      safe(safeTarget) +
      '</code></p>' +
      (message ? '<p class="err">' + safe(message) + '</p>' : '') +
      wxBtn +
      '<form method="post"><input type="hidden" name="returnTo" value="' +
      safe(safeTarget) +
      '"><label>平台账号<input name="name" autocomplete="username" required maxlength="60"></label><label>密码<input type="password" name="password" autocomplete="current-password" required maxlength="128"></label><button>账号密码登录</button></form><small><a href="/">返回首页</a></small></main></html>',
    {
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
        'Referrer-Policy': 'no-referrer',
        'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
        'X-Frame-Options': 'DENY',
        'X-Content-Type-Options': 'nosniff',
      },
    }
  );
}

function view(s, env) {
  const d = s.identity ?? { clients: [], grants: [] };
  let orig = '';
  try {
    orig = origin(env);
  } catch {}
  return {
    clients: d.clients.map(({ secretHash, ...c }) => c),
    grants: d.grants,
    apps: s.apps
      .filter((a) => !a.archived)
      .map((a) => ({
        id: a.id,
        name: a.name,
        basePath: a.managed?.basePath ?? a.route?.basePath ?? null,
        accessMode: VALID_ACCESS_MODES.has(a.accessMode) ? a.accessMode : 'public',
        auth: a.installer?.auth === true,
        kind: a.installer?.kind || 'external',
        status: a.managed?.status || 'RUNNING',
        visible: Boolean(a.visible),
      })),
    users: [{ id: 'root', name: '环境管理员' }, ...s.users.map(({ id, name }) => ({ id, name }))],
    wechat: wechatPublicView(s, orig, env),
  };
}
function authInput(input){if(!uuid.test(input.clientId)||!opaque.test(input.state)||!opaque.test(input.challenge)||typeof input.redirectUri!=='string'||input.redirectUri.length>512)fail('IDENTITY_AUTH_REQUEST');return {clientId:input.clientId,state:input.state,challenge:input.challenge,redirectUri:input.redirectUri}}
function authorizeClient(s,d,p,env){const c=active(s,d,p.clientId,env);if(c.callback!==p.redirectUri)fail('IDENTITY_REDIRECT_MISMATCH');return c}
function page(p,c,u,message='',wechatChannel=null){
 const hidden=Object.entries(p).map(([k,v])=>'<input type="hidden" name="'+safe(k)+'" value="'+safe(v)+'">').join('');
 const wxHref=wechatChannel?'/api/identity/wechat/start?'+new URLSearchParams({channel:wechatChannel,returnTo:location(p)}).toString():'';
 const wxBtn=wxHref&&!u?'<a class="wx" href="'+safe(wxHref)+'">'+(wechatChannel==='mp'?'微信一键登录':'微信扫码登录')+'</a>':'';
 return new Response('<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>OpenInfinite 应用登录</title><style>body{font:16px system-ui;background:#f4f7fb;color:#15243a;margin:0;display:grid;min-height:100vh;place-items:center}main{background:white;padding:32px;border:1px solid #dee7f2;border-radius:20px;width:min(400px,80vw)}input:not([type=hidden]),button,a.wx{box-sizing:border-box;width:100%;padding:12px;margin:8px 0;border-radius:8px;border:1px solid #ccd7e8;display:block;text-align:center;text-decoration:none}button{background:#2563eb;color:white;border:0;cursor:pointer}a.wx{background:#07c160;color:white;border:0;font-weight:600}small{overflow-wrap:anywhere;color:#52647e}</style><main><small>CCVV / OPENINFINITE IDENTITY</small><h1>应用统一登录</h1><p>应用：'+safe(c.appId)+'</p><small>返回地址：'+safe(c.callback)+'</small><p>'+safe(message)+'</p>'+(u?'<form method="post">'+hidden+'<input type="hidden" name="action" value="approve"><button>使用'+safe(u.name)+'账号继续</button></form>':wxBtn+'<form method="post">'+hidden+'<input type="hidden" name="action" value="login"><label>平台账号<input name="name" autocomplete="username" required maxlength="60"></label><label>密码<input type="password" name="password" autocomplete="current-password" required maxlength="128"></label><button>账号密码登录</button></form>')+'<small>应用只获取已授权的身份与应用角色，不获取平台密码。</small></main></html>',{headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','Referrer-Policy':'no-referrer','Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; form-action 'self' "+new URL(c.callback).origin+"; frame-ancestors 'none'; base-uri 'none'",'X-Frame-Options':'DENY','X-Content-Type-Options':'nosniff'}});
}
function location(p){return '/api/identity/authorize?'+new URLSearchParams(p)}
function authenticate(s,d,p,env){if(!uuid.test(p.clientId)||!opaque.test(p.clientSecret))fail('IDENTITY_CLIENT_AUTH',401);const c=active(s,d,p.clientId,env);if(!equal(hash(p.clientSecret),c.secretHash))fail('IDENTITY_CLIENT_AUTH',401);return c}
export async function identityHandler(req,store,op,env=process.env){
 try{
  origin(env);if(!env.NP_SESSION_SECRET||env.NP_SESSION_SECRET.length<32||!env.NP_ADMIN_PASSWORD_HASH)fail('AUTH_NOT_CONFIGURED',503);
  if(op==='admin'){
   if(req.method==='GET'){const s=await store.read();admin(s,req,env);return json(view(s,env))}
   if(req.method!=='POST')fail('METHOD',405);checkOrigin(req,env);const p=await body(req);
   return json(await store.transact(s=>{const u=admin(s,req,env),d=db(s);prune(d);let value={ok:true},target;
    if(p.action==='wechat-save'){saveWechatConfig(s,p,env);value={ok:true,wechat:wechatPublicView(s,origin(env),env)};target='wechat-auth'}
    else if(p.action==='set-access-mode'){
      if(!VALID_ACCESS_MODES.has(p.accessMode))fail('IDENTITY_ACCESS_MODE_INVALID');
      const a=s.apps.find(x=>x.id===p.appId&&!x.archived);
      if(!a)fail('APP_NOT_FOUND',404);
      a.accessMode=p.accessMode;
      if(p.syncVisibility===true){
        a.visibility=p.accessMode==='public'?'public':p.accessMode==='admin'?'managers':'authenticated';
      }
      const needsRouteSync=Boolean(a.installer&&a.managed?.status==='RUNNING');
      if(needsRouteSync){
        s.installerRouteSyncRequest={id:randomUUID(),appId:a.id,requestedAt:new Date().toISOString()};
      }
      value={ok:true,appId:a.id,accessMode:a.accessMode,routeSyncQueued:needsRouteSync};
      target=a.id;
    }
    else if(p.action==='create'){const stale=new Set(d.clients.filter(c=>!s.apps.some(a=>a.id===c.appId&&a.createdAt===c.appCreatedAt)).map(c=>c.id));for(const x of stale)invalidate(d,x);d.clients=d.clients.filter(c=>!stale.has(c.id));d.grants=d.grants.filter(g=>!stale.has(g.clientId));if(d.clients.length>=30||d.clients.some(c=>c.appId===p.appId))fail('IDENTITY_CLIENT_LIMIT_OR_EXISTS');const secret=random(),id=randomUUID();const a=app(s,p.appId);if(typeof a.createdAt!=='string')fail('IDENTITY_APP_GENERATION_REQUIRED');const c={id,appId:a.id,appCreatedAt:a.createdAt,callback:callback(s,p.appId,env,p.trustedPath),trustedPath:p.trustedPath===true,secretHash:hash(secret)};d.clients.push(c);value={clientId:id,clientSecret:secret,redirectUri:c.callback};target=id}
    else {const c=d.clients.find(x=>x.id===p.clientId);if(!c)fail('IDENTITY_CLIENT_NOT_FOUND',404);target=c.id;
     if(p.action==='rotate'){const secret=random();c.secretHash=hash(secret);invalidate(d,c.id);value={clientId:c.id,clientSecret:secret,redirectUri:c.callback}}
     else if(p.action==='remove'){d.clients=d.clients.filter(x=>x.id!==c.id);d.grants=d.grants.filter(x=>x.clientId!==c.id);invalidate(d,c.id)}
     else if(p.action==='grant'){active(s,d,c.id,env);if(!userRecord(s,p.userId,env)||!['member','manager'].includes(p.role)||d.grants.length>=300&&!d.grants.some(x=>x.clientId===c.id&&x.userId===p.userId))fail('IDENTITY_GRANT_INVALID');d.grants=d.grants.filter(x=>x.clientId!==c.id||x.userId!==p.userId);d.grants.push({clientId:c.id,userId:p.userId,role:p.role});invalidate(d,c.id,p.userId)}
     else if(p.action==='revoke'){d.grants=d.grants.filter(x=>x.clientId!==c.id||x.userId!==p.userId);invalidate(d,c.id,p.userId)}
     else fail('IDENTITY_ACTION_INVALID');
    }limit(s);return {value,audit:audit(u,'identity-'+p.action,target)};
   }));
  }
  if(op==='forward-auth'){
   if(req.method!=='GET'&&req.method!=='HEAD')fail('METHOD',405);
   const s=await store.read();
   const rawUri=req.headers.get('x-forwarded-uri')||new URL(req.url).searchParams.get('uri')||'/';
   let pathname='/';
   try{pathname=new URL(rawUri,'http://localhost').pathname;}catch{pathname='/';}
   const targetApp=s.apps.find(a=>{
    const bp=a.managed?.basePath??a.route?.basePath;
    return !a.archived&&bp&&(pathname===bp||pathname.startsWith(bp+'/'));
   });
   const bp=targetApp?.managed?.basePath??targetApp?.route?.basePath??'';
   if(bp&&isProbeExempt(bp,pathname)){
    return new Response(null,{status:200,headers:{'Cache-Control':'no-store','X-AILAB-Access-Mode':'probe-exempt'}});
   }
   const mode=targetApp&&VALID_ACCESS_MODES.has(targetApp.accessMode)?targetApp.accessMode:'public';
   if(mode==='public'){
    return new Response(null,{status:200,headers:{'Cache-Control':'no-store','X-AILAB-Access-Mode':'public'}});
   }
   const u=actor(s,session(req),env);
   if(!u){
    if(wantsJsonResponse(req,pathname)){
     return json({error:'AUTH_REQUIRED',accessMode:mode},401);
    }
    const loginUrl='/api/identity/login?'+new URLSearchParams({returnTo:safeAppReturnTo(rawUri)}).toString();
    return new Response(null,{status:302,headers:{Location:loginUrl,'Cache-Control':'no-store','Referrer-Policy':'no-referrer'}});
   }
   if(mode==='admin'&&u.role!=='admin'){
    if(wantsJsonResponse(req,pathname))return json({error:'FORBIDDEN',accessMode:mode},403);
    return new Response('<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>无访问权限</title><body style="font:16px system-ui;display:grid;min-height:100vh;place-items:center;background:#f4f7fb;color:#15243a;margin:0"><main style="background:#fff;padding:28px;border:1px solid #dee7f2;border-radius:14px;max-width:420px"><h2>仅管理员可访问</h2><p>该应用已设置为仅平台管理员访问。</p><p><a href="/">返回首页</a></p></main></body></html>',{status:403,headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'}});
   }
   if(mode==='granted'&&u.role!=='admin'){
    const d=s.identity??{clients:[],grants:[]};
    const client=d.clients.find(c=>c.appId===targetApp.id);
    const hasGrant=Boolean(client&&d.grants.some(g=>g.clientId===client.id&&g.userId===u.id))||Boolean(s.wechatAuth?.autoGrantApps?.includes(targetApp.id));
    if(!hasGrant){
     if(wantsJsonResponse(req,pathname))return json({error:'IDENTITY_GRANT_REQUIRED',accessMode:mode},403);
     return new Response('<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>需要应用授权</title><body style="font:16px system-ui;display:grid;min-height:100vh;place-items:center;background:#f4f7fb;color:#15243a;margin:0"><main style="background:#fff;padding:28px;border:1px solid #dee7f2;border-radius:14px;max-width:420px"><h2>暂未获得该应用访问权限</h2><p>请联系管理员在「统一身份认证」中为当前账号授予「'+safe(targetApp.name)+'」访问权限。</p><p><a href="/">返回首页</a></p></main></body></html>',{status:403,headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'}});
    }
   }
   return new Response(null,{status:200,headers:{
    'Cache-Control':'no-store',
    'X-AILAB-User-Id':String(u.id),
    'X-AILAB-User-Name':encodeURIComponent(String(u.name||'')),
    'X-AILAB-User-Role':String(u.role||'viewer'),
    'X-AILAB-Access-Mode':mode,
   }});
  }
  if(op==='login'){
   if(req.method==='GET'){
    const q=new URL(req.url).searchParams;
    const returnTo=safeAppReturnTo(q.get('returnTo')||'/');
    const s=await store.read();
    const u=actor(s,session(req),env);
    if(u)return new Response(null,{status:303,headers:{Location:returnTo,'Cache-Control':'no-store'}});
    return loginPage(returnTo,'',resolveWechatChannel(s,req));
   }
   if(req.method!=='POST')fail('METHOD',405);
   checkOrigin(req,env);
   const raw=await body(req,true);
   const returnTo=safeAppReturnTo(raw.returnTo||'/');
   const u=await store.transact(s=>({value:login(s,raw,env)}));
   if(!u){
    const s=await store.read();
    return new Response(await loginPage(returnTo,'账号或密码错误，或登录尝试过于频繁。',resolveWechatChannel(s,req)).text(),{status:401,headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','Referrer-Policy':'no-referrer','X-Frame-Options':'DENY','X-Content-Type-Options':'nosniff'}});
   }
   return new Response(null,{status:303,headers:{Location:returnTo,'Cache-Control':'no-store','Referrer-Policy':'no-referrer','Set-Cookie':'np_session='+signSession(u,env.NP_SESSION_SECRET)+'; Path=/; HttpOnly; SameSite=Lax; Max-Age=28800'+(env.NODE_ENV==='production'?'; Secure':'')}});
  }
  if(op==='authorize'){
   if(req.method==='GET'){const q=new URL(req.url).searchParams;if(new Set(q.keys()).size!==[...q.keys()].length)fail('IDENTITY_DUPLICATE_FIELD');const p=authInput(Object.fromEntries(q)),s=await store.read(),c=authorizeClient(s,s.identity??{clients:[]},p,env);return page(p,c,actor(s,session(req),env),'',resolveWechatChannel(s,req))}
   if(req.method!=='POST')fail('METHOD',405);checkOrigin(req,env);const raw=await body(req,true),p=authInput(raw);
   if(raw.action==='login'){const u=await store.transact(s=>{authorizeClient(s,s.identity??{clients:[]},p,env);return {value:login(s,raw,env)}});if(!u)fail('LOGIN_FAILED_OR_RATE_LIMITED',401);return new Response(null,{status:303,headers:{Location:location(p),'Cache-Control':'no-store','Referrer-Policy':'no-referrer','Set-Cookie':'np_session='+signSession(u,env.NP_SESSION_SECRET)+'; Path=/; HttpOnly; SameSite=Lax; Max-Age=28800'+(env.NODE_ENV==='production'?'; Secure':'')}})}
   if(raw.action!=='approve')fail('IDENTITY_ACTION_INVALID');
   const result=await store.transact(s=>{const d=db(s),c=authorizeClient(s,d,p,env),u=actor(s,session(req),env);if(!u)return {value:{loginRequired:true,client:c,wxChannel:resolveWechatChannel(s,req)}};
    const rec=userRecord(s,u.id,env),sessionExp=parseSession(session(req),env.NP_SESSION_SECRET).exp;
    const targetApp=s.apps.find(x=>x.id===c.appId);
    const allowAutoGrant=targetApp?.accessMode==='authenticated'||Boolean(s.wechatAuth?.autoGrantApps?.includes(c.appId));
    if(!d.grants.some(x=>x.clientId===c.id&&x.userId===u.id)&&allowAutoGrant&&d.grants.length<1000){d.grants.push({clientId:c.id,userId:u.id,role:'member'});}
    permission(s,d,c,u.id,rec.rev,env);prune(d);if(d.codes.length>=100)fail('IDENTITY_CODE_LIMIT',429);const code=random();d.codes.push({hash:hash(code),clientId:c.id,userId:u.id,rev:rec.rev,session:hash(session(req)),challenge:p.challenge,sessionExp,exp:Math.min(sessionExp,now()+60000)});limit(s);const url=new URL(c.callback);url.searchParams.set('code',code);url.searchParams.set('state',p.state);return {value:{url:url.href},audit:audit(u,'identity-authorize',c.appId)}});
   if(result.loginRequired)return page(p,result.client,null,'请先登录平台。',result.wxChannel);return new Response(null,{status:303,headers:{Location:result.url,'Cache-Control':'no-store','Referrer-Policy':'no-referrer'}});
  }
  if(!['token','profile','revoke'].includes(op)||req.method!=='POST')fail('METHOD',405);
  // No browser CORS or cookie auth. Confidential application backend only.
  if(req.headers.has('origin')||req.headers.has('cookie'))fail('IDENTITY_SERVER_ONLY',403);
  const p=await body(req);
  const result=await store.transact(s=>{const d=db(s),c=authenticate(s,d,p,env);prune(d);
   if(op==='token'){if(!opaque.test(p.code)||!opaque.test(p.verifier)||p.redirectUri!==c.callback)fail('IDENTITY_CODE_INVALID',400);const i=d.codes.findIndex(x=>x.hash===hash(p.code)&&x.clientId===c.id);if(i<0)fail('IDENTITY_CODE_INVALID',400);const x=d.codes[i];if(!equal(x.challenge,createHash('sha256').update(p.verifier).digest('base64url')))fail('IDENTITY_PKCE_INVALID',400);
    const profile=permission(s,d,c,x.userId,x.rev,env);if(d.tokens.length>=200)fail('IDENTITY_TOKEN_LIMIT',429);d.codes.splice(i,1);const token=random();d.tokens.push({hash:hash(token),clientId:c.id,userId:x.userId,rev:x.rev,session:x.session,exp:Math.min(x.sessionExp,now()+300000)});limit(s);return {value:{accessToken:token,expiresIn:Math.max(0,Math.floor((Math.min(x.sessionExp,now()+300000)-now())/1000)),profile}};
   }
   if(!opaque.test(p.accessToken))fail('IDENTITY_TOKEN_INVALID',401);const i=d.tokens.findIndex(x=>x.hash===hash(p.accessToken)&&x.clientId===c.id);if(i<0)fail('IDENTITY_TOKEN_INVALID',401);const x=d.tokens[i];if(op==='revoke'){d.tokens.splice(i,1);return {value:{ok:true}}}return {value:{profile:permission(s,d,c,x.userId,x.rev,env),expiresIn:Math.max(0,Math.floor((x.exp-now())/1000))}};
  });return json(result);
 }catch(e){return json({error:e.status?e.message:'IDENTITY_REQUEST_FAILED'},e.status||503)}
}
