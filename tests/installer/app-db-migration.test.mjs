import {test} from 'node:test';import assert from 'node:assert/strict';
import {databaseSchema,migrationStatements} from '../../packages/contracts/app-db-schema.mjs';
import {planMigrations,migrationDigest,applyDatabaseSchema} from '../../services/selfhost-worker/app-db-migration.mjs';
import {databaseIdentity} from '../../services/selfhost-worker/database-provisioner.mjs';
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
