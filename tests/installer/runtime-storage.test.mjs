import {test} from 'node:test';
import assert from 'node:assert/strict';
import {storageSchema} from '../../packages/contracts/app-storage.mjs';
import {storagePaths,validateStorageEvidence} from '../../services/selfhost-worker/app-storage-manager.mjs';
import {nativeArgs,specFrom} from '../../services/selfhost-worker/installer-engine.mjs';
import {switchRelease,compatibleReplacement} from '../../services/selfhost-worker/release-engine.mjs';
const profile={quotaMiB:128,cache:true};
const dir=(uid,gid,dev)=>({directory:true,uid,gid,dev,mode:0o700});
const e={parent:dir(0,0,1),volume:dir(0,0,2),data:dir(1000,1000,2),cache:dir(1000,1000,2),filesystem:{type:0xef53,bytes:100*1024**2}};
const m={id:'com.test.app',slug:'app',version:'1.0.0',name:'App',description:'Fixture',kind:'native',basePath:'/apps/app',platform:'0.4.x',runtime:'ailab-node22-v1',runtimeDigest:'a'.repeat(64),arch:'linux/amd64',memoryMiB:256,cpu:0.3,stateless:true,storage:profile};
const policy={keys:[{id:'test',allowStorage:true}],runtimes:{'ailab-node22-v1':'registry.example/ailab/runtime@sha256:'+m.runtimeDigest}};
test('storage demands a dedicated bounded persistent filesystem',()=>{
 assert.deepEqual(storageSchema(profile),profile);assert.equal(validateStorageEvidence(profile,e),true);
 for(const x of [{...profile,quotaMiB:0},{...profile,path:'/etc'},{...profile,cache:'yes'}])assert.throws(()=>storageSchema(x),/SCHEMA_INVALID/);
 for(const x of [{...e,volume:dir(0,0,1)},{...e,otherDevices:[2]},{...e,data:dir(1000,1000,3)},{...e,filesystem:{type:0x01021994,bytes:100*1024**2}},{...e,filesystem:{type:0xef53,bytes:129*1024**2}}])assert.throws(()=>validateStorageEvidence(profile,x),/APP_STORAGE_/);
});
test('storage mounts are fixed, scoped and publisher-gated',()=>{
 const info={index:{format:3,manifest:m},packageDigest:'a'.repeat(64),keyId:'test'};
 assert.throws(()=>specFrom(info,{...policy,keys:[{id:'test'}]}),/PUBLISHER_NOT_APPROVED/);
 const s=specFrom(info,policy),p=storagePaths(s,'/opt/ailab'),args=nativeArgs(s,'instance','/opt/ailab');
 assert.ok(args.includes('type=bind,src='+p.data+',dst=/data,bind-recursive=disabled'));
 assert.ok(args.includes('type=bind,src='+p.cache+',dst=/app/.next/cache,bind-recursive=disabled'));
 assert.ok(args.includes('APP_DATA_DIR=/data'));assert.ok(args.includes('--read-only'));
 assert.ok(!args.some(a=>a.startsWith('/app/.next/cache:rw')));
 assert.notEqual(p.data,storagePaths({...s,appId:'com.test.other'},'/opt/ailab').data);
 assert.throws(()=>compatibleReplacement(s,{...s,version:'1.1.0'},'upgrade'),/STORAGE_UPGRADE_UNSUPPORTED/);
});
test('configured upgrade preflights both release files before touching old app',async()=>{
 const s={appId:m.id,slug:m.slug,basePath:m.basePath,kind:'native',version:'1.0.0',configuration:[{name:'APP_MODE',required:true,secret:false}]},next={...s,version:'1.1.0'};
 let events=[];
 await assert.rejects(switchRelease(s,next,{ctx:{progress:async x=>events.push(x)},verifyConfiguration:async x=>{events.push('config:'+x.version);if(x===next)throw Error('APP_CONFIG_NOT_PROVISIONED')},execute:async()=>events.push('execute')}),/NOT_PROVISIONED/);
 assert.deepEqual(events,['config:1.0.0','config:1.1.0']);
 events=[];const result=await switchRelease(s,next,{ctx:{},verifyConfiguration:async x=>events.push('config:'+x.version),execute:async(x,op)=>events.push(op+':'+x.version)});
 assert.equal(result.restored,false);assert.deepEqual(events,['config:1.0.0','config:1.1.0','uninstall:1.0.0','install:1.1.0']);
});

test('storage release switching requires exact signed compatibility and snapshots stopped data',async()=>{
 const s={appId:m.id,slug:m.slug,basePath:m.basePath,kind:'native',version:'1.0.0',storage:{...profile,dataVersion:'v1'}},n={...s,version:'1.1.0'};
 assert.throws(()=>compatibleReplacement(s,{...n,storage:{...n.storage,dataVersion:'v2'}},'upgrade'),/STORAGE_UPGRADE_UNSUPPORTED/);
 assert.equal(compatibleReplacement(s,n,'upgrade'),true);
 let events=[];
 const ctx={root:'/installer',progress:async x=>events.push(x)};
 const result=await switchRelease(s,n,{ctx,verifyStorage:async()=>{},snapshotStorage:async()=>{events.push('snapshot');return {id:'fixture',bytes:1}},restoreStorage:async()=>events.push('restore-data'),execute:async(x,op,c)=>{events.push(op+':'+x.version);if(x===n){await c.progress('PUBLISH_ARTIFACT');throw Error('NEW_HEALTH_FAILED');}},cleanup:async()=>events.push('cleanup')});
 assert.equal(result.restored,true);
 assert.ok(events.indexOf('stop:1.0.0')<events.indexOf('snapshot'));
 assert.ok(events.indexOf('snapshot')<events.indexOf('uninstall:1.0.0'));
 assert.ok(events.indexOf('cleanup')<events.indexOf('restore-data'));
 assert.ok(events.indexOf('restore-data')<events.indexOf('install:1.0.0'));
 events=[];const failed=await switchRelease(s,n,{ctx,verifyStorage:async()=>{},snapshotStorage:async()=>{throw Error('NO_SPACE')},execute:async(x,op)=>events.push(op+':'+x.version)});
 assert.equal(failed.restored,true);assert.ok(events.includes('start:1.0.0'));assert.ok(!events.includes('uninstall:1.0.0'));
});
