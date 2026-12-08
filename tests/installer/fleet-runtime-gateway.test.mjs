import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,readFile,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {generateKeyPairSync,randomUUID} from 'node:crypto';
import {localStore} from '../../apps/platform-web/lib/store.mjs';
import {dispatchService} from '../../apps/platform-web/lib/fleet-dispatch-service.mjs';
import {fleetHandler} from '../../apps/platform-web/lib/node-fleet.mjs';
import {fleetAgent} from '../../packages/contracts/fleet-agent-cycle.mjs';
import {provisionJournal,inspectExecution} from '../../packages/contracts/fleet-execution-guard.mjs';
import {fleetRoutePlan,publishFleetRoute} from '../../services/selfhost-worker/fleet-gateway.mjs';
import {dispatchTransport} from '../../scripts/fleet-runtime-agent.mjs';
import {nativeFleetRuntime} from '../../services/selfhost-worker/fleet-native-runtime.mjs';

test('two independent agents execute only assigned tasks and persist signed phases through transport fixture',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'fleet-two-runtime-'));t.after(()=>rm(dir,{recursive:true,force:true}));
 const store=localStore(join(dir,'catalog.json')),controller=generateKeyPairSync('ed25519'),now=Date.now();
 const nodes=[0,1].map(i=>{const key=generateKeyPairSync('ed25519'),nodeId=randomUUID();return {key,nodeId,name:'fixture-'+i}});
 await store.transact(s=>{s.fleetNodes=nodes.map(n=>({id:n.nodeId,enabled:true,publicKey:n.key.publicKey.export({type:'spki',format:'der'}).toString('base64'),receivedAt:now,report:{nodeId:n.nodeId,sentAt:now,arch:'x64',cpuCount:4,load1Milli:100,memoryAvailableMiB:4096,diskFreeMiB:30000}}));return {value:true}});
 const service=dispatchService(store,{controllerPrivateKey:controller.privateKey});
 const specs=nodes.map((n,i)=>({appId:'com.fixture.app'+i,nodeId:n.nodeId,operation:'install',version:'1.0.0',stateless:true,packageDigest:String(i+1).repeat(64),artifactDigest:'b'.repeat(64),baselineDigest:null,resources:{cpuMilli:200,memoryMiB:256,diskMiB:512}}));
 for(const spec of specs)await service.queueReviewed(spec,'fixture-admin');
 const applied=[];
 const agents=await Promise.all(nodes.map(async(n,i)=>{
  const journal={directory:join(dir,'journal-'+i),nodeId:n.nodeId,pinnedKey:controller.publicKey.export({type:'spki',format:'pem'})};
  await provisionJournal(journal);
  const transport=dispatchTransport('https://controller.fixture.invalid',async(url,options)=>{
   assert.equal(url,'https://controller.fixture.invalid/api/fleet/dispatch');assert.equal(options.redirect,'error');
   return Response.json(await service.nodeRequest(JSON.parse(options.body)));
  });
  const runtime={prepare:async s=>{assert.deepEqual(s,specs[i]);return s},apply:async({spec,progress})=>{await progress('PREFLIGHT');await progress('START_CONTAINER');applied.push(spec.appId)},observe:async()=>({outcome:'applied',observedDigest:specs[i].packageDigest})};
  return {journal,agent:fleetAgent({journal,privateKey:n.key.privateKey,transport,runtime})};
 }));
 const results=await Promise.all(agents.map(a=>a.agent.cycle()));
 assert.ok(results.every(r=>r.status==='RELEASED'));assert.deepEqual(applied.sort(),specs.map(s=>s.appId).sort());
 const state=await store.read();assert.equal(state.dispatch.assignments.length,2);
 for(const j of state.dispatch.jobs){assert.equal(j.status,'SUCCEEDED');assert.equal(j.progress.step,'VERIFY_RESULT');assert.equal(j.progress.sequence,3);assert.ok(j.releasedAt)}
 for(const a of agents)assert.equal((await inspectExecution(a.journal)).active,null);
 console.log('PASS: two distinct node identities and journals; runtime adapter fixture, not two physical hosts.');
});
test('remote dispatch ingress is disabled by default and refuses browser credentials',async()=>{
 const env={NP_SESSION_SECRET:'s'.repeat(48),NP_ADMIN_PASSWORD_HASH:'fixture',NP_STORAGE:'postgres'};
 const request=()=>new Request('https://fixture.invalid/api/fleet/dispatch',{method:'POST',headers:{'Content-Type':'application/json',cookie:'session=x'},body:'{}'});
 const store={read:async()=>{throw Error('must not read')}};
 assert.equal((await fleetHandler(request(),store,'dispatch',env)).status,503);
 assert.equal((await fleetHandler(request(),store,'dispatch',{...env,NP_FLEET_PILOT_ENABLED:'true'})).status,403);
 assert.throws(()=>dispatchTransport('http://fixture.invalid'),/HTTPS/);
 assert.throws(()=>nativeFleetRuntime({}),/CONFIG/);
});
function routeFixture(){
 const nodeId=randomUUID(),spec={appId:'com.fixture.app',version:'1.0.0',manifestDigest:'a'.repeat(64),kind:'native',packageFormat:3,basePath:'/apps/fixture',healthPath:'/apps/fixture/api/health',pwa:{manifest:'/apps/fixture/manifest.webmanifest',serviceWorker:'/apps/fixture/sw.js'}};
 const state={apps:[],fleetNodes:[{id:nodeId,enabled:true,receivedAt:Date.now()}],dispatch:{assignments:[{appId:spec.appId,nodeId,version:spec.version,packageDigest:spec.manifestDigest,fence:1}],jobs:[]}};
 const input={appId:spec.appId,verifiedSpec:spec,publicOrigin:'https://controller.fixture.invalid',nodeOrigins:{[nodeId]:'https://node.fixture.invalid'}};
 return {state,input};
}
test('gateway binds route to assigned healthy node and rejects local conflict and unapproved origin',()=>{
 const {state,input}=routeFixture(),p=fleetRoutePlan(state,input);assert.equal(p.backend,'https://node.fixture.invalid');assert.equal(p.config.http.services[p.name].loadBalancer.passHostHeader,false);
 assert.throws(()=>fleetRoutePlan(state,{...input,nodeOrigins:{}}),/NODE_NOT_APPROVED/);
 assert.throws(()=>fleetRoutePlan({...state,apps:[{id:'other',route:{basePath:input.verifiedSpec.basePath}}]},input),/PATH_CONFLICT/);
 assert.throws(()=>fleetRoutePlan({...state,dispatch:{...state.dispatch,jobs:[{appId:input.appId,status:'EXECUTING'}]}},input),/BUSY/);
});
test('gateway checks both sides, restores on failed public health, and refuses unknown route ownership',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'fleet-route-'));t.after(()=>rm(dir,{recursive:true,force:true}));
 const {state,input}=routeFixture(),plan=fleetRoutePlan(state,input),path=join(dir,plan.name+'.yml'),checks=[];
 const opts={plan,dir,revalidate:async()=>true,pwaProbe:async()=>{},probe:async(s,origin,options)=>{checks.push({origin,closed:options.closed??false});if(origin===plan.publicOrigin&&!options.closed)throw Error('fixture health failure')}};
 await assert.rejects(publishFleetRoute(opts),/GATEWAY_RESTORED/);
 await assert.rejects(readFile(path),/ENOENT/);assert.ok(checks.some(c=>c.closed));
 const result=await publishFleetRoute({...opts,probe:async()=>{}});assert.equal(result.status,'PUBLISHED');
 assert.equal(JSON.parse(await readFile(path,'utf8')).http.services[plan.name].loadBalancer.servers[0].url,plan.backend);
 await writeFile(path,'foreign-route');
 await assert.rejects(publishFleetRoute({...opts,previous:plan,probe:async()=>{}}),/OWNERSHIP/);
 assert.equal(await readFile(path,'utf8'),'foreign-route');
});

