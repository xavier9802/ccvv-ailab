// V6 agent recovery primitive. Local trusted directory; no remote execution.
import {open,mkdir,lstat,readFile,link,unlink} from 'node:fs/promises';
import {join,isAbsolute} from 'node:path';
import {randomUUID} from 'node:crypto';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const digest=/^[0-9a-f]{64}$/;
const fail=c=>{throw Error(c)};
function identity(t){
 if(!t||typeof t!=='object'||Object.keys(t).sort().join(',')!=='artifactSha256,fence,nodeId,taskId'||typeof t.taskId!=='string'||typeof t.nodeId!=='string'||typeof t.artifactSha256!=='string'||!uuid.test(t.taskId)||!uuid.test(t.nodeId)||!digest.test(t.artifactSha256)||!Number.isSafeInteger(t.fence)||t.fence<1)fail('JOURNAL_IDENTITY_INVALID');
 return {taskId:t.taskId,nodeId:t.nodeId,fence:t.fence,artifactSha256:t.artifactSha256};
}
async function syncDir(dir){const h=await open(dir,'r');try{await h.sync()}finally{await h.close()}}
async function checkDir(dir){
 if(typeof dir!=='string'||!isAbsolute(dir))fail('JOURNAL_DIRECTORY_INVALID');
 // Parent must be provisioned by the node administrator and not writable by applications.
 let created=false;try{await mkdir(dir,{mode:0o700});created=true}catch(e){if(e.code!=='EEXIST')throw e}
 const s=await lstat(dir);
 if(!s.isDirectory()||s.isSymbolicLink()||(s.mode&0o077)||(process.getuid&&s.uid!==process.getuid()))fail('JOURNAL_DIRECTORY_UNSAFE');
 if(created)await syncDir(join(dir,'..'));
}
async function load(path){
 let s;try{s=await lstat(path)}catch(e){if(e.code==='ENOENT')return null;throw e}
 if(!s.isFile()||s.isSymbolicLink()||s.size>4096||(s.mode&0o077)||(process.getuid&&s.uid!==process.getuid()))fail('JOURNAL_RECORD_UNSAFE');
 try{return JSON.parse(await readFile(path,'utf8'))}catch{fail('JOURNAL_RECONCILIATION_REQUIRED')}
}
function match(record,t){if(!record||JSON.stringify(record.identity)!==JSON.stringify(t))fail('JOURNAL_IDENTITY_CONFLICT')}
async function publish(dir,path,record){
 // Atomic no-overwrite publication, fsync file and directory before granting permission.
 const tmp=join(dir,'.pending-'+randomUUID());
 const h=await open(tmp,'wx',0o600);
 try{try{await h.writeFile(JSON.stringify(record));await h.sync()}finally{await h.close()}
  try{await link(tmp,path)}catch(e){if(e.code==='EEXIST')return false;throw e}
  await syncDir(dir);return true;
 }finally{await unlink(tmp).catch(()=>{})}
}
export async function openExecutionJournal(dir){
 await checkDir(dir);
 const paths=t=>({start:join(dir,t.taskId+'.started.json'),end:join(dir,t.taskId+'.result.json')});
 async function inspect(input){
  const t=identity(input),p=paths(t),start=await load(p.start),end=await load(p.end);
  if(!start){if(end)fail('JOURNAL_RECONCILIATION_REQUIRED');return {state:'not-started'}}
  match(start,t);if(start.state!=='started')fail('JOURNAL_RECONCILIATION_REQUIRED');
  if(!end)return {state:'reconciliation-required'};
  match(end,t);if(!['succeeded','failed'].includes(end.state))fail('JOURNAL_RECONCILIATION_REQUIRED');
  return {state:end.state};
 }
 async function begin(input){
  const t=identity(input),p=paths(t);
  const before=await inspect(t);if(before.state!=='not-started')return {...before,mayExecute:false};
  if(!await publish(dir,p.start,{identity:t,state:'started'}))return {...await inspect(t),mayExecute:false};
  return {state:'started',mayExecute:true};
 }
 async function finish(input,state){
  const t=identity(input),p=paths(t);
  if(!['succeeded','failed'].includes(state))fail('JOURNAL_RESULT_INVALID');
  const current=await inspect(t);
  if(current.state===state){await syncDir(dir);return current;}
  if(current.state!=='reconciliation-required')fail('JOURNAL_RESULT_CONFLICT');
  if(!await publish(dir,p.end,{identity:t,state})){
   const existing=await inspect(t);if(existing.state!==state)fail('JOURNAL_RESULT_CONFLICT');await syncDir(dir);
  }
  return {state};
 }
 return {inspect,begin,finish};
}
