// Real signed Cache Components fixture behind the actual installer route format
// on a disposable Traefik HTTPS gateway. Trust a generated test-only CA.
import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {generateKeyPairSync,randomBytes,randomUUID} from 'node:crypto';
import https from 'node:https';
import {performance} from 'node:perf_hooks';
import {buildPackage,inspectPackage,shaFile} from '../../packages/contracts/npkg2.mjs';
import {nativeFleetRuntime} from '../../services/selfhost-worker/fleet-node-executor.mjs';
import {fleetAgent} from '../../packages/contracts/fleet-agent-cycle.mjs';
import {dispatchService} from '../../apps/platform-web/lib/fleet-dispatch-service.mjs';
import {localStore} from '../../apps/platform-web/lib/store.mjs';
import {provisionJournal,inspectExecution} from '../../packages/contracts/fleet-execution-guard.mjs';
import {specFrom,activate,installerRoutes,assertNative} from '../../services/selfhost-worker/installer-engine.mjs';
import {health,checkCapacity,containerName} from '../../services/selfhost-worker/docker.mjs';
import {verifyPwa} from '../../services/selfhost-worker/app-pwa-check.mjs';
const pause=ms=>new Promise(r=>setTimeout(r,ms));
export async function runtime3DockerSmoke({stage,manifestFile,root,network,image,origin,instance,routeDir,docker}){
 const host=new URL(origin).hostname,name='ailab-runtime3-gateway-'+randomBytes(4).toString('hex');
 const tls=join(root,'runtime3-tls');await mkdir(tls);const cert=join(tls,'cert.pem'),key=join(tls,'key.pem');
 const openssl=spawnSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-keyout',key,'-out',cert,'-subj','/CN='+host,'-addext','subjectAltName=DNS:'+host,'-addext','basicConstraints=critical,CA:TRUE','-days','1'],{encoding:'utf8',timeout:15000});assert.equal(openssl.status,0);
 const tlsRoute=join(routeDir,'runtime3-fixture-tls.yml');await writeFile(tlsRoute,JSON.stringify({tls:{certificates:[{certFile:'/fixture-tls/cert.pem',keyFile:'/fixture-tls/key.pem'}]}}));
 const ca=await readFile(cert);let gateway=false,s;
 try{
  docker(['run','-d','--rm','--name',name,'--network',network,'-p','127.0.0.1::443','-v',routeDir+':/routes:ro','-v',tls+':/fixture-tls:ro','traefik:v3.6','--providers.file.directory=/routes','--providers.file.watch=true','--entrypoints.web.address=:80','--entrypoints.websecure.address=:443','--certificatesresolvers.le.acme.email=fixture@example.invalid','--certificatesresolvers.le.acme.storage=/tmp/acme.json','--certificatesresolvers.le.acme.caserver=https://127.0.0.1:9/directory','--certificatesresolvers.le.acme.httpchallenge.entrypoint=web']);gateway=true;
  const port=Number(docker(['port',name,'443/tcp']).split(':').at(-1));assert.ok(port>0);
  const request=(path,method='GET')=>new Promise((resolve,reject)=>{
   const started=performance.now();const r=https.request({host:'127.0.0.1',port,servername:host,ca,rejectUnauthorized:true,path,method,headers:{Host:host,'Accept-Encoding':'identity'}},res=>{
    let text='',shellAt=null,dynamicAt=null;res.setEncoding('utf8');
    res.on('data',chunk=>{text+=chunk;if(text.length>2*1024*1024){r.destroy(Error('FIXTURE_RESPONSE_BOUND'));return;}if(shellAt===null&&text.includes('RUNTIME3-SHELL'))shellAt=performance.now()-started;if(dynamicAt===null&&/DYNAMIC:(?:<!-- -->)?[a-f0-9-]{36}/.test(text))dynamicAt=performance.now()-started;});
    res.on('end',()=>resolve({status:res.statusCode,headers:res.headers,text,shellAt,dynamicAt}));res.on('error',reject);
   });r.setTimeout(10000,()=>r.destroy(Error('FIXTURE_GATEWAY_TIMEOUT')));r.on('error',reject);r.end();
  });
  const routes=installerRoutes(origin,routeDir);
  const draft=JSON.parse(await readFile(manifestFile,'utf8')),manifest={...draft,runtimeDigest:image.split('@sha256:')[1]};
  const {privateKey,publicKey}=generateKeyPairSync('ed25519'),keyId='runtime3fixture';
  const policy={enableNativeV5:true,keys:[{id:keyId,publicKey:publicKey.export({type:'spki',format:'pem'}),appIds:[manifest.id]}],runtimes:{'ailab-node22-v1':image}};
  const pkg=join(root,'runtime3-fixture.npkg');await buildPackage({format:3,root:stage,manifest,keyId,privateKey:privateKey.export({type:'pkcs8',format:'pem'}),out:pkg});
  const info=await inspectPackage(pkg,policy);s=specFrom(info,policy);
  const inspect=()=>JSON.parse(docker(['inspect','--type','container',containerName(s)]))[0];
  const direct=()=> 'http://'+inspect().NetworkSettings.Networks[network].IPAddress+':3000';
  async function probe(spec,url,opt={}){
   if(url!==origin){await health(spec,direct(),{attempts:20});return;}
   for(let i=0;i<40;i++){try{const r=await request(spec.healthPath);if(opt.closed&&r.status===404)return;if(!opt.closed&&r.status===200&&JSON.parse(r.text).appId===spec.appId)return;}catch{}await pause(500);}throw Error('RUNTIME3_GATEWAY_HEALTH_FAILED');
  }
  const ctx={root,hostRoot:root,instance,origin,routes,probe,capacityCheck:async(spec,items)=>checkCapacity(spec,items,routeDir),pwaProbe:async(spec,url)=>{if(url!==origin){await verifyPwa(spec,direct());return;}const r=await request(spec.pwa.serviceWorker);assert.equal(r.status,200);assert.equal(r.headers['service-worker-allowed'],spec.basePath+'/');const m=await request(spec.pwa.manifest);assert.equal(m.status,200);assert.equal(JSON.parse(m.text).scope,spec.basePath+'/');}};
  // Real node-local runtime, actual signed requests and durable journal.
  // The control plane/transport is an in-process fixture on this runner.
  const nodeId=randomUUID(),node=generateKeyPairSync('ed25519'),controller=generateKeyPairSync('ed25519');
  const journal={directory:join(root,'fleet-journal'),nodeId,pinnedKey:controller.publicKey.export({type:'spki',format:'pem'})};
  await provisionJournal(journal);const store=localStore(join(root,'fleet-catalog.json')),now=Date.now();
  await store.transact(s=>{s.fleetNodes=[{id:nodeId,enabled:true,publicKey:node.publicKey.export({type:'spki',format:'der'}).toString('base64'),receivedAt:now,report:{nodeId,sentAt:now,arch:'x64',cpuCount:8,load1Milli:100,memoryAvailableMiB:4096,diskFreeMiB:30000}}];return {value:true}});
  const svc=dispatchService(store,{controllerPrivateKey:controller.privateKey}),artifactDigest=await shaFile(pkg),incoming=join(root,'fleet-incoming');await mkdir(incoming,{mode:0o700});
  await writeFile(join(incoming,artifactDigest+'.npkg'),await readFile(pkg),{mode:0o600});
  await svc.queueReviewed({appId:s.appId,nodeId,operation:'install',version:s.version,stateless:true,packageDigest:s.manifestDigest,artifactDigest,baselineDigest:null,resources:{cpuMilli:Math.round(s.cpu*1000),memoryMiB:s.memory,diskMiB:1024}},'fixture-admin');
  const runtime=nativeFleetRuntime({journal,policy,ctx,incoming}),agent=fleetAgent({journal,privateKey:node.privateKey,transport:svc.nodeRequest,runtime});
  const outcome=await agent.cycle();assert.equal(outcome.status,'RELEASED');assert.equal(outcome.result.observedDigest,s.manifestDigest);
  assertNative(inspect(),s,instance,root);
  assert.equal((await inspectExecution(journal)).active,null);assert.ok((await store.read()).dispatch.jobs[0].releasedAt);
  assert.equal((await agent.cycle()).status,'IDLE');
  console.log('PASS: guarded node-local signed NPKG3 install with actual Docker, TLS/PWA health and terminal acknowledgement; controller in-process.');
  const page=async(path)=>{const r=await request(s.basePath+path);assert.equal(r.status,200,path);return r;};
  const ppr=await page('');assert.match(ppr.text,/RUNTIME3-SHELL/);assert.match(ppr.text,/RUNTIME3-WAITING/);assert.ok(ppr.shellAt!==null&&ppr.dynamicAt!==null&&ppr.dynamicAt-ppr.shellAt>=1000,'PPR shell must arrive before dynamic boundary: '+JSON.stringify({shellAt:ppr.shellAt,dynamicAt:ppr.dynamicAt}));
  console.log('PASS: actual TLS Traefik route streams partial-prerender shell before dynamic content; delta '+Math.round(ppr.dynamicAt-ppr.shellAt)+' ms.');
  const cached=async()=>{const r=await page('/probe');const m=r.text.match(/CACHED:(?:<!-- -->)?([a-f0-9-]{36})/);assert.ok(m,'Cache Components marker');return m[1];};
  const before=await cached();assert.equal(await cached(),before,'use cache hit');
  const revalidated=await request(s.basePath+'/api/revalidate','POST');assert.equal(revalidated.status,200);
  let after=before;for(let i=0;i<20&&after===before;i++){await pause(200);after=await cached();}assert.notEqual(after,before,'Cache Components revalidateTag');assert.equal(await cached(),after,'recache after revalidation');
  console.log('PASS: Cache Components use cache/cacheLife/cacheTag, immediate tag invalidation and re-cache through real TLS gateway.');
  const c=inspect();assert.equal(c.State.OOMKilled,false);assert.equal(c.RestartCount,0);
  assert.equal(await activate(s,'uninstall',ctx),'REMOVED');s=undefined;
  console.log('PASS: signed NPKG3 Cache Components app installed and removed via actual non-root read-only runtime; no new production infrastructure.');
 }finally{
  if(s)try{console.error(docker(['logs','--tail','30',containerName(s)]));docker(['rm','-f',containerName(s)]);}catch{}
  if(gateway)try{docker(['rm','-f',name]);}catch{}
  await rm(tlsRoute,{force:true});await rm(tls,{recursive:true,force:true});
 }
}
