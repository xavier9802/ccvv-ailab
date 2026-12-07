// Offline app-only PostgreSQL custom archives; never restore package/user SQL as a superuser.
import {createHash,randomUUID} from 'node:crypto';
import {spawn} from 'node:child_process';
import {createReadStream,constants} from 'node:fs';
import {open,mkdir,lstat,realpath,readFile,rm,statfs} from 'node:fs/promises';
import {join,dirname} from 'node:path';
import {Readable} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import {databaseIdentity} from './database-provisioner.mjs';
import {appDatabaseCredential,verifyDatabaseIdentity,planMigrations} from './app-db-migration.mjs';
import {command} from './docker.mjs';
const fail=c=>{throw Error(c)};
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const MAX=512*1024**2,RESERVE=5*1024**3;
export function databaseSnapshotPath(s,id,root='/installer'){
 if(typeof id!=='string'||!uuid.test(id))fail('APP_DB_SNAPSHOT_ID_INVALID');
 return join(root,'db-snapshots',databaseIdentity(s.appId).database,id);
}
export function restoreNames(s,id){
 if(!uuid.test(id||''))fail('APP_DB_SNAPSHOT_ID_INVALID');
 const suffix=createHash('sha256').update(s.appId+'\0'+id).digest('hex').slice(0,32);
 return {stage:'ailab_r_'+suffix,prior:'ailab_p_'+suffix};
}
async function safeDir(p,create=false){
 if(create)await mkdir(p,{mode:0o700}).catch(e=>{if(e.code!=='EEXIST')throw e});
 const st=await lstat(p);if(!st.isDirectory()||st.uid!==0||st.gid!==0||(st.mode&0o777)!==0o700||await realpath(p)!==p)fail('APP_DB_SNAPSHOT_DIRECTORY_UNSAFE');
}
async function safeFile(p,max){
 const st=await lstat(p);if(!st.isFile()||st.uid!==0||st.gid!==0||(st.mode&0o777)!==0o600||st.nlink!==1||st.size<1||st.size>max)fail('APP_DB_SNAPSHOT_FILE_UNSAFE');return st;
}
async function hashFile(p){
 const hash=createHash('sha256');for await(const b of createReadStream(p))hash.update(b);return hash.digest('hex');
}
async function defaultConnect(){
 const {default:postgres}=await import('postgres');
 return url=>postgres(url,{max:1,prepare:false,connect_timeout:5,connection:{statement_timeout:15000,lock_timeout:5000}});
}
export async function databaseContainer(call=command){
 const ids=(await call(['ps','-q','--filter','label=com.docker.compose.project=next-platform','--filter','label=com.docker.compose.service=db'])).split(/\s+/).filter(Boolean);
 if(ids.length!==1||!/^[a-f0-9]{12,64}$/.test(ids[0]))fail('APP_DB_CONTAINER_AMBIGUOUS');
 const c=JSON.parse(await call(['inspect','--type','container',ids[0]])||'[]')[0];
 if(!c?.State?.Running||!c.Id?.startsWith(ids[0])||c.Config?.Labels?.['com.docker.compose.project']!=='next-platform'||c.Config?.Labels?.['com.docker.compose.service']!=='db')fail('APP_DB_CONTAINER_AMBIGUOUS');
 return c.Id;
}
function passwordFrom(url,s){
 const u=new URL(url),{role,database}=databaseIdentity(s.appId);
 if(u.username!==role||u.pathname!=='/'+database||!/^[a-f0-9]{64}$/.test(u.password))fail('APP_DB_SECRET_IDENTITY_MISMATCH');
 return u.password;
}
// The password enters a fixed shell via stdin, never argv, catalog or logs. The archive is streamed.
export async function pgArchive({container,role,database,password,mode,file}){
 if(!/^[a-f0-9]{12,64}$/.test(container)||!/^ailab_u_[a-f0-9]{32}$/.test(role)||!/^ailab_[dr]_[a-f0-9]{32}$/.test(database)||!/^[a-f0-9]{64}$/.test(password)||!['dump','restore'].includes(mode))fail('APP_DB_ARCHIVE_ARGUMENT_INVALID');
 const base=['--host=127.0.0.1','--port=5432','--username='+role,'--no-password','--no-owner','--no-privileges','--dbname='+database];
 const args=mode==='dump'?['pg_dump','--format=custom','--lock-wait-timeout=5000',...base]:['pg_restore','--exit-on-error','--single-transaction',...base];
 const child=spawn('docker',['exec','-i','--user','postgres',container,'sh','-c','IFS= read -r PGPASSWORD || exit 2; export PGPASSWORD PGCONNECT_TIMEOUT=5; exec timeout 180 "$@"','sh',...args],{stdio:['pipe','pipe','pipe'],env:{PATH:process.env.PATH,HOME:process.env.HOME||'/root',DOCKER_HOST:'unix:///var/run/docker.sock'}});
 const ended=new Promise((resolve,reject)=>{child.once('error',reject);child.once('close',code=>code===0?resolve():reject(Error('APP_DB_ARCHIVE_FAILED')));});
 child.stderr.resume();
 let out,bytes=0;
 const timeout=setTimeout(()=>child.kill('SIGKILL'),190000);
 async function* input(){yield Buffer.from(password+'\n');if(mode==='restore')for await(const b of createReadStream(file))yield b;}
 try{
  if(mode==='dump')out=await open(file,'wx',0o600);
  const send=pipeline(Readable.from(input()),child.stdin);
  const receive=(async()=>{for await(const b of child.stdout){bytes+=b.length;if(bytes>(mode==='dump'?MAX:1024*1024))fail('APP_DB_ARCHIVE_LIMIT');if(out)await out.writeFile(b);}if(out)await out.sync();})();
  await Promise.all([send,receive,ended]);
  if(mode==='dump'&&bytes<16)fail('APP_DB_ARCHIVE_INVALID');
  return bytes;
 }catch(e){child.kill('SIGKILL');await ended.catch(()=>{});fail('APP_DB_ARCHIVE_FAILED');}
 finally{clearTimeout(timeout);await out?.close();}
}
async function requireIdle(sql){
 const [r]=await sql.unsafe('SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname=current_database() AND pid<>pg_backend_pid()');
 if(Number(r?.n)!==0)fail('APP_DB_ACTIVE_CONNECTIONS');
}
async function checkApp(s,url,connect){
 const sql=connect(url);try{await verifyDatabaseIdentity(sql,s);await requireIdle(sql);const [r]=await sql.unsafe('SELECT pg_database_size(current_database())::bigint AS bytes');const size=Number(r?.bytes);if(!Number.isSafeInteger(size)||size<1||size>MAX)fail('APP_DB_SNAPSHOT_LIMIT');return size;}finally{await sql.end({timeout:5});}
}
function enabled(s,env){if(s.database!=='postgresql'||env.NP_DATABASE_PROVISIONING!=='true')fail('APP_DB_SNAPSHOT_DISABLED');}
export async function createDatabaseSnapshot(s,id,{root='/installer',env=process.env,connect,credential=appDatabaseCredential,container=databaseContainer,archive=pgArchive}={}){
 enabled(s,env);connect??=await defaultConnect();
 const url=await credential(s,root),password=passwordFrom(url,s),{database,role}=databaseIdentity(s.appId);
 await checkApp(s,url,connect);const db=await container();
 const path=databaseSnapshotPath(s,id,root);
 await safeDir(dirname(dirname(path)),true);await safeDir(dirname(path),true);
 const fs=await statfs(dirname(path));if(fs.bavail*fs.bsize<MAX+RESERVE)fail('APP_DB_SNAPSHOT_DISK_LOW');
 await mkdir(path,{mode:0o700});
 try{
  const file=join(path,'data.dump');await archive({container:db,role,database,password,mode:'dump',file});const st=await safeFile(file,MAX);
  const f=await open(join(path,'index.json'),'wx',0o600);try{await f.writeFile(JSON.stringify({format:1,appId:s.appId,manifestDigest:s.manifestDigest,database,bytes:st.size,sha256:await hashFile(file)}));await f.sync();}finally{await f.close();}
  return {id,bytes:st.size};
 }catch(e){await rm(path,{recursive:true,force:true});throw e;}
}
export async function verifyDatabaseSnapshot(s,id,root='/installer'){
 const path=databaseSnapshotPath(s,id,root);for(const p of [dirname(dirname(path)),dirname(path),path])await safeDir(p);
 const file=join(path,'data.dump'),st=await safeFile(file,MAX);await safeFile(join(path,'index.json'),4096);
 const idx=JSON.parse(await readFile(join(path,'index.json'),'utf8'));
 if(idx.format!==1||idx.appId!==s.appId||idx.manifestDigest!==s.manifestDigest||idx.database!==databaseIdentity(s.appId).database||idx.bytes!==st.size||idx.sha256!==await hashFile(file))fail('APP_DB_SNAPSHOT_DIGEST_MISMATCH');
 return {file,bytes:st.size};
}
async function adminCredential(env){
 const url=(await readFile(env.NP_DB_ADMIN_URL_FILE||'/run/ailab-db-admin/url','utf8')).trim(),u=new URL(url);
 if(!['postgres:','postgresql:'].includes(u.protocol)||u.hostname!=='db'||u.port!=='5432'||u.pathname!=='/postgres'||u.username!=='postgres'||!u.password||u.search||u.hash)fail('DB_ADMIN_URL_INVALID');
 return url;
}
// Restore into a new app-owned database; only generated database identifiers are used as admin.
// Swap names transactionally after restore succeeds. Retain the old database, disabled, for recovery.
export async function restoreDatabaseSnapshot(s,id,{root='/installer',env=process.env,connect,credential=appDatabaseCredential,adminUrl=adminCredential,container=databaseContainer,archive=pgArchive,restoreId=randomUUID()}={}){
 enabled(s,env);connect??=await defaultConnect();
 const {file,bytes}=await verifyDatabaseSnapshot(s,id,root);
 const url=await credential(s,root),password=passwordFrom(url,s),{database,role}=databaseIdentity(s.appId),{stage,prior}=restoreNames(s,restoreId);
 const liveBytes=await checkApp(s,url,connect);
 const fs=await statfs(root);if(fs.bavail*fs.bsize<Math.max(MAX,liveBytes*2)+RESERVE)fail('APP_DB_SNAPSHOT_DISK_LOW');
 const db=await container(),admin=connect(await adminUrl(env));let created=false,swapped=false;
 try{
  const rows=await admin.unsafe('SELECT datname,datallowconn,pg_get_userbyid(datdba) AS owner FROM pg_database WHERE datname IN ($1,$2,$3)',[database,stage,prior]);
  if(rows.length!==1||rows[0].datname!==database||rows[0].owner!==role||!rows[0].datallowconn)fail('APP_DB_RESTORE_IDENTITY_CONFLICT');
  await admin.unsafe('CREATE DATABASE '+stage+' OWNER '+role+' ALLOW_CONNECTIONS false');created=true;
  await admin.unsafe('REVOKE CONNECT,TEMPORARY ON DATABASE '+stage+' FROM PUBLIC');
  await admin.unsafe('GRANT CONNECT ON DATABASE '+stage+' TO '+role);
  await admin.unsafe('ALTER DATABASE '+stage+' ALLOW_CONNECTIONS true');
  await archive({container:db,role,database:stage,password,mode:'restore',file});
  const u=new URL(url);u.pathname='/'+stage;const test=connect(u.toString());
  try{
   const [r]=await test.unsafe('SELECT current_database() AS db,current_user AS usr');if(r.db!==stage||r.usr!==role)fail('APP_DB_RESTORE_IDENTITY_CONFLICT');
   if(s.dbSchema){const applied=await test.unsafe('SELECT revision,digest FROM public.ailab_schema_history ORDER BY revision');if(planMigrations(s.dbSchema,applied).length)fail('APP_DB_RESTORE_SCHEMA_MISMATCH');}
   await requireIdle(test);
  }finally{await test.end({timeout:5});}
  await admin.begin(async tx=>{
   const active=await tx.unsafe('SELECT pid FROM pg_stat_activity WHERE datname IN ($1,$2)',[database,stage]);if(active.length)fail('APP_DB_ACTIVE_CONNECTIONS');
   await tx.unsafe('ALTER DATABASE '+database+' ALLOW_CONNECTIONS false');
   await tx.unsafe('ALTER DATABASE '+stage+' ALLOW_CONNECTIONS false');
   await tx.unsafe('ALTER DATABASE '+database+' RENAME TO '+prior);
   await tx.unsafe('ALTER DATABASE '+stage+' RENAME TO '+database);
   await tx.unsafe('ALTER DATABASE '+database+' ALLOW_CONNECTIONS true');
  });swapped=true;
  await checkApp(s,url,connect);
  return {id,bytes,retainedDatabase:prior};
 }catch(e){
  if(created&&!swapped)await admin.unsafe('ALTER DATABASE '+stage+' ALLOW_CONNECTIONS false').catch(()=>{});
  if(/^[A-Z_]{3,80}$/.test(e.message))throw e;fail('APP_DB_RESTORE_RECONCILIATION_REQUIRED');
 }finally{await admin.end({timeout:5}).catch(()=>{});}
}
