// Only operator-prepared, app-specific dedicated filesystems are supported.
import {createHash} from 'node:crypto';
import {lstat,readdir,statfs,realpath} from 'node:fs/promises';
import {join} from 'node:path';
import {storageSchema} from '../../packages/contracts/app-storage.mjs';
const fail=c=>{throw Error(c)};
export function storagePaths(s,root='/installer'){
 if(typeof s.appId!=='string'||s.appId.length>100||!/^[a-z][a-z0-9-]*(\.[a-z][a-z0-9-]*){2,}$/.test(s.appId))fail('APP_STORAGE_IDENTITY_INVALID');
 const parent=join(root,'app-storage'),volume=join(parent,createHash('sha256').update(s.appId).digest('hex'));
 return {parent,volume,data:join(volume,'data'),cache:join(volume,'cache')};
}
export function validateStorageEvidence(profile,{parent,volume,data,cache,filesystem,otherDevices=[]}){
 const spec=storageSchema(profile);
 const exact=(x,uid,gid,mode)=>x?.directory===true&&x.uid===uid&&x.gid===gid&&x.mode===mode;
 if(!exact(parent,0,0,0o700)||!exact(volume,0,0,0o700)||volume.dev===parent.dev||otherDevices.includes(volume.dev))fail('APP_STORAGE_VOLUME_UNSAFE');
 if(!exact(data,1000,1000,0o700)||data.dev!==volume.dev||spec.cache&&(!exact(cache,1000,1000,0o700)||cache.dev!==volume.dev))fail('APP_STORAGE_DIRECTORY_UNSAFE');
 if(![0xef53,0x58465342].includes(filesystem.type)||!Number.isSafeInteger(filesystem.bytes)||filesystem.bytes<16*1024**2||filesystem.bytes>spec.quotaMiB*1024**2)fail('APP_STORAGE_QUOTA_UNVERIFIED');
 return true;
}
async function evidence(p){
 const x=await lstat(p);
 if(!x.isDirectory()||await realpath(p)!==p)fail('APP_STORAGE_DIRECTORY_UNSAFE');
 return {directory:true,uid:x.uid,gid:x.gid,mode:x.mode&0o777,dev:x.dev};
}
export async function checkStorage(s,root='/installer'){
 const paths=storagePaths(s,root);
 try{
  const parent=await evidence(paths.parent),volume=await evidence(paths.volume),data=await evidence(paths.data),cache=s.storage.cache?await evidence(paths.cache):null;
  const fs=await statfs(paths.volume);
  const otherDevices=[];
  for(const name of await readdir(paths.parent)){
   const path=join(paths.parent,name);
   if(path!==paths.volume){if(!/^[a-f0-9]{64}$/.test(name))fail('APP_STORAGE_VOLUME_UNSAFE');otherDevices.push((await evidence(path)).dev);}
  }
  validateStorageEvidence(s.storage,{parent,volume,data,cache,filesystem:{type:fs.type,bytes:fs.blocks*fs.bsize},otherDevices});
 }catch(e){if(e.code==='ENOENT')fail('APP_STORAGE_NOT_PROVISIONED');if(/^[A-Z_]{3,80}$/.test(e.message))throw e;fail('APP_STORAGE_CHECK_FAILED');}
}
