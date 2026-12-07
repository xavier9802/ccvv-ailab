import {test} from 'node:test';import assert from 'node:assert/strict';
import {databaseSchema,migrationStatements} from '../../packages/contracts/app-db-schema.mjs';
import {planMigrations,migrationDigest,applyDatabaseSchema} from '../../services/selfhost-worker/app-db-migration.mjs';
import {databaseIdentity} from '../../services/selfhost-worker/database-provisioner.mjs';
import {compatibleReplacement,switchRelease} from '../../services/selfhost-worker/release-engine.mjs';
const first={revision:1,operations:[{kind:'createTable',table:'notes',columns:[{name:'id',type:'uuid',nullable:false},{name:'body',type:'text',nullable:true}],primaryKey:'id'}]};
const second={revision:2,operations:[{kind:'addColumn',table:'notes',column:{name:'label',type:'text',nullable:true}}]};
const profile=databaseSchema({migrations:[first,second]});
test('migration is signed, additive and bounded; no arbitrary SQL',()=>{
 assert.deepEqual(migrationStatements(first),['CREATE TABLE public."notes" ("id" uuid NOT NULL, "body" text, PRIMARY KEY ("id"))']);
 assert.deepEqual(migrationStatements(second),['ALTER TABLE public."notes" ADD COLUMN "label" text']);
 for(const bad of [{...first,operations:[{kind:'raw',sql:'DROP DATABASE platform'}]},{...first,operations:[{...first.operations[0],table:'ailab_schema_history'}]},{...second,revision:1,operations:[{...second.operations[0],column:{name:'label',type:'text',nullable:false}}]}])assert.throws(()=>databaseSchema({migrations:[bad]}),/SCHEMA_INVALID/);
 assert.deepEqual(planMigrations(profile,[{revision:1,digest:migrationDigest(profile.migrations[0])}]),[profile.migrations[1]]);
 assert.throws(()=>planMigrations(profile,[{revision:1,digest:'wrong'}]),/HISTORY_MISMATCH/);
});
test('schema migration uses scoped role and transactional executor',async()=>{
 const appId='com.test.notes',{database,role}=databaseIdentity(appId),events=[];
 const tx={unsafe:async q=>{events.push(q);return []}};
 const sql={unsafe:async q=>q.includes('current_database() AS db')?[{db:database,usr:role}]:[],begin:async fn=>{events.push('begin');const result=await fn(tx);events.push('commit');return result;},end:async()=>{}};
 const result=await applyDatabaseSchema({appId,database:'postgresql',dbSchema:profile},{env:{NP_DATABASE_PROVISIONING:'true'},credential:async()=> 'fixture',connect:()=>sql});
 assert.deepEqual(result,{revision:2,applied:2});assert.equal(events.filter(x=>x.startsWith('INSERT INTO')).length,2);assert.equal(events.at(-1),'commit');
 await assert.rejects(applyDatabaseSchema({appId,database:'postgresql',dbSchema:profile},{env:{}}),/SCHEMA_DISABLED/);
});

test('database replacement accepts only signed append-only revisions and same-state rollback',()=>{
 const a={appId:'com.test.notes',slug:'notes',basePath:'/apps/notes',kind:'native',version:'1.0.0',database:'postgresql',dbSchema:{dataVersion:'v1',migrations:[first]}};
 const b={...a,version:'1.1.0',dbSchema:{dataVersion:'v1',migrations:[first,second]}};
 assert.equal(compatibleReplacement(a,b,'upgrade'),true);
 assert.throws(()=>compatibleReplacement(b,a,'rollback'),/SCHEMA_REPLACEMENT_UNSUPPORTED/);
 assert.throws(()=>compatibleReplacement(a,{...b,dbSchema:{...b.dbSchema,dataVersion:'v2'}},'upgrade'),/DATABASE_UPGRADE_UNSUPPORTED/);
 assert.equal(compatibleReplacement(b,{...b,version:'1.0.1'},'rollback'),true);
});
test('failed database replacement restores snapshot before starting old release',async()=>{
 const a={appId:'com.test.notes',slug:'notes',basePath:'/apps/notes',kind:'native',version:'1.0.0',database:'postgresql',dbSchema:{dataVersion:'v1',migrations:[first]}};
 const b={...a,version:'1.1.0',dbSchema:{dataVersion:'v1',migrations:[first,second]}};
 const events=[];
 const r=await switchRelease(a,b,{ctx:{},snapshotDatabase:async()=>{events.push('db-snapshot');return {id:'fixture',bytes:1};},restoreDatabase:async()=>events.push('db-restore'),execute:async(s,op,c)=>{events.push(op+':'+s.version);if(op==='uninstall'||op==='install')assert.equal(c.preserveDatabase,true);if(s===b)throw Error('MIGRATION_FAILED');}});
 assert.equal(r.restored,true);assert.deepEqual(events,['stop:1.0.0','db-snapshot','uninstall:1.0.0','install:1.1.0','db-restore','install:1.0.0']);
});

test('explicit state rollback verifies target snapshot before stopping and restores target schema',async()=>{
 const a={appId:'com.test.notes',slug:'notes',basePath:'/apps/notes',kind:'native',version:'1.0.0',database:'postgresql',dbSchema:{dataVersion:'v1',migrations:[first]}};
 const b={...a,version:'1.1.0',dbSchema:{dataVersion:'v1',migrations:[first,second]}};
 assert.equal(compatibleReplacement(b,a,'rollback-data'),true);
 const events=[],ctx={};
 await assert.rejects(switchRelease(b,a,{ctx,operation:'rollback-data',execute:async()=>events.push('execute')}),/PREVIOUS_DATABASE_SNAPSHOT_REQUIRED/);
 assert.deepEqual(events,[]);
 const result=await switchRelease(b,a,{ctx,operation:'rollback-data',rollbackState:{dbSnapshot:{id:'target'}},verifyDbSnapshot:async(s,id)=>events.push('verify:'+s.version+':'+id),snapshotDatabase:async()=>({id:'current',bytes:2}),restoreDatabase:async(s,id)=>events.push('restore:'+s.version+':'+id),execute:async(s,op)=>events.push(op+':'+s.version)});
 assert.equal(result.restored,false);assert.deepEqual(events,['verify:1.0.0:target','stop:1.1.0','uninstall:1.1.0','restore:1.0.0:target','install:1.0.0']);
});
