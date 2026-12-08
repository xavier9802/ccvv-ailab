import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomBytes,createHash,generateKeyPairSync} from 'node:crypto';
import {initial,passwordHash,signSession,bootstrap} from '../../apps/platform-web/lib/catalog.mjs';
import {localStore} from '../../apps/platform-web/lib/store.mjs';
import {factoryGateway} from '../../apps/platform-web/lib/app-factory-gateway.mjs';
const origin='https://ailab.fixture.invalid',appId='com.test.gateway',controlRepo='fixture/control',controlCommit='a'.repeat(40);
const opaque=()=>randomBytes(32).toString('base64url'),sha=v=>createHash('sha256').update(v).digest('base64url');
async function fixture(t){
 const dir=await mkdtemp(join(tmpdir(),'factory-gateway-'));t.after(()=>rm(dir,{recursive:true,force:true}));
 const env={NP_FACTORY_ENABLED:'true',NP_FACTORY_PROFILE_FILE:join(dir,'profile.json'),NP_FACTORY_GITHUB_TOKEN_FILE:join(dir,'token'),NP_PUBLIC_ORIGIN:origin,NP_SESSION_SECRET:'fixture-secret-'.repeat(4),NP_ADMIN_PASSWORD_HASH:passwordHash('test password 123'),NODE_ENV:'production'};
 const app={appId,slug:'gateway',keyId:'fixture',repository:'fixture/source',repositoryId:23};
 const pair=generateKeyPairSync('ed25519');
 await writeFile(env.NP_FACTORY_PROFILE_FILE,JSON.stringify({format:1,controlRepo,controlRepoId:22,controlCommit,apps:[app],trust:{keys:[{id:'fixture',publicKey:pair.publicKey.export({type:'spki',format:'pem'}),appIds:[appId]}],runtimes:{'ailab-node22-v1':'registry.example/runtime@sha256:'+'a'.repeat(64)}}}));
 await writeFile(env.NP_FACTORY_GITHUB_TOKEN_FILE,'github_pat_fixture_not_real',{mode:0o600});
 const store=localStore(join(dir,'state.json')),reader={id:'reader',name:'reader',role:'viewer',rev:'r1',password:passwordHash('reader password 123')};
 await store.transact(s=>{s.users.push(reader);return {value:true}});
 const admin='np_session='+signSession(bootstrap(env),env.NP_SESSION_SECRET),viewer='np_session='+signSession(reader,env.NP_SESSION_SECRET);
 let requests=0,runId=1234,requestId;
 const fetcher=async(url,opts)=>{
  assert.equal(opts.headers.Authorization,'Bearer github_pat_fixture_not_real');
  const p=new URL(url).pathname;
  if(p==='/repos/'+controlRepo)return Response.json({id:22,full_name:controlRepo,private:true,default_branch:'main'});
  if(p.endsWith('/commits/main'))return Response.json({sha:controlCommit});
  if(p.endsWith('/dispatches')){requests++;requestId=JSON.parse(opts.body).inputs.request_id;return new Response(null,{status:204})}
  if(p.endsWith('/runs')||p.endsWith('/runs/'+runId)){const row={id:runId,display_title:'app-sign '+requestId,head_sha:controlCommit,head_branch:'main',event:'workflow_dispatch',repository:{id:22},status:'completed',conclusion:'success'};return Response.json(p.endsWith('/runs')?{workflow_runs:requestId?[row]:[]}:row)}
  if(p.endsWith('/artifacts'))return Response.json({artifacts:[{id:5678,name:'ailab-signed-app',expired:false,size_in_bytes:123,digest:'sha256:'+'b'.repeat(64)}]});
  if(p.endsWith('/zip'))return new Response(null,{status:302,headers:{Location:'https://fixture.blob.core.windows.net/artifact?sig=fixture'}});
  throw Error('unexpected provider path '+p);
 };
 const call=(op,b={},opts={})=>{const method=opts.method??'POST',form=opts.form??false,headers={...(method==='POST'?{'Content-Type':form?'application/x-www-form-urlencoded':'application/json'}:{}),...(opts.cookie?{Cookie:opts.cookie}:{}),...(opts.origin?{Origin:opts.origin}:{}),...(opts.token?{Authorization:'Bearer '+opts.token}:{})};return factoryGateway(new Request(origin+'/api/app-factory/'+op+(method==='GET'&&opts.query?'?'+new URLSearchParams(opts.query):''),{method,headers,...(method==='POST'?{body:form?new URLSearchParams(b):JSON.stringify(b)}:{})}),store,op,env,fetcher)};
 const manage=(p,cookie=admin)=>call('admin',p,{cookie,origin});
 const device=async()=>{const verifier=opaque(),d=await (await call('device',{challenge:sha(verifier)})).json();return {verifier,...d}};
 const approve=(d,cookie=viewer,code=d.userCode,from=origin)=>call('authorize',{action:'approve',device:d.device,code},{cookie,origin:from,form:true});
 const exchange=d=>call('exchange',{device:d.device,verifier:d.verifier});
 const login=async()=>{const d=await device();assert.equal((await approve(d)).status,200);const r=await exchange(d);assert.equal(r.status,200,await r.clone().text());return (await r.json()).accessToken};
 return {store,env,call,manage,device,approve,exchange,login,viewer,admin,requests:()=>requests};
}
test('pairing requires explicit grant, same origin and one-time proof; revocation and password revision invalidate access',async t=>{
 const f=await fixture(t),d=await f.device();
 assert.equal((await f.approve(d)).status,403);
 assert.equal((await f.manage({action:'grant',userId:'reader',appId},f.viewer)).status,403);
 assert.equal((await f.manage({action:'grant',userId:'reader',appId})).status,200);
 assert.equal((await f.approve(d,f.viewer,d.userCode,'https://evil.invalid')).status,403);
 assert.equal((await f.exchange(d)).status,200);assert.equal((await f.approve(d)).status,200);
 assert.equal((await f.exchange({...d,verifier:opaque()})).status,401);
 const responses=await Promise.all([f.exchange(d),f.exchange(d)]);assert.deepEqual(responses.map(r=>r.status).sort(),[200,401]);
 const token=(await responses.find(r=>r.status===200).json()).accessToken;
 const p=await f.call('profile',{},{token});assert.equal(p.status,200);const text=await p.text();assert.match(text,/com.test.gateway/);assert.ok(!text.includes('github_pat')&&!text.includes('secretHash'));
 assert.equal((await f.call('profile',{},{token,origin})).status,403);
 await f.manage({action:'revoke',userId:'reader',appId});assert.equal((await f.call('profile',{},{token})).status,401);
 await f.manage({action:'grant',userId:'reader',appId});const t2=await f.login();await f.store.transact(s=>{s.users[0].rev='r2';return {value:true}});assert.equal((await f.call('profile',{},{token:t2})).status,401);
});
test('release is app scoped and deduplicated; exact run and private artifact returned without provider credentials',async t=>{
 const f=await fixture(t);await f.manage({action:'grant',userId:'reader',appId});const token=await f.login();
 const r={appId,repository:'fixture/source',commit:'c'.repeat(40),version:'1.0.0',requestId:'00000000-0000-4000-8000-000000000001'};
 assert.equal((await f.call('release',{...r,repository:'fixture/other'},{token})).status,403);
 assert.equal((await f.call('release',r,{token})).status,202);assert.equal((await f.call('release',r,{token})).status,200);assert.equal(f.requests(),1);
 const jobs=await f.call('jobs',{},{token});assert.equal(jobs.status,200);assert.equal((await jobs.json()).jobs[0].requestId,r.requestId);
 assert.equal((await f.call('release',{...r,version:'1.0.1'},{token})).status,409);
 const st=await f.call('status',{requestId:r.requestId},{token});assert.equal(st.status,200,await st.clone().text());assert.equal((await st.json()).conclusion,'success');
 const d=await f.call('download',{requestId:r.requestId},{token});assert.equal(d.status,200,await d.clone().text());const v=await d.json();assert.equal(v.runId,1234);assert.equal(v.artifactSha256,'b'.repeat(64));assert.ok(!JSON.stringify(v).includes('github_pat'));
 await f.manage({action:'revoke',userId:'reader',appId});assert.equal((await f.call('download',{requestId:r.requestId},{token})).status,401);
});
