import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {randomUUID,generateKeyPairSync} from 'node:crypto';
import {localStore} from '../../apps/platform-web/lib/store.mjs';
import {dispatchService,localConflict,localInstallerBlocked} from '../../apps/platform-web/lib/fleet-dispatch-service.mjs';
import {signNodeRequest} from '../../packages/contracts/fleet-node-request.mjs';
import {provisionJournal,reserveExecution,recordObservation,releaseExecution,inspectExecution} from '../../packages/contracts/fleet-execution-guard.mjs';
import {buildPackage,inspectPackage,shaFile} from '../../packages/contracts/npkg2.mjs';
import {prepareRemotePackage} from '../../packages/contracts/fleet-package-admission.mjs';
const T=1700000000000;
const keys=()=>generateKeyPairSync('ed25519');
async function exercise(store,dir){
 let now=T,counter=0;const nodeId=randomUUID(),node=keys(),controller=keys(),pinnedKey=controller.publicKey.export({type:'spki',format:'pem'});
 const heartbeat={id:nodeId,enabled:true,publicKey:node.publicKey.export({type:'spki',format:'der'}).toString('base64'),receivedAt:now,report:{nodeId,sentAt:now,arch:'x64',cpuCount:4,load1Milli:100,memoryAvailableMiB:4096,diskFreeMiB:30000}};
 await store.transact(s=>{s.fleetNodes=[heartbeat];return {value:true}});
 const svc=dispatchService(store,{controllerPrivateKey:controller.privateKey,clock:()=>now});
 const spec={appId:'com.test.remote',nodeId,operation:'install',version:'1.0.0',stateless:true,packageDigest:'a'.repeat(64),artifactDigest:'b'.repeat(64),baselineDigest:null,resources:{cpuMilli:300,memoryMiB:256,diskMiB:512}};
 await store.transact(s=>{s.installerJob={status:'RUNNING'};return {value:true}});await assert.rejects(svc.queueReviewed(spec,'fixture-admin'),/LOCAL_CONFLICT/);
 await store.transact(s=>{delete s.installerJob;return {value:true}});
 const enqueued=await Promise.allSettled([svc.queueReviewed(spec,'fixture-admin'),svc.queueReviewed(spec,'fixture-admin')]);assert.equal(enqueued.filter(r=>r.status==='fulfilled').length,1);
 const make=(action,payload={},privateKey=node.privateKey)=>signNodeRequest({format:1,nodeId,counter:++counter,sentAt:now,action,payload},privateKey);
 await assert.rejects(svc.nodeRequest(make('claim',{},keys().privateKey)),/NODE_AUTH/);
 const req=make('claim'),claimed=await svc.nodeRequest(req);assert.ok(claimed.job);await assert.rejects(svc.nodeRequest(req),/REPLAY_OR_TIME/);
 const binding={jobId:claimed.job.id,fence:claimed.job.fence};now++;
 const started=await svc.nodeRequest(make('start',binding));assert.equal((await store.read()).dispatch.jobs[0].status,'EXECUTING');
 const opts={directory:join(dir,'journal'),pinnedKey,nodeId};await provisionJournal(opts);
 await reserveExecution({...opts,envelope:started.grant,now});
 const result={outcome:'applied',observedDigest:spec.packageDigest};await recordObservation(opts,{...binding,result});
 now++;const done=await svc.nodeRequest(make('finish',{...binding,result}));assert.equal(done.job.status,'SUCCEEDED');assert.equal(localInstallerBlocked(await store.read()),true);
 const retry=await svc.nodeRequest(make('finish',{...binding,result}));assert.deepEqual(retry.receipt,done.receipt);
 const receipt=await releaseExecution({...opts,receipt:done.receipt});now++;
 const released=await svc.nodeRequest(make('release',{...binding,receipt}));assert.equal(released.job.releasedAt,now);
 assert.equal(localInstallerBlocked(await store.read()),false);assert.equal(localConflict(await store.read(),spec.appId),true);
 assert.equal((await inspectExecution(opts)).watermark,binding.fence);
 await assert.rejects(reserveExecution({...opts,envelope:started.grant,now}),/FENCE_REPLAY/);
 const next={...spec,operation:'upgrade',version:'1.1.0',baselineDigest:spec.packageDigest,packageDigest:'c'.repeat(64)};
 await assert.rejects(svc.queueReviewed(next,'fixture-admin'),/FRESH_CAPACITY/);
 now++;await store.transact(s=>{s.fleetNodes[0].receivedAt=now;s.fleetNodes[0].report.sentAt=now;return {value:true}});
 await svc.queueReviewed(next,'fixture-admin');const lease=await svc.nodeRequest(make('claim'));const second={jobId:lease.job.id,fence:lease.job.fence};await svc.nodeRequest(make('start',second));
 now+=60001;await assert.rejects(svc.nodeRequest(make('renew',second)),/LEASE_INVALID/);
 assert.equal((await store.read()).dispatch.jobs.at(-1).status,'UNCERTAIN');
 assert.equal(localInstallerBlocked(await store.read()),true);
 assert.ok((await store.audit()).length>0);
}
test('transactional dispatch, signed counters and terminal ack: local fixture',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'fleet-service-'));t.after(()=>rm(dir,{recursive:true,force:true}));await exercise(localStore(join(dir,'catalog.json')),dir);
});
test('transactional dispatch on actual PostgreSQL JSONB row lock', {skip:!process.env.FLEET_TEST_DATABASE_URL},async t=>{
 const dir=await mkdtemp(join(tmpdir(),'fleet-pg-'));t.after(()=>rm(dir,{recursive:true,force:true}));const u=new URL(process.env.FLEET_TEST_DATABASE_URL);
 assert.equal(u.hostname,'127.0.0.1');assert.equal(u.pathname,'/ailab_fleet_fixture');assert.equal(u.username,'fixture');
 const {connectPostgres,postgresStore}=await import('../../apps/platform-web/lib/postgres-store.mjs');const sql=await connectPostgres({DATABASE_URL:u.href});t.after(()=>sql.end({timeout:5}));
 await sql.unsafe(await readFile(new URL('../../infra/selfhost/001-init.sql',import.meta.url),'utf8'));
 await exercise(postgresStore(sql),dir);
 console.log('PASS: real PostgreSQL row locking, signed request counters, committed terminal acknowledgement and durable uncertainty.');
});
test('remote preflight validates actual signed NPKG3 and denies unknown runtime',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'fleet-package-'));t.after(()=>rm(dir,{recursive:true,force:true}));const root=join(dir,'stage'),nodeId=randomUUID();
 await mkdir(join(root,'payload'),{recursive:true});await mkdir(join(root,'licenses'));await writeFile(join(root,'payload/server.js'),'// fixture');await writeFile(join(root,'licenses/NOTICE'),'Fixture');await writeFile(join(root,'sbom.spdx.json'),'{}');
 const m={id:'com.test.remote',slug:'remote',version:'1.0.0',name:'Fixture',description:'Test only',kind:'native',basePath:'/apps/remote',platform:'0.5.x',runtime:'ailab-node22-v1',runtimeDigest:'a'.repeat(64),arch:'linux/amd64',memoryMiB:256,cpu:.3,stateless:true,entrypoint:'server.js',pwa:{manifest:'/apps/remote/manifest.webmanifest',serviceWorker:'/apps/remote/sw.js'}};
 const k=keys(),publisher={id:'fixture',publicKey:k.publicKey.export({type:'spki',format:'pem'}),appIds:[m.id]},policy={enableNativeV5:true,keys:[publisher],runtimes:{'ailab-node22-v1':'registry.example/ailab/runtime@sha256:'+m.runtimeDigest}};
 const file=join(dir,'app.npkg');await buildPackage({root,manifest:m,keyId:publisher.id,privateKey:k.privateKey.export({type:'pkcs8',format:'pem'}),out:file,format:3});
 const info=await inspectPackage(file,policy),spec={appId:m.id,nodeId,operation:'install',version:m.version,stateless:true,packageDigest:info.packageDigest,artifactDigest:await shaFile(file),baselineDigest:null,resources:{cpuMilli:300,memoryMiB:256,diskMiB:512}};
 const args={file,policy,spec,prepared:join(dir,'prepared'),baseline:null};
 await assert.rejects(prepareRemotePackage({...args,spec:{...spec,artifactDigest:'b'.repeat(64)}}),/ARTIFACT_DIGEST/);
 await assert.rejects(prepareRemotePackage({...args,spec:{...spec,version:'1.0.1'}}),/PACKAGE_BINDING/);
 await assert.rejects(prepareRemotePackage({...args,policy:{...policy,enableNativeV5:false}}),/RUNTIME_TRUST/);
 const verified=await prepareRemotePackage(args);assert.equal(verified.info.packageDigest,spec.packageDigest);assert.equal(await readFile(join(verified.prepared,'payload/server.js'),'utf8'),'// fixture');
 console.log('PASS: restricted signed NPKG3 remote package preflight and extraction.');
});

