// Root-only disposable runner: real signed package, local registry, constrained Docker lifecycle.
import assert from 'node:assert/strict';
import {createReadStream} from 'node:fs';
import {Readable} from 'node:stream';
import {describeRelease} from '../../scripts/app-release.mjs';
import {downloadRelease} from '../../packages/contracts/marketplace-fetch.mjs';
import {checkReleaseBinding} from '../../packages/contracts/marketplace.mjs';
import {mkdtemp,mkdir,writeFile,readFile,rm,cp} from 'node:fs/promises';
import {join,resolve,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {tmpdir} from 'node:os';
import {spawnSync} from 'node:child_process';
import {generateKeyPairSync,randomBytes,randomUUID} from 'node:crypto';
import {runtime3DockerSmoke} from './runtime3-docker.mjs';
import {createRequire} from 'node:module';
import {buildPackage,inspectPackage,extractPackage} from '../../packages/contracts/npkg2.mjs';
import {specFrom,activate,installerRoutes,assertNative} from '../../services/selfhost-worker/installer-engine.mjs';
import {provisionConfiguration} from '../../services/selfhost-worker/app-config-manager.mjs';
import {rotateRuntimeConfiguration} from '../../services/selfhost-worker/app-config-rotation.mjs';
import {storagePaths} from '../../services/selfhost-worker/app-storage-manager.mjs';
import {createStorageSnapshot,restoreStorageSnapshot} from '../../services/selfhost-worker/app-storage-snapshot.mjs';
import {provisionStorage} from '../../scripts/provision-app-storage.mjs';
import {health,checkCapacity,containerName} from '../../services/selfhost-worker/docker.mjs';
import {verifyPwa} from '../../services/selfhost-worker/app-pwa-check.mjs';
import {switchRelease} from '../../services/selfhost-worker/release-engine.mjs';
import {provisionDatabase,DB_NETWORK} from '../../services/selfhost-worker/database-provisioner.mjs';
import {applyDatabaseSchema} from '../../services/selfhost-worker/app-db-migration.mjs';
import {createDatabaseSnapshot,restoreDatabaseSnapshot} from '../../services/selfhost-worker/app-db-snapshot.mjs';
const postgres=createRequire(new URL('../../services/selfhost-worker/package.json',import.meta.url))('postgres');
const [stage,manifestFile,runtime3Stage,runtime3Manifest]=process.argv.slice(2);if(process.getuid()!==0||!stage||!manifestFile)throw Error('DOCKER_FIXTURE_ROOT_REQUIRED');
const root=await mkdtemp(join(tmpdir(),'ailab-docker-ci-')),registry='ailab-registry-'+randomBytes(5).toString('hex'),network='next-platform-ingress',origin='https://fixture.example.com',instance='ci-fixture';
const repo=resolve(dirname(fileURLToPath(import.meta.url)),'../..');
const docker=(args,timeout=180000)=>{const r=spawnSync('docker',args,{encoding:'utf8',timeout});if(r.status!==0)throw Error('FIXTURE_DOCKER_FAILED '+args[0]+' '+(r.stderr||'').slice(-1000));return r.stdout.trim();};
let s,volume,createdNetwork=false,createdRegistry=false,createdDbNetwork=false,createdDb=false,admin;const dbName='ailab-app-db-'+randomBytes(5).toString('hex');
const pause=ms=>new Promise(r=>setTimeout(r,ms));
try{
 docker(['network','create',network]);createdNetwork=true;
 docker(['run','-d','--rm','--name',registry,'-p','127.0.0.1::5000','registry:2']);createdRegistry=true;
 const port=Number(docker(['port',registry,'5000/tcp']).split(':').at(-1));assert.ok(port>0);
 let ready=false;for(let i=0;i<30;i++){try{if((await fetch('http://127.0.0.1:'+port+'/v2/')).ok){ready=true;break;}}catch{}await pause(300);}assert.ok(ready);
 const baseTag='node:22.16.0-bookworm-slim';docker(['pull',baseTag]);
 const baseRef=JSON.parse(docker(['image','inspect',baseTag]))[0].RepoDigests[0];assert.match(baseRef,/@sha256:[a-f0-9]{64}$/);
 const ctxDir=join(root,'runtime-build');await mkdir(ctxDir);await cp(join(repo,'Dockerfile.runtime'),join(ctxDir,'Dockerfile'));
 const tag='localhost:'+port+'/ailab/runtime:fixture';
 docker(['build','--build-arg','NODE_BASE='+baseRef,'-t',tag,ctxDir],300000);docker(['push',tag],300000);
 const image=JSON.parse(docker(['image','inspect',tag]))[0].RepoDigests.find(x=>x.startsWith('localhost:'+port+'/ailab/runtime@sha256:'));assert.ok(image);
 docker(['pull',image]);const digest=image.split('@sha256:')[1];
 const draft=JSON.parse(await readFile(manifestFile,'utf8')),col=(name,type,nullable)=>({name,type,nullable});
 const first={revision:1,operations:[{kind:'createTable',table:'notes',columns:[col('id','integer',false),col('body','text',true)],primaryKey:'id'}]},second={revision:2,operations:[{kind:'addColumn',table:'notes',column:col('label','text',true)}]};
 const manifest={...draft,runtimeDigest:digest,stateless:false,database:'postgresql',dbSchema:{dataVersion:'fixture1',migrations:[first]},storage:{quotaMiB:128,cache:true,dataVersion:'fixture1'},configuration:[{name:'APP_MODE',required:true,secret:false}]};
 // This disposable CI network exposes PostgreSQL only on host loopback for the test executor.
 docker(['network','create',DB_NETWORK]);createdDbNetwork=true;
 const dbPassword=randomBytes(32).toString('hex');
 const dbRun=spawnSync('docker',['run','-d','--rm','--name',dbName,'--network',DB_NETWORK,'--network-alias','db','-e','POSTGRES_PASSWORD','-p','127.0.0.1::5432','postgres:16-bookworm'],{env:{...process.env,POSTGRES_PASSWORD:dbPassword},encoding:'utf8',timeout:180000});if(dbRun.status!==0)throw Error('FIXTURE_PG_START_FAILED');createdDb=true;
 const dbPort=Number(docker(['port',dbName,'5432/tcp']).split(':').at(-1));assert.ok(dbPort>0);
 const connect=url=>{const u=new URL(url);u.hostname='127.0.0.1';u.port=String(dbPort);return postgres(u.toString(),{max:1,prepare:false,connect_timeout:2,connection:{statement_timeout:15000,lock_timeout:5000}});};
 const adminUrl='postgresql://postgres:'+dbPassword+'@db:5432/postgres';admin=connect(adminUrl);
 let dbReady=false;for(let i=0;i<45;i++){try{await admin.unsafe('SELECT 1');dbReady=true;break;}catch{await pause(1000);}}assert.ok(dbReady,'postgres ready');
 await admin.unsafe('REVOKE CONNECT,TEMPORARY ON DATABASE postgres FROM PUBLIC');await admin.unsafe('REVOKE CONNECT,TEMPORARY ON DATABASE template1 FROM PUBLIC');
 await admin.end({timeout:2});admin=undefined;
 const adminFile=join(root,'db-admin-url');await writeFile(adminFile,adminUrl,{mode:0o600,flag:'wx'});
 const dbOptions={root,env:{NP_DATABASE_PROVISIONING:'true',NP_DB_ADMIN_URL_FILE:adminFile},connect,container:async()=>docker(['inspect','--format','{{.Id}}',dbName]),adminUrl:async()=>adminUrl};
 const {privateKey,publicKey}=generateKeyPairSync('ed25519'),keyId='fixture';
 const policy={keys:[{id:keyId,publicKey:publicKey.export({type:'spki',format:'pem'}),appIds:[manifest.id],allowConfiguration:true,allowStorage:true,allowDatabase:true,allowDbSchema:true,allowStatefulUpgrade:true}],runtimes:{'ailab-node22-v1':image}};
 const pkg=join(root,'fixture.npkg');await buildPackage({format:3,root:stage,manifest,keyId,privateKey:privateKey.export({type:'pkcs8',format:'pem'}),out:pkg});
 const info=await inspectPackage(pkg,policy);s=specFrom(info,policy);
 volume=(await provisionStorage(s,root)).volume;
 await provisionConfiguration(s,{APP_MODE:'fixture-docker'},root);
 await mkdir(join(root,'staging'));const prepared=join(root,'staging','job');await extractPackage(pkg,info,prepared);
 const routeDir=join(root,'routes');await mkdir(routeDir);const routes=installerRoutes(origin,routeDir);
 const inspect=()=>JSON.parse(docker(['inspect','--type','container',containerName(s)]))[0];
 const direct=()=>{const ip=inspect().NetworkSettings.Networks[network].IPAddress;assert.ok(ip);return 'http://'+ip+':3000';};
 const probe=async(spec,url,opt={})=>{
  if(url===origin){assert.equal(await routes.exists(spec),!opt.closed);if(opt.closed){const r=spawnSync('docker',['inspect','--type','container',containerName(spec)],{encoding:'utf8'});if(r.status===0)assert.equal(JSON.parse(r.stdout)[0].State.Running,false);return;}}
  await health(spec,direct(),{attempts:20});
 };
 const ctx={root,hostRoot:root,origin,instance,prepared,routes,probe,pwaProbe:async spec=>verifyPwa(spec,direct()),capacityCheck:async(spec,items)=>checkCapacity(spec,items,routeDir),provision:(spec,opts)=>provisionDatabase(spec,{...dbOptions,...opts}),migrate:spec=>applyDatabaseSchema(spec,dbOptions)};
 assert.equal(await activate(s,'install',ctx),'RUNNING');const c=assertNative(inspect(),s,instance,root);
 assert.equal(c.HostConfig.ReadonlyRootfs,true);assert.ok(c.HostConfig.CapDrop.includes('ALL'));assert.equal(c.Config.User,'1000:1000');assert.ok(!c.Config.Env.some(x=>x.startsWith('APP_MODE=')||x.startsWith('DATABASE_URL=')));
 const get=async(path,opts={})=>{const r=await fetch(direct()+s.basePath+path,{...opts,signal:AbortSignal.timeout(5000)});assert.equal(r.status,200,path);return r;};
 assert.deepEqual(await (await get('/runtime-check/api')).json(),{mode:'fixture-docker'});
 assert.deepEqual(await (await get('/runtime-check/isolation')).json(),{uid:1000,codeReadonly:true});
 const dbSet=async value=>get('/runtime-check/database',{method:'POST',headers:{'Content-Type':'text/plain'},body:value});
 await dbSet('db-persisted');assert.equal(await (await get('/runtime-check/database')).text(),'db-persisted');
 const set=async value=>get('/runtime-check/data',{method:'POST',headers:{'Content-Type':'text/plain'},body:value});
 await set('persisted');assert.equal(await (await get('/runtime-check/data')).text(),'persisted');
 assert.equal(await activate(s,'stop',ctx),'STOPPED');const snap=await createStorageSnapshot(s,randomUUID(),root);assert.ok(snap.bytes>0);
 assert.equal(await activate(s,'start',ctx),'RUNNING');assert.equal(await (await get('/runtime-check/data')).text(),'persisted');
 await set('changed');await activate(s,'stop',ctx);await restoreStorageSnapshot(s,snap.id,root);await activate(s,'start',ctx);
 assert.equal(await (await get('/runtime-check/data')).text(),'persisted');
 const rotated=await rotateRuntimeConfiguration(s,{APP_MODE:'rotated-docker'},'RUNNING',{ctx});assert.equal(rotated.restored,false);
 assert.deepEqual(await (await get('/runtime-check/api')).json(),{mode:'rotated-docker'});
 const isr=await get('/runtime-check/isr/docker');assert.match(await isr.text(),/ISR:/);
 const imageResponse=await get('/_next/image?url=%2Fapps%2Fnotes%2Fruntime-icon-192.png&w=128&q=75');assert.match(imageResponse.headers.get('content-type')||'',/^image\//);
 // Real mixed database/filesystem release replacement and explicit state rollback.
 const initial=s;
 async function packageVersion(version,mode,migrations){
  const m={...manifest,version,dbSchema:{dataVersion:'fixture1',migrations}};
  const path=join(root,version+'.npkg');await buildPackage({format:3,root:stage,manifest:m,keyId,privateKey:privateKey.export({type:'pkcs8',format:'pem'}),out:path});
  const i=await inspectPackage(path,policy),spec=specFrom(i,policy);await provisionConfiguration(spec,{APP_MODE:mode},root);
  return {path,info:i,spec};
 }
 const staged=async artifact=>{const target=join(root,'staging',randomUUID());await extractPackage(artifact.path,artifact.info,target);return target;};
 const previous={path:pkg,info,spec:initial},next=await packageVersion('1.3.1','fixture-upgraded',[first,second]);
 const marketDescriptor=await describeRelease({packageFile:next.path,repository:'fixture/notes',policy});
 const online=join(root,'online.npkg');await downloadRelease(marketDescriptor,online,{diskRoot:root,fetcher:async url=>{assert.equal(url,'https://github.com/fixture/notes/releases/download/v1.3.1/1.3.1.npkg');return new Response(Readable.toWeb(createReadStream(next.path)),{headers:{'Content-Length':String(marketDescriptor.size)}})}});
 next.path=online;next.info=await inspectPackage(online,policy);checkReleaseBinding(marketDescriptor,next.info);
 const dbSwitch={ctx,snapshotDatabase:(spec,id)=>createDatabaseSnapshot(spec,id,dbOptions),restoreDatabase:(spec,id)=>restoreDatabaseSnapshot(spec,id,dbOptions)};
 const switched=await switchRelease(initial,next.spec,{...dbSwitch,oldPrepared:await staged(previous),newPrepared:await staged(next)});assert.equal(switched.restored,false);s=next.spec;
 assert.equal(await (await get('/runtime-check/database')).text(),'db-persisted');assert.equal(await (await get('/runtime-check/data')).text(),'persisted');
 await dbSet('after-upgrade');await set('after-upgrade');
 const bad=await packageVersion('1.3.2','fixture-unhealthy',[first,second]);
 const failed=await switchRelease(s,bad.spec,{...dbSwitch,oldPrepared:await staged(next),newPrepared:await staged(bad)});assert.equal(failed.restored,true);assert.equal(await (await get('/runtime-check/database')).text(),'after-upgrade');assert.equal(await (await get('/runtime-check/data')).text(),'after-upgrade');
 const rolled=await switchRelease(s,initial,{...dbSwitch,operation:'rollback-data',rollbackState:switched,oldPrepared:await staged(next),newPrepared:await staged(previous)});assert.equal(rolled.restored,false);s=initial;
 assert.equal(await (await get('/runtime-check/database')).text(),'db-persisted');assert.equal(await (await get('/runtime-check/data')).text(),'persisted');
 console.log('PASS: real combined PostgreSQL + filesystem upgrade, failed-health rollback, explicit version-and-state rollback.');
 console.log('PASS: marketplace streamed signed release through actual native update and rollback; simulated GitHub HTTP transport.');
 // Persist a real cgroup sample from the running native app for the automated release budget gate.
 const runtimeContainer=inspect(),stats=JSON.parse(docker(['stats','--no-stream','--format','{{json .}}',containerName(s)]));
 const performance={format:1,scope:'per-application Docker cgroup sample; not a whole-host capacity certification',sampledAt:new Date().toISOString(),image:s.image,container:{memoryLimitBytes:runtimeContainer.HostConfig.Memory,nanoCpus:runtimeContainer.HostConfig.NanoCpus,oomKilled:runtimeContainer.State.OOMKilled===true,restartCount:runtimeContainer.RestartCount||0},stats};
 assert.ok(performance.container.memoryLimitBytes>0&&performance.container.memoryLimitBytes<=2*1024**3);
 assert.ok(performance.container.nanoCpus>0&&!performance.container.oomKilled&&performance.container.restartCount===0);
 if(process.env.AILAB_PERFORMANCE_REPORT)await writeFile(process.env.AILAB_PERFORMANCE_REPORT,JSON.stringify(performance,null,2)+'\n',{flag:'w'});
 console.log('PASS: bounded per-app cgroup resource sample; memory and CPU limits enforced without OOM or restart.');

 // Public route closure is verified via the actual route file; no live Traefik/TLS is claimed.
 const removalCtx={...ctx,probe:async(spec,url,opt={})=>{if(opt.closed){assert.equal(await routes.exists(spec),false);return;}return probe(spec,url,opt);}};
 assert.equal(await activate(s,'uninstall',{...removalCtx,preserveDatabase:true}),'REMOVED');assert.equal(await readFile(join(storagePaths(s,root).data,'fixture.txt'),'utf8'),'persisted');
 console.log('PASS: actual shared runtime build, local digest registry, signed V5 package, real non-root read-only Docker, config injection/rotation, storage quota mount, persistence and verified backup/restore, ISR and image cache endpoints.');
 if(runtime3Stage&&runtime3Manifest)await runtime3DockerSmoke({stage:runtime3Stage,manifestFile:runtime3Manifest,root,network,image,origin,instance,routeDir,docker});else throw Error('RUNTIME3_FIXTURE_REQUIRED');
}catch(e){if(s)try{console.error(docker(['logs','--tail','40',containerName(s)]));}catch{}throw e;}
finally{
 if(s)try{docker(['rm','-f',containerName(s)]);}catch{}
 if(volume)try{spawnSync('umount',[volume],{stdio:'ignore',timeout:30000});}catch{}
 await admin?.end({timeout:2}).catch(()=>{});
 if(createdDb)try{docker(['rm','-f',dbName]);}catch{}
 if(createdDbNetwork)try{docker(['network','rm',DB_NETWORK]);}catch{}
 if(createdNetwork)try{docker(['network','rm',network]);}catch{}
 if(createdRegistry)try{docker(['rm','-f',registry]);}catch{}
 // Refuse recursive cleanup if the dedicated filesystem is still mounted.
 if(volume&&spawnSync('mountpoint',['-q',volume]).status===0)throw Error('FIXTURE_MOUNT_RECONCILIATION_REQUIRED');
 await rm(root,{recursive:true,force:true});
}
