import {test} from 'node:test';import assert from 'node:assert/strict';import {mkdtemp,rm,readFile} from 'node:fs/promises';import {tmpdir} from 'node:os';import {join} from 'node:path';import {bootstrap,signSession,initial,mutate} from '../../apps/platform-web/lib/catalog.mjs';import {installerHandler} from '../../apps/platform-web/lib/installer.mjs';
async function context(t){const root=await mkdtemp(join(tmpdir(),'ailab-upload-'));t.after(()=>rm(root,{recursive:true,force:true}));const env={NP_INSTALLER_INCOMING:root,NP_INSTALLER_ENABLED:'true',NP_MANAGED_ENABLED:'false',NP_STORAGE:'postgres',NP_SESSION_SECRET:'x'.repeat(48),NP_ADMIN_PASSWORD_HASH:'placeholder',NP_PUBLIC_ORIGIN:'https://example.com'};let state=initial();const store={read:async()=>structuredClone(state),transact:async fn=>{const copy=structuredClone(state);const r=await fn(copy);state=copy;return r.value;}};const cookie='np_session='+signSession(bootstrap(env),env.NP_SESSION_SECRET);async function call(action,input={},extras={}){const headers={'x-installer-action':action,origin:env.NP_PUBLIC_ORIGIN,cookie,...extras};return installerHandler(new Request('https://example.com/api/installer',{method:'POST',headers,body:action==='chunk'?input:JSON.stringify(input)}),store,env)}return {root,env,store,call};}
test('authenticated bounded upload, offset check, resume and submit',async t=>{const c=await context(t);let r=await c.call('begin',{size:32});assert.equal(r.status,200);let j=await r.json();const h={'x-upload-id':j.id,'x-offset':'0'};assert.equal((await c.call('chunk',Buffer.alloc(16,1),h)).status,200);assert.equal((await c.call('chunk',Buffer.alloc(16,2),h)).status,409);assert.equal((await c.call('submit',{id:j.id,trusted:true})).status,400);assert.equal((await c.call('chunk',Buffer.alloc(16,2),{...h,'x-offset':'16'})).status,200);assert.deepEqual(await readFile(join(c.root,j.id+'.npkg')),Buffer.concat([Buffer.alloc(16,1),Buffer.alloc(16,2)]));r=await c.call('submit',{id:j.id,trusted:true});assert.equal((await r.json()).status,'QUEUED');assert.equal((await c.call('begin',{size:32})).status,409);});
test('auth, origin and disabled legacy conflict',async t=>{const c=await context(t);assert.equal((await c.call('begin',{size:32},{cookie:''})).status,403);assert.equal((await c.call('begin',{size:32},{origin:'https://evil.test'})).status,403);c.env.NP_MANAGED_ENABLED='true';assert.equal((await c.call('begin',{size:32})).status,503);});
test('cancel frees the slot and deletes partial file',async t=>{const c=await context(t);const j=await (await c.call('begin',{size:32})).json();assert.equal((await c.call('cancel',{id:j.id})).status,200);await assert.rejects(readFile(join(c.root,j.id+'.npkg')),/ENOENT/);assert.equal((await c.call('begin',{size:32})).status,200);});
test('legacy catalog operations cannot mutate installed runtime',()=>{const s=initial();s.apps.push({id:'com.test.sample',installer:{kind:'static'}});assert.throws(()=>mutate(s,'archive',{id:'com.test.sample'},{role:'admin',name:'admin'}),/INSTALLER_OPERATION_REQUIRED/);});

test('configuration rotation is a single expiring authorized job, no envelope in API response',async t=>{
 const c=await context(t),digest='a'.repeat(64),keyId='b'.repeat(64);
 await c.store.transact(s=>{s.apps.push({id:'com.test.sample',releaseArchive:'fixture',installer:{configuration:[{name:'APP_MODE',required:true,secret:false}],manifestDigest:digest},managed:{status:'RUNNING'}});s.installerConfigKey={id:keyId,spki:'fixture'};return {value:true};});
 const begin=await c.call('rotate-begin',{appId:'com.test.sample'});assert.equal(begin.status,200);const j=await begin.json();assert.equal(j.status,'AWAITING_CONFIG');
 assert.equal((await c.call('begin',{size:32})).status,409);
 const envelope={digest,keyId,iv:'A'.repeat(16),wrappedKey:'A'.repeat(512),ciphertext:'A'.repeat(24)};
 const submit=await c.call('rotate-submit',{id:j.id,configEnvelope:envelope});assert.equal(submit.status,200);assert.equal((await submit.json()).configEnvelope,undefined);
 assert.equal((await c.call('rotate-submit',{id:j.id,configEnvelope:envelope})).status,409);
});

test('all data-destructive restore operations require explicit server-side confirmation',async t=>{
 const c=await context(t);
 await c.store.transact(s=>{s.apps.push({id:'com.test.sample',installer:{storage:{quotaMiB:128}},storageSnapshot:{id:'fixture'},managed:{status:'STOPPED'}});return {value:true};});
 for(const operation of ['restore-data','restore-db','restore-state','rollback-data']){
  const r=await c.call('lifecycle',{id:'com.test.sample',operation});assert.equal(r.status,409);assert.equal((await r.json()).error,'DATA_RESTORE_CONFIRMATION_REQUIRED');
 }
 const r=await c.call('lifecycle',{id:'com.test.sample',operation:'restore-data',confirmDataRestore:true});assert.equal(r.status,200);assert.equal((await r.json()).status,'QUEUED');
});

test('remote pending task blocks local installer begin before any upload',async t=>{
 const c=await context(t);
 await c.store.transact(s=>{s.dispatch={jobs:[{status:'UNCERTAIN',appId:'com.test.remote'}],assignments:[]};return {value:true}});
 const denied=await c.call('begin',{size:32});assert.equal(denied.status,409);assert.equal((await denied.json()).error,'FLEET_INSTALLER_CONFLICT');
 await c.store.transact(s=>{s.dispatch.jobs[0].status='SUCCEEDED';s.dispatch.jobs[0].releasedAt=1;s.dispatch.assignments=[{appId:'com.test.remote'}];return {value:true}});
 assert.equal((await c.call('begin',{size:32})).status,200);
});
