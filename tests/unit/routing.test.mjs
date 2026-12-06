import test from 'node:test';import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';import {initial,mutate,manifest,publicApps,unpack} from '../../apps/platform-web/lib/catalog.mjs';import {pack} from '../../packages/contracts/pack.mjs';import {basePath,appPath,adminEntry} from '../../packages/contracts/routing.mjs';
const admin={id:'root',name:'admin',role:'admin'},env={NP_PUBLIC_ORIGIN:'https://platform.example.com'},m=()=>JSON.parse(readFileSync(new URL('../../apps/notes/manifest.json',import.meta.url),'utf8'));const input=(x=m())=>({name:x.name,url:'https://notes.example.com/',manifest:x});const call=(s,a,i)=>mutate(s,a,i,admin,env);const plan={id:'com.xavier.notes',service:'next-platform-notes',trusted:true};function setup(){const s=initial();call(s,'register',input());call(s,'visibility',{id:plan.id,visible:true});return s;}
test('routing declaration and package roundtrip',()=>{assert.equal(unpack(pack(m())).routing.basePath,'/apps/notes');for(const x of ['/admin','/apps/other','/apps/notes/','/apps/%2e%2e']){const z=m();z.routing.basePath=x;assert.throws(()=>manifest(z));}assert.equal(basePath(''),'');assert.equal(appPath('/apps/notes','/api/health'),'/apps/notes/api/health');assert.throws(()=>appPath('/apps/notes','//bad'));});
test('route requires explicit trust and configured HTTPS origin',()=>{const s=setup();assert.throws(()=>call(s,'route-plan',{...plan,trusted:false}),/TRUSTED_APP_REQUIRED/);assert.throws(()=>mutate(s,'route-plan',plan,admin,{}),/ROUTE_HTTPS_ORIGIN_REQUIRED/);assert.throws(()=>mutate(s,'route-plan',plan,{role:'viewer'},env),/FORBIDDEN/);});
test('pending route preserves direct URL until operator attests; remove requires attestation',()=>{const s=setup();call(s,'route-plan',plan);assert.equal(publicApps(s)[0].url,'https://notes.example.com/');assert.throws(()=>call(s,'route-confirm',{id:plan.id}),/ROUTE_ATTESTATION_REQUIRED/);call(s,'route-confirm',{id:plan.id,attested:true});assert.equal(publicApps(s)[0].url,'/apps/notes/');assert.throws(()=>call(s,'route-release',{id:plan.id,removed:true}));call(s,'route-unpublish',{id:plan.id});assert.equal(publicApps(s)[0].url,'https://notes.example.com/');assert.throws(()=>call(s,'route-release',{id:plan.id}));call(s,'route-release',{id:plan.id,removed:true});assert.equal(s.apps[0].route,undefined);});
test('path collision stays reserved after archive until manual gateway removal',()=>{const s=setup();call(s,'route-plan',plan);const z=m();z.id='com.xavier.second';call(s,'register',input(z));call(s,'archive',{id:plan.id});assert.throws(()=>call(s,'route-plan',{...plan,id:z.id}),/ROUTE_CONFLICT/);call(s,'route-release',{id:plan.id,removed:true});call(s,'route-plan',{...plan,id:z.id});});
test('new release invalidates prior confirmation and requires a fresh plan',()=>{const s=setup();call(s,'route-plan',plan);call(s,'route-confirm',{id:plan.id,attested:true});const z=m();z.version='1.4.0';call(s,'release',{id:plan.id,manifest:z});assert.equal(publicApps(s)[0].url,'https://notes.example.com/');assert.throws(()=>call(s,'route-confirm',{id:plan.id,attested:true}),/ROUTE_PLAN_REQUIRED/);call(s,'route-plan',plan);call(s,'route-confirm',{id:plan.id,attested:true});assert.equal(publicApps(s)[0].url,'/apps/notes/');});
test('different service cannot take existing route without removal',()=>{const s=setup();call(s,'route-plan',plan);assert.throws(()=>call(s,'route-plan',{...plan,service:'different-service'}),/ROUTE_RELEASE_REQUIRED/);});

test('app admin entry resolves to the gateway for attested and running apps, or the registered origin',()=>{
 const x=m();x.entrypoints.admin='/admin';assert.equal(manifest(x).entrypoints.admin,'/admin');
 const app={id:x.id,name:x.name,url:'https://notes.example.com/',version:x.version,releases:[{version:x.version,manifest:x}]};
 assert.equal(adminEntry(app),'https://notes.example.com/admin');
 app.route={basePath:'/apps/notes',origin:'https://platform.example.com',version:x.version,status:'OPERATOR_CONFIRMED'};
 assert.equal(adminEntry(app),'/apps/notes/admin');
 delete app.route;
 app.managed={basePath:'/apps/notes',status:'RUNNING'};
 assert.equal(adminEntry(app),'/apps/notes/admin');
 app.managed.status='STOPPED';
 assert.equal(adminEntry(app),null);
 delete app.managed;
 delete x.entrypoints.admin;
 assert.equal(adminEntry(app),null);
});
