// Ephemeral GitHub runner only. No production connection, no stored credentials.
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {createRequire} from 'node:module';
import {databaseCommands,databaseIdentity} from '../../services/selfhost-worker/database-provisioner.mjs';
import {applyDatabaseSchema} from '../../services/selfhost-worker/app-db-migration.mjs';
const require=createRequire(new URL('../../services/selfhost-worker/package.json',import.meta.url));
const postgres=require('postgres');
const name='ailab-db-ci-'+randomBytes(6).toString('hex'),password=randomBytes(32).toString('hex');
const docker=(args,env={})=>{const p=spawnSync('docker',args,{env:{...process.env,...env},encoding:'utf8',timeout:180000});if(p.status!==0)throw Error('FIXTURE_DOCKER_FAILED: '+args[0]);return p.stdout.trim();};
const wait=ms=>new Promise(r=>setTimeout(r,ms));
let admin,app;
try{
 docker(['run','-d','--rm','--name',name,'-e','POSTGRES_PASSWORD','-p','127.0.0.1::5432','postgres:16-bookworm'],{POSTGRES_PASSWORD:password});
 const endpoint=docker(['port',name,'5432/tcp']),port=Number(endpoint.split(':').at(-1));assert.ok(port>0);
 const url=(role,pw,db)=>'postgresql://'+role+':'+pw+'@127.0.0.1:'+port+'/'+db;
 const opts={max:1,prepare:false,connect_timeout:2,connection:{statement_timeout:15000,lock_timeout:5000}};
 admin=postgres(url('postgres',password,'postgres'),opts);
 let ready=false;for(let i=0;i<45;i++){try{await admin.unsafe('SELECT 1');ready=true;break;}catch{await wait(1000);}}assert.ok(ready,'postgres ready');
 await admin.unsafe('REVOKE CONNECT, TEMPORARY ON DATABASE postgres FROM PUBLIC');
 await admin.unsafe('REVOKE CONNECT, TEMPORARY ON DATABASE template1 FROM PUBLIC');
 const id='com.test.runtime',pw=randomBytes(32).toString('hex'),{role,database,commands}=databaseCommands(id,pw);
 for(const q of commands)await admin.unsafe(q);
 const other=databaseCommands('com.test.other',randomBytes(32).toString('hex'));
 for(const q of other.commands)await admin.unsafe(q);
 const target=url(role,pw,database);
 const col=(name,type,nullable)=>({name,type,nullable});
 const first={revision:1,operations:[{kind:'createTable',table:'notes',columns:[col('id','integer',false),col('body','text',true)],primaryKey:'id'}]};
 const second={revision:2,operations:[{kind:'addColumn',table:'notes',column:col('label','text',true)}]};
 const base={appId:id,database:'postgresql'},options={env:{NP_DATABASE_PROVISIONING:'true'},credential:async()=>target,connect:u=>postgres(u,opts)};
 const run=migrations=>applyDatabaseSchema({...base,dbSchema:{migrations}},options);
 assert.deepEqual(await run([first]),{revision:1,applied:1});
 app=postgres(target,opts);await app.unsafe("INSERT INTO public.notes(id,body) VALUES (1,'fixture')");
 assert.deepEqual(await run([first,second]),{revision:2,applied:1});
 assert.deepEqual(await run([first,second]),{revision:2,applied:0});
 const [row]=await app.unsafe('SELECT body,label FROM public.notes WHERE id=1');assert.deepEqual({...row},{body:'fixture',label:null});
 const invalid={revision:3,operations:[{kind:'addColumn',table:'notes',column:col('temporary','text',true)},{kind:'addColumn',table:'missing',column:col('invalid','text',true)}]};
 await assert.rejects(run([first,second,invalid]),/MIGRATION_FAILED/);
 const cols=await app.unsafe("SELECT column_name FROM information_schema.columns WHERE table_schema='public' AND table_name='notes'");
 assert.ok(!cols.some(x=>x.column_name==='temporary'));
 const hist=await app.unsafe('SELECT revision FROM public.ailab_schema_history ORDER BY revision');assert.deepEqual(hist.map(x=>x.revision),[1,2]);
 const cross=postgres(url(role,pw,other.database),opts);try{await assert.rejects(cross.unsafe('SELECT 1'));}finally{await cross.end({timeout:2});}
 console.log('PASS: real PostgreSQL 16 scoped role, cross-database isolation, additive migration, preserved row, idempotent ledger and transaction rollback.');
}finally{await app?.end({timeout:2});await admin?.end({timeout:2});try{docker(['rm','-f',name]);}catch{}}
