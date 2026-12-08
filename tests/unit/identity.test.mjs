import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomBytes,createHash} from 'node:crypto';
import {initial,passwordHash,signSession,bootstrap} from '../../apps/platform-web/lib/catalog.mjs';
import {localStore} from '../../apps/platform-web/lib/store.mjs';
import {identityHandler} from '../../apps/platform-web/lib/identity.mjs';
import {handler} from '../../apps/platform-web/lib/http.mjs';
import {identityClient,identitySession} from '../../sdk/native/identity.mjs';
const origin='https://ailab.fixture.invalid',env={NP_STORAGE:'local',NODE_ENV:'production',NP_PUBLIC_ORIGIN:origin,NP_ADMIN_PASSWORD_HASH:passwordHash('fixture password 123'),NP_SESSION_SECRET:'fixture-session-secret-'.repeat(4)};
const opaque=()=>randomBytes(32).toString('base64url');
const reader={id:'fixture-reader',name:'reader',role:'viewer',password:passwordHash('reader password 123'),rev:'r1'};
const cookie=u=>'np_session='+signSession(u,env.NP_SESSION_SECRET);
const admin=cookie(bootstrap(env)),viewer=cookie(reader);
const appId='com.test.identity';
async function fixture(t){
 let currentViewer=viewer;
 const dir=await mkdtemp(join(tmpdir(),'ailab-identity-'));t.after(()=>rm(dir,{recursive:true,force:true}));const store=localStore(join(dir,'catalog.json'));
 await store.transact(s=>{s.apps.push({id:appId,name:'Fixture',createdAt:'2026-01-01T00:00:00.000Z',url:'https://app.fixture.invalid/',visible:true,archived:false,version:'1.0.0',releases:[]},{id:'com.test.path',name:'Path',createdAt:'2026-01-01T00:00:01.000Z',url:origin+'/apps/path',visible:true,managed:{status:'RUNNING',basePath:'/apps/path'}});s.users.push(reader);return {value:true}});
 async function call(op,data,c='',from,method='POST',form=false){
  const headers={};if(c)headers.Cookie=c;if(from)headers.Origin=from;if(data!==undefined)headers['Content-Type']=form?'application/x-www-form-urlencoded':'application/json';
  const url=origin+'/api/identity/'+op+(method==='GET'&&data?'?'+new URLSearchParams(data):'');
  return identityHandler(new Request(url,{method,headers,...(method==='POST'?{body:form?new URLSearchParams(data):JSON.stringify(data)}:{})}),store,op,env)
 }
 const manage=(p,c=admin,from=origin)=>call('admin',p,c,from);
 const create=async(id=appId,trustedPath=false)=>{const r=await manage({action:'create',appId:id,trustedPath});assert.equal(r.status,200,await r.clone().text());return r.json()};
 const grant=async(c,u=reader.id,role='member')=>assert.equal((await manage({action:'grant',clientId:c.clientId,userId:u,role})).status,200);
 const begin=c=>{const verifier=opaque(),state=opaque();return {verifier,p:{clientId:c.clientId,redirectUri:c.redirectUri,state,challenge:createHash('sha256').update(verifier).digest('base64url')}}};
 async function approve(p,c=currentViewer){return call('authorize',{...p,action:'approve'},c,origin,'POST',true)}
 const credentials=c=>({clientId:c.clientId,clientSecret:c.clientSecret});
 const exchange=(c,code,verifier)=>call('token',{...credentials(c),code,verifier,redirectUri:c.redirectUri});
 const token=async(c)=>{const {p,verifier}=begin(c);const r=await approve(p);assert.equal(r.status,303,await r.clone().text());const u=new URL(r.headers.get('location'));assert.equal(u.searchParams.get('state'),p.state);const response=await exchange(c,u.searchParams.get('code'),verifier);assert.equal(response.status,200,await response.clone().text());return response.json()};
 return {store,call,manage,create,grant,begin,approve,credentials,exchange,token,renew:()=>{currentViewer=cookie(reader);return currentViewer}}
}
test('identity admin and exact registered redirect, explicit same-origin trust, secrets not listed',async t=>{
 const f=await fixture(t);
 assert.equal((await f.manage({action:'create',appId},viewer)).status,403);
 assert.equal((await f.manage({action:'create',appId},admin,'https://evil.invalid')).status,403);
 assert.equal((await f.manage({action:'create',appId:'com.test.path'})).status,400);
 const path=await f.create('com.test.path',true);assert.equal(path.redirectUri,origin+'/apps/path/api/ailab/callback');
 const c=await f.create();assert.equal(c.redirectUri,'https://app.fixture.invalid/api/ailab/callback');
 const r=await f.call('admin',undefined,admin,undefined,'GET');assert.equal(r.status,200);const v=await r.text();assert.ok(!v.includes(c.clientSecret)&&!v.includes('secretHash'));
 const {p}=f.begin(c);assert.equal((await f.call('authorize',{...p,redirectUri:'https://evil.invalid/'},viewer,undefined,'GET')).status,400);
 const page=await f.call('authorize',p,'',undefined,'GET');assert.equal(page.status,200);assert.match(await page.text(),/应用统一登录/);
 assert.equal((await f.approve(p)).status,403);
});
test('one-time code, PKCE, app audience, role isolation, logout and revocation',async t=>{
 const f=await fixture(t),c=await f.create(),other=await f.create('com.test.path',true);await f.grant(c);await f.grant(other);
 const {p,verifier}=f.begin(c);
 assert.equal((await f.call('authorize',{...p,action:'approve'},viewer,'https://evil.invalid','POST',true)).status,403);
 const approved=await f.approve(p);assert.equal(approved.status,303);const code=new URL(approved.headers.get('location')).searchParams.get('code');
 assert.equal((await f.exchange(c,code,opaque())).status,400);assert.equal((await f.exchange(other,code,verifier)).status,400);
 const results=await Promise.all([f.exchange(c,code,verifier),f.exchange(c,code,verifier)]);assert.deepEqual(results.map(r=>r.status).sort(),[200,400]);
 const result=await results.find(r=>r.status===200).json();assert.deepEqual(result.profile,{sub:reader.id,name:reader.name,appId,role:'member'});assert.ok(result.expiresIn<=300);
 const params={...f.credentials(c),accessToken:result.accessToken};
 assert.equal((await f.call('profile',params,viewer)).status,403);assert.equal((await f.call('profile',{...f.credentials(other),accessToken:result.accessToken})).status,401);
 assert.equal((await f.call('profile',params)).status,200);
 const logout=await handler(new Request(origin+'/api/platform',{method:'POST',headers:{origin,cookie:viewer,'Content-Type':'application/json'},body:JSON.stringify({action:'logout'})}),f.store,env);assert.equal(logout.status,200);
 assert.equal((await f.call('profile',params)).status,401);
 const oldSession=await f.approve(f.begin(c).p,viewer);assert.equal(oldSession.status,200);assert.match(await oldSession.text(),/请先登录平台/);f.renew();
 const second=await f.token(c);await f.manage({action:'revoke',clientId:c.clientId,userId:reader.id});assert.equal((await f.call('profile',{...params,accessToken:second.accessToken})).status,401);
 await f.grant(c,reader.id,'manager');const third=await f.token(c);assert.equal(third.profile.role,'manager');
 await f.store.transact(s=>{s.users=[];return {value:true}});assert.equal((await f.call('profile',{...params,accessToken:third.accessToken})).status,403);
});
test('rotation, app hiding, expiry and malformed requests fail closed',async t=>{
 const f=await fixture(t),c=await f.create();await f.grant(c);const a=await f.token(c);
 await f.store.transact(s=>{s.identity.tokens[0].exp=Date.now()-1;return {value:true}});
 assert.equal((await f.call('profile',{...f.credentials(c),accessToken:a.accessToken})).status,401);
 const b=await f.token(c);const r=await f.manage({action:'rotate',clientId:c.clientId});assert.equal(r.status,200);const rotated=await r.json();
 assert.equal((await f.call('profile',{...f.credentials(c),accessToken:b.accessToken})).status,401);
 assert.equal((await f.call('profile',{...f.credentials(rotated),accessToken:b.accessToken})).status,401);
 const next=await f.token(rotated);
 await f.store.transact(s=>{s.apps[0].visible=false;return {value:true}});assert.equal((await f.call('profile',{...f.credentials(rotated),accessToken:next.accessToken})).status,403);
 assert.equal((await f.call('token',{clientId:[],clientSecret:{}})).status,401);
});
test('SDK creates random PKCE and validates callback state before network',async()=>{
 const sdk=identityClient({origin,clientId:'c72790fb-5893-4c5d-8fd2-a7d82cd67365',clientSecret:opaque(),redirectUri:'https://app.fixture.invalid/api/ailab/callback'});
 const p=sdk.begin(),q=sdk.begin(),u=new URL(p.url);assert.notEqual(p.state,q.state);assert.notEqual(p.verifier,q.verifier);assert.equal(u.searchParams.get('challenge'),createHash('sha256').update(p.verifier).digest('base64url'));assert.ok(!p.url.includes(p.verifier));
 await assert.rejects(sdk.exchange({code:opaque(),state:q.state,pending:p}),/AILAB_IDENTITY_STATE/);
 console.log('PASS: scoped identity client, exact callback, PKCE, atomic code exchange, grant and token revocation tests.');
});

