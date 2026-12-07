// Signed release archives and bounded version switching for approved compatible profiles.
import {mkdir,open,statfs,unlink} from 'node:fs/promises';
import {constants} from 'node:fs';
import {MAX_PACKAGE} from '../../packages/contracts/npkg2.mjs';
import {join} from 'node:path';
import {activate,cleanupInstall} from './installer-engine.mjs';
import {loadConfiguration} from './app-config-manager.mjs';
import {checkStorage} from './app-storage-manager.mjs';
import {createStorageSnapshot,restoreStorageSnapshot} from './app-storage-snapshot.mjs';
import {storageSchema} from '../../packages/contracts/app-storage.mjs';
import {randomUUID} from 'node:crypto';
import {databaseSchema} from '../../packages/contracts/app-db-schema.mjs';
import {createDatabaseSnapshot,restoreDatabaseSnapshot} from './app-db-snapshot.mjs';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const fail=c=>{throw Error(c)};
export function archivePath(id,root='/installer'){if(typeof id!=='string'||!uuid.test(id))fail('ARCHIVE_ID_INVALID');return join(root,'archives',id+'.npkg');}
export async function archivePackage(source,id,root='/installer'){
 const target=archivePath(id,root);const input=await open(source,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);let output;
 try{const s=await input.stat(),fs=await statfs(root);if(!s.isFile()||s.size<16||s.size>MAX_PACKAGE)fail('ARCHIVE_SOURCE_INVALID');if(fs.bavail*fs.bsize<s.size+5*1024**3)fail('HOST_DISK_LOW');await mkdir(join(root,'archives'),{recursive:true,mode:0o700});output=await open(target,'wx',0o600);let copied=0;for await(const chunk of input.createReadStream({autoClose:false,start:0,end:s.size-1})){copied+=chunk.length;await output.writeFile(chunk);}if(copied!==s.size)fail('ARCHIVE_SOURCE_CHANGED');await output.sync();return target;
 }catch(e){if(output)await unlink(target).catch(()=>{});throw e;}finally{await input.close().catch(()=>{});await output?.close().catch(()=>{});}
}
export async function removeArchive(id,root='/installer'){if(id)await unlink(archivePath(id,root)).catch(e=>{if(e.code!=='ENOENT')throw e});}
export function compatibleReplacement(current,next,operation){if(!current||!next||current.appId!==next.appId||current.slug!==next.slug||current.basePath!==next.basePath||current.kind!==next.kind)fail('RELEASE_IDENTITY_MISMATCH');if(current.database||next.database){if(current.database!=='postgresql'||next.database!=='postgresql'||!current.dbSchema?.dataVersion||current.dbSchema.dataVersion!==next.dbSchema?.dataVersion)fail('DATABASE_UPGRADE_UNSUPPORTED');const a=databaseSchema(current.dbSchema).migrations,b=databaseSchema(next.dbSchema).migrations;if(b.length<a.length||operation==='rollback'&&b.length!==a.length||a.some((m,i)=>JSON.stringify(m)!==JSON.stringify(b[i])))fail('DATABASE_SCHEMA_REPLACEMENT_UNSUPPORTED');}if(current.storage||next.storage){if(!current.storage?.dataVersion||!next.storage?.dataVersion||JSON.stringify(storageSchema(current.storage))!==JSON.stringify(storageSchema(next.storage)))fail('APP_STORAGE_UPGRADE_UNSUPPORTED');}const ver=s=>s.split('.').map(BigInt);const a=ver(current.version),b=ver(next.version);let order=0;for(let i=0;i<3;i++){if(b[i]!==a[i]){order=b[i]>a[i]?1:-1;break;}}if(operation==='upgrade'&&order!==1||operation==='rollback'&&order===0)fail('RELEASE_VERSION_CONFLICT');return true;}
export function sameRelease(a,b){return JSON.stringify(Object.entries(a).sort())===JSON.stringify(Object.entries(b).sort());}
// Both releases must be fully extracted and checked before the existing route is touched.
// Once an external operation is ambiguous, stop and require reconciliation.
export async function switchRelease(current,next,{oldPrepared,newPrepared,ctx,operation='upgrade',execute=activate,cleanup=cleanupInstall,verifyConfiguration=loadConfiguration,verifyStorage=checkStorage,snapshotStorage=createStorageSnapshot,restoreStorage=restoreStorageSnapshot,snapshotDatabase=createDatabaseSnapshot,restoreDatabase=restoreDatabaseSnapshot}){
 compatibleReplacement(current,next,operation);
 // Preflight both immutable release-scoped configurations before removing any route.
 for(const spec of [current,next])if(spec.configuration)await verifyConfiguration(spec,ctx.root??'/installer');
 const root=ctx.root??'/installer';let snapshot,dbSnapshot;
 const replacement={...ctx,preserveDatabase:!!current.database};
 if(current.storage){await verifyStorage(current,root);await verifyStorage(next,root);}
 if(current.storage||current.database){
  await ctx.progress?.('SWITCH_REMOVE_OLD');await execute(current,'stop',ctx);
  try{const id=randomUUID();if(current.storage){await ctx.progress?.('DATA_SNAPSHOT');snapshot=await snapshotStorage(current,id,root);}if(current.database){await ctx.progress?.('DATABASE_SNAPSHOT');dbSnapshot=await snapshotDatabase(current,id,{root});}}
  catch(e){await ctx.progress?.('RESTORE_OLD');await execute(current,'start',ctx);return {status:'RUNNING',restored:true,error:'DATA_SNAPSHOT_FAILED_RESTORED',...(snapshot?{snapshot}:{}),...(dbSnapshot?{dbSnapshot}:{})};}
 }else await ctx.progress?.('SWITCH_REMOVE_OLD');
 await execute(current,'uninstall',replacement);
 let published=false;
 try{
  await execute(next,'install',{...replacement,prepared:newPrepared,progress:async step=>{if(step==='PUBLISH_ARTIFACT')published=true;await ctx.progress?.('NEW_'+step);}});
  return {status:'RUNNING',restored:false,...(snapshot?{snapshot}:{}),...(dbSnapshot?{dbSnapshot}:{})};
 }catch(e){
  if(published)await cleanup(next,ctx); // ownership check; may throw, no blind recovery
  await ctx.progress?.('RESTORE_OLD');
  if(dbSnapshot){await ctx.progress?.('RESTORE_DATABASE');await restoreDatabase(current,dbSnapshot.id,{root});}
  if(snapshot){await ctx.progress?.('RESTORE_DATA');await restoreStorage(current,snapshot.id,root);}
  await execute(current,'install',{...replacement,prepared:oldPrepared});
  return {status:'RUNNING',restored:true,error:'NEW_RELEASE_FAILED_RESTORED',...(snapshot?{snapshot}:{}),...(dbSnapshot?{dbSnapshot}:{})};
 }
}