import {fleetAgent} from '../../packages/contracts/fleet-agent-cycle.mjs';

async function agentFixture(t){
 const dir=await mkdtemp(join(tmpdir(),'fleet-agent-cycle-'));t.after(()=>rm(dir,{recursive:true,force:true}));
 const store=localStore(join(dir,'catalog.json')),nodeId=randomUUID(),node=keys(),controller=keys();
 let now=T;
 const spec={appId:'com.test.agent',nodeId,operation:'install',version:'1.0.0',stateless:true,packageDigest:'a'.repeat(64),artifactDigest:'b'.repeat(64),baselineDigest:null,resources:{cpuMilli:300,memoryMiB:256,diskMiB:512}};
 await store.transact(s=>{s.fleetNodes=[{id:nodeId,enabled:true,publicKey:node.publicKey.export({type:'spki',format:'der'}).toString('base64'),receivedAt:now,report:{nodeId,sentAt:now,arch:'x64',cpuCount:4,load1Milli:100,memoryAvailableMiB:4096,diskFreeMiB:30000}}];return {value:true}});
 const service=dispatchService(store,{controllerPrivateKey:controller.privateKey,clock:()=>now});
 await service.queueReviewed(spec,'fixture-admin');
 const journal={directory:join(dir,'journal'),nodeId,pinnedKey:controller.publicKey.export({type:'spki',format:'pem'})};
 await provisionJournal(journal);
 let applied=0,lose=null,crash=false;
 const runtime={prepare:async p=>{assert.deepEqual(p,spec);return 'prepared'},apply:async ({prepared})=>{assert.equal(prepared,'prepared');applied++;if(crash)throw Error('fixture crash')},observe:async()=>({outcome:'applied',observedDigest:spec.packageDigest})};
 const transport=async e=>{now++;const response=await service.nodeRequest(e);if(e.request.action===lose){lose=null;throw Error('fixture response lost')}return response};
 return {store,journal,agent:()=>fleetAgent({journal,privateKey:node.privateKey,transport,runtime,clock:()=>now}),applied:()=>applied,lose:action=>{lose=action},crash:()=>{crash=true}};
}
test('agent resumes observed result after committed finish response is lost',async t=>{
 const f=await agentFixture(t);f.lose('finish');
 await assert.rejects(f.agent().cycle(),/response lost/);
 assert.equal((await inspectExecution(f.journal)).active.status,'OBSERVED');
 assert.equal((await f.store.read()).dispatch.jobs[0].status,'SUCCEEDED');
 assert.equal((await f.agent().cycle()).status,'RELEASED');assert.equal(f.applied(),1);
 assert.ok((await f.store.read()).dispatch.jobs[0].releasedAt);
});
test('agent resends durable terminal receipt after release response is lost',async t=>{
 const f=await agentFixture(t);f.lose('release');
 await assert.rejects(f.agent().cycle(),/response lost/);
 assert.equal((await inspectExecution(f.journal)).active,null);
 assert.equal((await f.agent().cycle()).status,'IDLE');assert.equal(f.applied(),1);
});
test('agent never repeats uncertain host mutation after crash',async t=>{
 const f=await agentFixture(t);f.crash();
 await assert.rejects(f.agent().cycle(),/fixture crash/);
 assert.equal((await inspectExecution(f.journal)).active.status,'INTENT');
 assert.equal((await f.agent().cycle()).status,'RECONCILIATION_REQUIRED');assert.equal(f.applied(),1);
 assert.equal(localInstallerBlocked(await f.store.read()),true);
});
test('agent losing start response cannot execute without signed grant',async t=>{
 const f=await agentFixture(t);f.lose('start');
 await assert.rejects(f.agent().cycle(),/response lost/);
 assert.equal((await inspectExecution(f.journal)).active,null);
 assert.equal((await f.agent().cycle()).status,'IDLE');assert.equal(f.applied(),0);
 assert.equal((await f.store.read()).dispatch.jobs[0].status,'EXECUTING');
});
