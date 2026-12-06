import {test} from 'node:test';import assert from 'node:assert/strict';
import {bootstrap,signSession,initial} from '../../apps/platform-web/lib/catalog.mjs';
import {updateHandler} from '../../apps/platform-web/lib/updates.mjs';
const env={NP_UPDATE_ENABLED:'true',NP_SESSION_SECRET:'a'.repeat(48),NP_ADMIN_PASSWORD_HASH:'placeholder',NP_PUBLIC_ORIGIN:'https://example.com'};
const cookie='np_session='+signSession(bootstrap(env),env.NP_SESSION_SECRET);
const state=initial();state.users.push({id:'member',name:'member',role:'member',rev:1});const store={read:async()=>state};
async function request(body,extras={},overrides={}){const calls=[];const result=await updateHandler(new Request('https://example.com/api/updates',{method:body===undefined?'GET':'POST',headers:{cookie,origin:env.NP_PUBLIC_ORIGIN,'Content-Type':'application/json',...extras},...(body===undefined?{}:{body:JSON.stringify(body)})}),store,{...env,...overrides},async data=>{calls.push(data);return {status:200,data:{ok:true}}});return {status:result.status,calls,body:await result.json()};}
test('admin status routes to agent',async()=>{const r=await request();assert.equal(r.status,200);assert.equal(r.calls[0].op,'status')});
test('unauthenticated requests rejected',async()=>{const r=await request({op:'check'},{cookie:''});assert.equal(r.status,403);assert.equal(r.calls.length,0)});
test('nonadmin rejected',async()=>{assert.equal((await request(undefined,{cookie:'np_session='+signSession(state.users[0],env.NP_SESSION_SECRET)})).status,403)});
test('cross origin rejected',async()=>{assert.equal((await request({op:'check'},{origin:'https://bad.example'})).status,403)});
test('disabled by default',async()=>{assert.equal((await request(undefined,{}, {NP_UPDATE_ENABLED:'false'})).status,503)});
test('apply requires confirmation and digest',async()=>{assert.equal((await request({op:'apply',digest:'b'.repeat(64)})).status,400);assert.equal((await request({op:'apply',confirm:true,digest:'bad'})).status,400);assert.equal((await request({op:'apply',confirm:true,digest:'b'.repeat(64)})).calls[0].digest,'b'.repeat(64))});
test('no arbitrary operation or URL forwarding',async()=>{assert.equal((await request({op:'shell',cmd:'id'})).status,400);assert.deepEqual((await request({op:'check',url:'https://bad.example',cmd:'id'})).calls[0],{op:'check',actor:'admin'})});
test('offline envelope bounded',async()=>{assert.equal((await request({op:'check',envelope:{payload:'x'.repeat(300000)}})).status,413)});
test('manual rollback explicit confirmation',async()=>{assert.equal((await request({op:'rollback'})).status,400);assert.equal((await request({op:'rollback',confirm:true})).status,200)});
import {platformMaintenance} from '../../apps/platform-web/lib/maintenance.mjs';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';import {tmpdir} from 'node:os';import {join} from 'node:path';
test('maintenance gate blocks platform writes, not reads',async t=>{const dir=await mkdtemp(join(tmpdir(),'ailab-maint-'));t.after(()=>rm(dir,{recursive:true,force:true}));const path=join(dir,'maintenance'),e={NP_UPDATE_ENABLED:'true',NP_UPDATE_MAINTENANCE_FILE:path};const post=new Request('https://example.com',{method:'POST'});assert.equal(await platformMaintenance(post,e),false);await writeFile(path,'maintenance');assert.equal(await platformMaintenance(post,e),true);assert.equal(await platformMaintenance(new Request('https://example.com'),e),false);assert.equal(await platformMaintenance(post,{...e,NP_UPDATE_ENABLED:'false'}),false)});