import {coordinateFleetRoute} from '../../services/selfhost-worker/fleet-gateway-coordinator.mjs';
import {reserveFleetPath,fleetPathReserved,localInstallerBlocked} from '../../packages/contracts/fleet-dispatch.mjs';
import {reviewFleetArtifact} from '../../apps/platform-web/lib/fleet-admission.mjs';
import {mkdir,copyFile} from 'node:fs/promises';
import {buildPackage,inspectPackage,shaFile} from '../../packages/contracts/npkg2.mjs';

test('controller independently reviews signed staged package before atomic path reservation',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'fleet-admission-'));t.after(()=>rm(dir,{recursive:true,force:true}));
 const root=join(dir,'stage');await mkdir(join(root,'payload'),{recursive:true});await mkdir(join(root,'licenses'));await writeFile(join(root,'payload/server.js'),'// fixture');await writeFile(join(root,'licenses/NOTICE'),'Fixture');await writeFile(join(root,'sbom.spdx.json'),'{}');
 const m={id:'com.fixture.review',slug:'review',version:'1.0.0',name:'Review',description:'Fixture',kind:'native',basePath:'/apps/review',platform:'0.5.x',runtime:'ailab-node22-v1',runtimeDigest:'a'.repeat(64),arch:'linux/amd64',memoryMiB:256,cpu:.3,stateless:true,entrypoint:'server.js',pwa:{manifest:'/apps/review/manifest.webmanifest',serviceWorker:'/apps/review/sw.js'}};
 const key=generateKeyPairSync('ed25519'),policy={enableNativeV5:true,keys:[{id:'fixture',publicKey:key.publicKey.export({type:'spki',format:'pem'}),appIds:[m.id]}],runtimes:{'ailab-node22-v1':'registry.example/ailab/runtime@sha256:'+m.runtimeDigest}};
 const file=join(dir,'fixture.npkg');await buildPackage({root,manifest:m,keyId:'fixture',privateKey:key.privateKey.export({type:'pkcs8',format:'pem'}),out:file,format:3});
 const info=await inspectPackage(file,policy),artifactDigest=await shaFile(file);
 await copyFile(file,join(dir,artifactDigest+'.npkg'));
 const input={appId:m.id,nodeId:randomUUID(),operation:'install',version:m.version,stateless:true,packageDigest:info.packageDigest,artifactDigest,baselineDigest:null,resources:{cpuMilli:300,memoryMiB:256,diskMiB:512}};
 const state={apps:[]},review=await reviewFleetArtifact({state,input,policy,root:dir});
 assert.equal(review.basePath,m.basePath);assert.deepEqual(review.spec,input);
 await assert.rejects(reviewFleetArtifact({state,input:{...input,version:'1.0.1'},policy,root:dir}),/PACKAGE_BINDING/);
 reserveFleetPath(state,input,review.basePath);assert.ok(fleetPathReserved(state,m.basePath,'com.fixture.other'));
 assert.throws(()=>reserveFleetPath(state,{...input,appId:'com.fixture.other'},review.basePath),/PATH_CONFLICT/);
});
test('gateway catalog reservation excludes local installation and remains on ambiguous publication',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'fleet-coordinate-'));t.after(()=>rm(dir,{recursive:true,force:true}));
 const store=localStore(join(dir,'catalog.json')),f=routeFixture();
 await store.transact(s=>{Object.assign(s,f.state);reserveFleetPath(s,f.state.dispatch.assignments[0],f.input.verifiedSpec.basePath);return {value:true}});
 const opts={store,input:f.input,dir,maintenance:async()=>false,pwaProbe:async()=>{},probe:async(s,origin,options)=>{assert.equal(localInstallerBlocked(await store.read()),true);if(origin===f.input.publicOrigin&&!options.closed)throw Error('fixture failure')}};
 await assert.rejects(coordinateFleetRoute(opts),/GATEWAY_RESTORED/);
 assert.ok((await store.read()).fleetGatewayOperation);
 await assert.rejects(coordinateFleetRoute(opts),/GATEWAY_BUSY/);
});
test('gateway successful publication commits ownership before releasing catalog reservation',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'fleet-coord-success-'));t.after(()=>rm(dir,{recursive:true,force:true}));
 const store=localStore(join(dir,'catalog.json')),f=routeFixture();
 await store.transact(s=>{Object.assign(s,f.state);reserveFleetPath(s,f.state.dispatch.assignments[0],f.input.verifiedSpec.basePath);return {value:true}});
 const r=await coordinateFleetRoute({store,input:f.input,dir,maintenance:async()=>false,probe:async()=>{},pwaProbe:async()=>{}});
 assert.equal(r.status,'PUBLISHED');const s=await store.read();assert.equal(s.fleetGatewayOperation,undefined);assert.equal(s.fleetRoutes[0].appId,f.input.appId);
});
