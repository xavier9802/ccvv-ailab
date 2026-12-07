// Offline app-data snapshot. Caller must stop the app and hold the worker lock.
import {createHash,randomUUID} from 'node:crypto';
import {constants} from 'node:fs';
import {lstat,realpath,readdir,mkdir,open,rm,rename,statfs,readFile,writeFile,chown,chmod} from 'node:fs/promises';
import {join,dirname} from 'node:path';
import {storagePaths,checkStorage} from './app-storage-manager.mjs';
const fail=c=>{throw Error(c)};
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const component=/^[^/\x00-\x1f\x7f]{1,255}$/;
export function snapshotPath(s,id,root='/installer'){
 if(typeof id!=='string'||!uuid.test(id))fail('APP_SNAPSHOT_ID_INVALID');
 return join(root,'app-snapshots',storagePaths(s,root).volume.split('/').at(-1),id);
}
async function safeDir(path,uid=0,mode=0o700){
 const st=await lstat(path);if(!st.isDirectory()||st.uid!==uid||(st.mode&0o777)!==mode||await realpath(path)!==path)fail('APP_SNAPSHOT_DIRECTORY_UNSAFE');return st;
}
async function copyTree(source,dest,{maxBytes,owner=null,expected=null}){
 const root=await lstat(source);if(!root.isDirectory()||await realpath(source)!==source)fail('APP_SNAPSHOT_SOURCE_UNSAFE');
 const records=[];let bytes=0;
 async function walk(src,dst,name){
  if(records.length>=20000||name.length>1024)fail('APP_SNAPSHOT_LIMIT');
  const st=await lstat(src);if(st.dev!==root.dev||(!st.isDirectory()&&!st.isFile())||st.isFile()&&st.nlink!==1)fail('APP_SNAPSHOT_SOURCE_UNSAFE');
  if(st.isDirectory()){
   if(name){records.push({path:name,type:'dir'});if(dst){await mkdir(dst,{mode:0o700});if(owner!==null){await chown(dst,owner,owner);await chmod(dst,0o700);}}}
   for(const entry of (await readdir(src)).sort()){if(!component.test(entry)||entry==='.'||entry==='..')fail('APP_SNAPSHOT_PATH_INVALID');await walk(join(src,entry),dst?join(dst,entry):null,name?name+'/'+entry:entry);}
   return;
  }
  bytes+=st.size;if(bytes>maxBytes)fail('APP_SNAPSHOT_LIMIT');
  const f=await open(src,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
  let out;
  try{
   const actual=await f.stat();if(!actual.isFile()||actual.dev!==st.dev||actual.ino!==st.ino||actual.size!==st.size||actual.nlink!==1)fail('APP_SNAPSHOT_SOURCE_CHANGED');
   if(dst)out=await open(dst,'wx',0o600);
   const hash=createHash('sha256');let copied=0;
   for await(const chunk of f.createReadStream({autoClose:false})){copied+=chunk.length;if(copied>st.size)fail('APP_SNAPSHOT_SOURCE_CHANGED');hash.update(chunk);if(out)await out.writeFile(chunk);}
   if(copied!==st.size)fail('APP_SNAPSHOT_SOURCE_CHANGED');
   if(out){if(owner!==null){await out.chown(owner,owner);await out.chmod(0o600);}await out.sync();}
   records.push({path:name,type:'file',size:copied,sha256:hash.digest('hex')});
  }finally{await f.close();await out?.close();}
 }
 await walk(source,dest,'');
 if(expected&&JSON.stringify(records)!==JSON.stringify(expected))fail('APP_SNAPSHOT_DIGEST_MISMATCH');
 return {records,bytes};
}
async function rootSnapshotDirectory(s,id,root){
 const parent=join(root,'app-snapshots'),app=dirname(snapshotPath(s,id,root));
 for(const p of [parent,app]){await mkdir(p,{mode:0o700}).catch(e=>{if(e.code!=='EEXIST')throw e});await safeDir(p);}
 return snapshotPath(s,id,root);
}
export async function createStorageSnapshot(s,id,root='/installer'){
 await checkStorage(s,root);
 const path=await rootSnapshotDirectory(s,id,root),maxBytes=s.storage.quotaMiB*1024**2;
 const fs=await statfs(dirname(path));if(fs.bavail*fs.bsize<maxBytes+5*1024**3)fail('APP_SNAPSHOT_DISK_LOW');
 await mkdir(path,{mode:0o700});
 try{
  const target=join(path,'data');await mkdir(target,{mode:0o700});
  const result=await copyTree(storagePaths(s,root).data,target,{maxBytes});
  await writeFile(join(path,'index.json'),JSON.stringify({format:1,appId:s.appId,manifestDigest:s.manifestDigest,...result}),{flag:'wx',mode:0o600});
  return {id,bytes:result.bytes};
 }catch(e){await rm(path,{recursive:true,force:true});throw e;}
}
export async function verifyStorageSnapshot(s,id,root='/installer'){
 const path=snapshotPath(s,id,root);await safeDir(dirname(dirname(path)));await safeDir(dirname(path));await safeDir(path);await safeDir(join(path,'data'));
 const p=join(path,'index.json'),st=await lstat(p);if(!st.isFile()||st.uid!==0||(st.mode&0o777)!==0o600||st.size>8*1024**2||st.nlink!==1)fail('APP_SNAPSHOT_INDEX_INVALID');
 const index=JSON.parse(await readFile(p,'utf8'));
 if(index.format!==1||index.appId!==s.appId||index.manifestDigest!==s.manifestDigest||!Array.isArray(index.records)||index.records.length>20000)fail('APP_SNAPSHOT_IDENTITY_MISMATCH');
 const check=await copyTree(join(path,'data'),null,{maxBytes:s.storage.quotaMiB*1024**2,expected:index.records});if(check.bytes!==index.bytes)fail('APP_SNAPSHOT_DIGEST_MISMATCH');
 return {path,index};
}
export async function restoreStorageSnapshot(s,id,root='/installer',restoreId=randomUUID()){
 if(!uuid.test(restoreId||''))fail('APP_SNAPSHOT_ID_INVALID');
 await checkStorage(s,root);const {path,index}=await verifyStorageSnapshot(s,id,root);
 const {volume,data}=storagePaths(s,root),next=join(volume,'restore-'+restoreId),prior=join(volume,'prior-'+restoreId);
 // Never delete current data to make room. Require enough free space for the staged restore.
 const fs=await statfs(volume);if(fs.bavail*fs.bsize<index.bytes+4*1024**2)fail('APP_SNAPSHOT_RESTORE_SPACE_LOW');
 await mkdir(next,{mode:0o700});
 try{await copyTree(join(path,'data'),next,{maxBytes:s.storage.quotaMiB*1024**2,owner:1000,expected:index.records});await chown(next,1000,1000);await chmod(next,0o700);}catch(e){await rm(next,{recursive:true,force:true});throw e;}
 // prior is preserved for operator reconciliation, never overwritten.
 try{await lstat(prior);fail('APP_SNAPSHOT_PRIOR_EXISTS');}catch(e){if(e.code!=='ENOENT')throw e;}
 await rename(data,prior);
 try{await rename(next,data);}catch(e){await rename(prior,data).catch(()=>{});throw e;}
 await checkStorage(s,root);return {id,bytes:index.bytes};
}