test('application session adapter binds pending cookie, consumes callback, protects logout and hides tokens',async()=>{
 const origin='https://app.fixture.invalid',base='/apps/fixture',secret=opaque(),access=opaque();
 let p,revoked=false;
 const client={begin(){p={state:opaque(),verifier:opaque(),expiresAt:Date.now()+300000,url:'https://ailab.fixture.invalid/api/identity/authorize'};return p},async exchange({state,pending}){assert.equal(state,p.state);assert.equal(pending.verifier,p.verifier);return {accessToken:access,expiresIn:300,profile:{sub:'reader'}}},async profile(t){assert.equal(t,access);if(revoked)throw Error('revoked');return {profile:{sub:'reader',role:'member'},expiresIn:299}},async revoke(t){assert.equal(t,access);revoked=true}};
 const s=identitySession({client,appOrigin:origin,basePath:base});
 const req=(action,method='GET',cookie='',from=origin,query='')=>new Request(origin+base+'/api/ailab/'+action+query,{method,headers:{...(cookie?{cookie}:{}),...(method==='POST'?{origin:from}:{})}});
 assert.equal((await s.handle(req('login','POST','','https://evil.invalid'),'login')).status,403);
 const start=await s.handle(req('login','POST'),'login');assert.equal(start.status,303);const pc=start.headers.get('set-cookie').split(';')[0];assert.ok(!pc.includes(p.verifier));
 const query='?code='+opaque()+'&state='+p.state;
 assert.equal((await s.handle(req('callback','GET','','',query),'callback')).status,400);
 const done=await s.handle(req('callback','GET',pc,'',query),'callback');assert.equal(done.status,303);assert.equal(done.headers.get('location'),base+'/');const sc=done.headers.getSetCookie().find(c=>c.includes('-session=')).split(';')[0];assert.ok(!sc.includes(access)&&!sc.includes(secret));
 assert.equal((await s.handle(req('callback','GET',pc,'',query),'callback')).status,400);
 const profile=await s.handle(req('profile','GET',sc),'profile');assert.deepEqual(await profile.json(),{profile:{sub:'reader',role:'member'}});
 assert.equal((await s.handle(req('logout','POST',sc,'https://evil.invalid'),'logout')).status,403);
 assert.equal((await s.handle(req('logout','POST',sc),'logout')).status,200);assert.ok(revoked);
 assert.equal((await s.handle(req('profile','GET',sc),'profile')).status,401);
});
