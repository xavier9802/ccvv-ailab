// Uses the isolated application's PostgreSQL login, never the platform administrator.
import {createHash} from 'node:crypto';
import {open} from 'node:fs/promises';
import {constants} from 'node:fs';
import {databaseIdentity,secretPath} from './database-provisioner.mjs';
import {databaseSchema,migrationStatements} from '../../packages/contracts/app-db-schema.mjs';
const fail=c=>{throw Error(c)};
export const migrationDigest=m=>createHash('sha256').update(JSON.stringify(m)).digest('hex');
export function planMigrations(profile,applied){
 const {migrations}=databaseSchema(profile);
 if(!Array.isArray(applied)||applied.length>migrations.length)fail('APP_DB_SCHEMA_DOWNGRADE');
 for(let i=0;i<applied.length;i++){
  if(Number(applied[i].revision)!==i+1||applied[i].digest!==migrationDigest(migrations[i]))fail('APP_DB_SCHEMA_HISTORY_MISMATCH');
 }
 return migrations.slice(applied.length);
}
export async function appDatabaseCredential(s,root='/installer'){
 const f=await open(secretPath(s,root),constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
 try{
  const st=await f.stat();if(!st.isFile()||st.uid!==0||st.gid!==1000||(st.mode&0o777)!==0o440||st.nlink!==1||st.size>1024)fail('APP_DB_SECRET_UNSAFE');
  const url=(await f.readFile('utf8')).trim(),{database,role}=databaseIdentity(s.appId);
  if(!new RegExp('^postgresql://'+role+':[a-f0-9]{64}@db:5432/'+database+'$').test(url))fail('APP_DB_SECRET_IDENTITY_MISMATCH');
  return url;
 }finally{await f.close();}
}
export async function verifyDatabaseIdentity(sql,s){
 const {database,role}=databaseIdentity(s.appId);
 const [r]=await sql.unsafe('SELECT current_database() AS db, current_user AS usr, rolsuper, rolcreatedb, rolcreaterole, rolreplication, rolbypassrls FROM pg_roles WHERE rolname=current_user');
 if(!r||r.db!==database||r.usr!==role||r.rolsuper||r.rolcreatedb||r.rolcreaterole||r.rolreplication||r.rolbypassrls)fail('APP_DB_ROLE_UNSAFE');
 const roles=await sql.unsafe('SELECT 1 FROM pg_auth_members m JOIN pg_roles r ON r.oid=m.member WHERE r.rolname=current_user');
 if(roles.length)fail('APP_DB_ROLE_UNSAFE');
 const others=await sql.unsafe("SELECT datname FROM pg_database WHERE datallowconn AND datname<>current_database() AND has_database_privilege(current_user,oid,'CONNECT')");
 if(others.length)fail('APP_DB_ISOLATION_UNSAFE');
}
export async function applyDatabaseSchema(s,{root='/installer',env=process.env,connect,credential=appDatabaseCredential}={}){
 if(s.database!=='postgresql'||!s.dbSchema||env.NP_DATABASE_PROVISIONING!=='true')fail('APP_DB_SCHEMA_DISABLED');
 const profile=databaseSchema(s.dbSchema);
 try{
  const url=await credential(s,root);
  if(!connect){const {default:postgres}=await import('postgres');connect=u=>postgres(u,{max:1,prepare:false,connect_timeout:5,connection:{statement_timeout:15000,lock_timeout:5000}});}
  const sql=connect(url);
  try{
   await verifyDatabaseIdentity(sql,s);
   return await sql.begin(async tx=>{
    await tx.unsafe('SELECT pg_advisory_xact_lock(712031004::bigint)');
    await tx.unsafe('CREATE TABLE IF NOT EXISTS public.ailab_schema_history (revision integer PRIMARY KEY, digest text NOT NULL)');
    const applied=await tx.unsafe('SELECT revision,digest FROM public.ailab_schema_history ORDER BY revision');
    const pending=planMigrations(profile,applied);
    for(const m of pending){
     for(const statement of migrationStatements(m))await tx.unsafe(statement);
     await tx.unsafe('INSERT INTO public.ailab_schema_history(revision,digest) VALUES ($1,$2)',[m.revision,migrationDigest(m)]);
    }
    return {revision:profile.migrations.length,applied:pending.length};
   });
  }finally{await sql.end({timeout:5}).catch(()=>{});}
 }catch(e){if(/^[A-Z_]{3,80}$/.test(e.message))throw e;fail('APP_DB_MIGRATION_FAILED');}
}
