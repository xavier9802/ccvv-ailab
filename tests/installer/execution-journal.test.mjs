import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,writeFile,mkdir,symlink,chmod} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {openExecutionJournal} from '../../scripts/lib/execution-journal.mjs';
async function fixture(t){
 const root=await mkdtemp(join(tmpdir(),'ailab-journal-'));
 t.after(()=>rm(root,{recursive:true,force:true}));
 const dir=join(root,'journal'),j=await openExecutionJournal(dir);
 return {root,dir,j,task:{taskId:randomUUID(),nodeId:randomUUID(),fence:1,artifactSha256:'a'.repeat(64)}};
}
test('concurrent starts grant execution only once across independent journal instances',async t=>{
 const {dir,j,task}=await fixture(t);
 const journals=await Promise.all(Array.from({length:8},()=>openExecutionJournal(dir)));
 const results=await Promise.all(journals.map(x=>x.begin(task)));
 assert.equal(results.filter(x=>x.mayExecute).length,1);
 assert.deepEqual(await j.inspect(task),{state:'reconciliation-required'});
});
test('restart after durable start cannot execute again',async t=>{
 const {dir,j,task}=await fixture(t);
 assert.equal((await j.begin(task)).mayExecute,true);
 const reopened=await openExecutionJournal(dir);
 assert.deepEqual(await reopened.begin(task),{state:'reconciliation-required',mayExecute:false});
});
test('terminal result is replayable but not overwritable',async t=>{
 const {dir,j,task}=await fixture(t);
 await j.begin(task);await j.finish(task,'succeeded');
 const reopened=await openExecutionJournal(dir);
 assert.deepEqual(await reopened.begin(task),{state:'succeeded',mayExecute:false});
 assert.deepEqual(await reopened.finish(task,'succeeded'),{state:'succeeded'});
 await assert.rejects(reopened.finish(task,'failed'),/RESULT_CONFLICT/);
});
test('failure does not authorize another execution',async t=>{
 const {j,task}=await fixture(t);await j.begin(task);await j.finish(task,'failed');
 assert.deepEqual(await j.begin(task),{state:'failed',mayExecute:false});
});
test('identity is bound to node, fence and artifact',async t=>{
 const {j,task}=await fixture(t);await j.begin(task);
 for(const change of [{nodeId:randomUUID()},{fence:2},{artifactSha256:'b'.repeat(64)}]){
  await assert.rejects(j.begin({...task,...change}),/IDENTITY_CONFLICT/);
 }
 await assert.rejects(j.begin({...task,taskId:['invalid']}),/IDENTITY_INVALID/);
 await assert.rejects(j.finish({...task,taskId:randomUUID()},'succeeded'),/RESULT_CONFLICT/);
});
test('corrupt start and orphan result both fail closed',async t=>{
 const {dir,j,task}=await fixture(t);
 await writeFile(join(dir,task.taskId+'.started.json'),'{',{mode:0o600});
 await assert.rejects(j.begin(task),/RECONCILIATION_REQUIRED/);
 const other={...task,taskId:randomUUID()};
 await writeFile(join(dir,other.taskId+'.result.json'),JSON.stringify({identity:other,state:'succeeded'}),{mode:0o600});
 await assert.rejects(j.begin(other),/RECONCILIATION_REQUIRED/);
});
test('unsafe directory and symlink records rejected',async t=>{
 const {root,dir,j,task}=await fixture(t);
 const unsafe=join(root,'unsafe');await mkdir(unsafe,{mode:0o755});await chmod(unsafe,0o755);
 await assert.rejects(openExecutionJournal(unsafe),/DIRECTORY_UNSAFE/);
 const alias=join(root,'alias');await symlink(dir,alias);
 await assert.rejects(openExecutionJournal(alias),/DIRECTORY_UNSAFE/);
 await symlink(join(root,'missing'),join(dir,task.taskId+'.started.json'));
 await assert.rejects(j.begin(task),/RECORD_UNSAFE/);
});
