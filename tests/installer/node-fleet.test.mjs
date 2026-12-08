import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,randomUUID} from 'node:crypto';
import {mkdtemp,rm,writeFile,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createServer} from 'node:http';
import {createServer as tlsServer} from 'node:https';
import {spawnSync,execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';
import {signReport,verifyReport,acceptReport,fleetStatus,placementPreview} from '../../packages/contracts/node-fleet.mjs';
import {fleetHandler} from '../../apps/platform-web/lib/node-fleet.mjs';
import {bootstrap,signSession} from '../../apps/platform-web/lib/catalog.mjs';
import {localStore} from '../../apps/platform-web/lib/store.mjs';
import {validateConfig,reportOnce,initKey} from '../../scripts/node-agent.mjs';
const origin='https://ailab.fixture.invalid',env={NP_PUBLIC_ORIGIN:origin,NP_SESSION_SECRET:'s'.repeat(48),NP_ADMIN_PASSWORD_HASH:'fixture'};
const keys=()=>{const {privateKey,publicKey}=generateKeyPairSync('ed25519');return {privateKey,publicKey:publicKey.export({type:'spki',format:'der'}).toString('base64')}};
const sample=(nodeId,sentAt=Date.now(),opts={})=>({format:1,nodeId,sentAt,arch:'x64',cpuCount:4,load1Milli:100,memoryAvailableMiB:2048,memoryTotalMiB:4096,diskFreeMiB:20000,uptimeSec:100,probes:[],...opts});
test('signed heartbeat identity, freshness, replay, rate and advisory placement',()=>{
 const k=keys(),node={id:randomUUID(),name:'fixture',enabled:true,publicKey:k.publicKey},now=Date.now(),r=sample(node.id,now),e=signReport(r,k.privateKey);
 assert.deepEqual(verifyReport(e,k.publicKey),r);
 assert.throws(()=>verifyReport({...e,report:{...r,memoryAvailableMiB:4096}},k.publicKey),/SIGNATURE_INVALID/);
 assert.throws(()=>verifyReport(e,keys().publicKey),/SIGNATURE_INVALID/);
 assert.throws(()=>acceptReport(node,signReport(sample(randomUUID(),now),k.privateKey),now),/TIME_OR_ID/);
 assert.throws(()=>acceptReport(node,signReport(sample(node.id,now-120001),k.privateKey),now),/TIME_OR_ID/);
 const updated=acceptReport(node,e,now);assert.equal(fleetStatus(updated,now), 'online');assert.equal(fleetStatus(updated,now+120001),'offline');
 assert.throws(()=>acceptReport(updated,e,now+30000),/REPLAY/);
 assert.throws(()=>acceptReport(updated,signReport(sample(node.id,now+1000),k.privateKey),now+1000),/RATE_LIMIT/);
 const req={memoryMiB:256,cpuMilli:300,diskMiB:512};assert.equal(placementPreview([updated],req,now)[0].eligibleForReview,true);
 assert.equal(placementPreview([{...updated,report:{...r,arch:'arm64'}}],req,now)[0].eligibleForReview,false);
 assert.equal(placementPreview([updated],req,now+120001)[0].eligibleForReview,false);
});
test('two independent node agents report, probe, isolate keys and support admin controls',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'ailab-fleet-'));t.after(()=>rm(dir,{recursive:true,force:true}));const store=localStore(join(dir,'catalog.json'));
 const cookie='np_session='+signSession(bootstrap(env),env.NP_SESSION_SECRET);
 const call=(op,body,c='',from)=>fleetHandler(new Request(origin+'/api/fleet/'+op,{method:body?'POST':'GET',headers:{...(c?{cookie:c}:{}),...(from?{origin:from}:{}),'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})}),store,op,env);
 const manage=p=>call('admin',p,cookie,origin);
 const a=keys(),b=keys();assert.equal((await call('admin',{action:'register',name:'A',publicKey:a.publicKey})).status,403);
 assert.equal((await call('admin',{action:'register',name:'A',publicKey:a.publicKey},cookie,'https://evil.invalid')).status,403);
 const ar=await (await manage({action:'register',name:'A',publicKey:a.publicKey})).json(),br=await (await manage({action:'register',name:'B',publicKey:b.publicKey})).json();
 assert.ok(ar.target&&br.target);assert.notEqual(ar.target,br.target);assert.equal((await manage({action:'register',name:'duplicate',publicKey:a.publicKey})).status,409);
 const probe=createServer((req,res)=>{res.writeHead(req.url==='/ok'?200:503);res.end('fixture')});await new Promise(r=>probe.listen(0,'127.0.0.1',r));t.after(()=>new Promise(r=>probe.close(r)));
 const port=probe.address().port;
 const config=nodeId=>({origin,nodeId,diskPath:dir,probes:[{id:'health',url:'http://127.0.0.1:'+port+'/ok'},{id:'failed',url:'http://127.0.0.1:'+port+'/fail'}]});
 const sent=[];const transport=async(url,options)=>{if(url.startsWith('http://127.0.0.1:'))return fetch(url,options);assert.equal(url,origin+'/api/fleet/report');assert.equal(options.redirect,'error');sent.push(JSON.parse(options.body));return call('report',JSON.parse(options.body))};
 await reportOnce(config(ar.target),a.privateKey,transport);await reportOnce(config(br.target),b.privateKey,transport);
 const view=await (await call('admin',null,cookie)).json();assert.equal(view.nodes.length,2);assert.ok(view.nodes.every(n=>n.status==='online'&&n.report.probes[0].status==='healthy'&&n.report.probes[1].status==='unhealthy'));
 assert.equal((await call('report',sent[0])).status,400);
 assert.equal((await call('report',signReport(sample(br.target),a.privateKey))).status,403);
 assert.equal((await call('report',sent[0],cookie)).status,403);
 assert.equal((await manage({action:'disable',id:ar.target})).status,200);assert.equal((await call('report',sent[0])).status,403);
 const enabled=await (await manage({action:'enable',id:ar.target})).json();assert.equal(enabled.nodes.find(n=>n.id===ar.target).status,'pending');
 assert.equal((await call('report',sent[0])).status,400);
 assert.equal((await manage({action:'remove',id:ar.target})).status,409);await manage({action:'disable',id:ar.target});await manage({action:'remove',id:ar.target});
 assert.equal((await store.read()).fleetNodes.length,1);assert.throws(()=>validateConfig({...config(br.target),probes:[{id:'evil',url:'http://169.254.169.254:8080/private'}]}),/LOOPBACK/);
 const pub=await initKey(join(dir,'private.pem'));assert.ok(pub.publicKey);await assert.rejects(initKey(join(dir,'private.pem')),/EEXIST/);
 console.log('PASS: two independently signed node reports, real loopback probes, replay rejection and administrative lifecycle. Core transport fixture only.');
});

test('node CLI uses actual HTTPS with trusted CA, rejects untrusted TLS and reports across independent keys',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'ailab-fleet-tls-'));t.after(()=>rm(dir,{recursive:true,force:true}));
 const cert=join(dir,'cert.pem'),key=join(dir,'tls.pem');
 const openssl=spawnSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-keyout',key,'-out',cert,'-subj','/CN=ailab-fixture','-addext','subjectAltName=IP:127.0.0.1','-addext','basicConstraints=critical,CA:TRUE','-days','1'],{encoding:'utf8',timeout:15000});assert.equal(openssl.status,0,openssl.stderr);
 const store=localStore(join(dir,'catalog.json'));let tlsOrigin;
 const server=tlsServer({key:await readFile(key),cert:await readFile(cert)},async(req,res)=>{
  try{let size=0,parts=[];for await(const b of req){size+=b.length;if(size>8192)throw Error('fixture body limit');parts.push(b)}
   const request=new Request(tlsOrigin+req.url,{method:req.method,headers:req.headers,body:Buffer.concat(parts)});
   const r=await fleetHandler(request,store,'report',{...env,NP_PUBLIC_ORIGIN:tlsOrigin});res.writeHead(r.status,Object.fromEntries(r.headers));res.end(await r.text());
  }catch{res.writeHead(500);res.end()}
 });
 await new Promise(r=>server.listen(0,'127.0.0.1',r));t.after(()=>new Promise(r=>server.close(r)));tlsOrigin='https://127.0.0.1:'+server.address().port;
 const cookie='np_session='+signSession(bootstrap(env),env.NP_SESSION_SECRET);
 const agent=fileURLToPath(new URL('../../scripts/node-agent.mjs',import.meta.url)),exec=promisify(execFile);
 for(let i=0;i<2;i++){
  const path=join(dir,'node-'+i+'.pem'),cfg=join(dir,'node-'+i+'.json'),{publicKey}=await initKey(path);
  const reg=await fleetHandler(new Request(tlsOrigin+'/api/fleet/admin',{method:'POST',headers:{cookie,Origin:tlsOrigin,'Content-Type':'application/json'},body:JSON.stringify({action:'register',name:'TLS node '+i,publicKey})}),store,'admin',{...env,NP_PUBLIC_ORIGIN:tlsOrigin});
  assert.equal(reg.status,200);const {target}=await reg.json();await writeFile(cfg,JSON.stringify({origin:tlsOrigin,nodeId:target,diskPath:dir,probes:[]}),{mode:0o600});
  const childEnv={PATH:process.env.PATH,HOME:process.env.HOME||dir};
  await assert.rejects(exec(process.execPath,[agent,'once',cfg,path],{env:childEnv,timeout:15000}),e=>e.code!==0);
  const out=await exec(process.execPath,[agent,'once',cfg,path],{env:{...childEnv,NODE_EXTRA_CA_CERTS:cert},timeout:15000});
  assert.equal(JSON.parse(out.stdout).ok,true);
 }
 const s=await store.read();assert.equal(s.fleetNodes.length,2);assert.ok(s.fleetNodes.every(n=>fleetStatus(n)==='online'));assert.notEqual(s.fleetNodes[0].fingerprint,s.fleetNodes[1].fingerprint);
 console.log('PASS: actual Node CLI processes, trusted fixture TLS and two independent signed node heartbeats; untrusted certificate rejected.');
});

test('node with remote ownership cannot be removed',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'ailab-fleet-owned-'));t.after(()=>rm(dir,{recursive:true,force:true}));const store=localStore(join(dir,'catalog.json')),cookie='np_session='+signSession(bootstrap(env),env.NP_SESSION_SECRET);
 const id=randomUUID();
 await store.transact(s=>{s.fleetNodes=[{id,enabled:false}];s.dispatch={jobs:[],assignments:[{nodeId:id,appId:'com.test.remote'}]};return {value:true}});
 const req=new Request(origin+'/api/fleet/admin',{method:'POST',headers:{cookie,origin,'Content-Type':'application/json'},body:JSON.stringify({action:'remove',id})});
 const res=await fleetHandler(req,store,'admin',env);assert.equal(res.status,409);assert.equal((await res.json()).error,'FLEET_NODE_OWNS_WORK');
});
