// Optional first-install PostgreSQL profile. The privileged worker alone owns credentials.
// Never executes SQL supplied by a package. No automatic DROP, re-adoption or migrations.
import {createHash,randomBytes} from 'node:crypto';
import {readFile,mkdir,writeFile,chown,chmod} from 'node:fs/promises';
import {join} from 'node:path';
const fail=c=>{throw Error(c)};
export const DB_NETWORK='next-platform-appdata';
export function databaseIdentity(appId){if(typeof appId!=='string'||! /^[a-z][a-z0-9-]*(\.[a-z][a-z0-9-]*){2,}$/.test(appId)||appId.length>100)fail('DB_APP_ID_INVALID');const suffix=createHash('sha256').update(appId).digest('hex').slice(0,32);return {database:'ailab_d_'+suffix,role:'ailab_u_'+suffix};}
export const secretPath=(s,root='/installer')=>join(root,'db-secrets',databaseIdentity(s.appId).database+'.url');
export function databaseCommands(appId,password){if(typeof password!=='string'||! /^[a-f0-9]{64}$/.test(password))fail('DB_PASSWORD_INVALID');const {role,database}=databaseIdentity(appId);return {role,database,commands:[`CREATE ROLE ${role} NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS CONNECTION LIMIT 2 PASSWORD '${password}'`,`CREATE DATABASE ${database} OWNER ${role} ALLOW_CONNECTIONS false`,`REVOKE CONNECT, TEMPORARY ON DATABASE ${database} FROM PUBLIC`,`GRANT CONNECT ON DATABASE ${database} TO ${role}`,`ALTER DATABASE ${database} ALLOW_CONNECTIONS true`,`ALTER ROLE ${role} LOGIN`]};}
export async function provisionDatabase(s,{env=process.env,root='/installer',progress=async()=>{},connect,random=()=>randomBytes(32).toString('hex')}={}){
 if(s.database!=='postgresql'||env.NP_DATABASE_PROVISIONING!=='true')fail('DB_PROVISIONING_DISABLED');
 const url=(await readFile(env.NP_DB_ADMIN_URL_FILE||'/run/ailab-db-admin/url','utf8')).trim();const u=new URL(url);if(!['postgres:','postgresql:'].includes(u.protocol)||u.hostname!=='db'||u.port!=='5432'||u.pathname!=='/postgres'||u.username!=='postgres'||!u.password||u.search||u.hash)fail('DB_ADMIN_URL_INVALID');
 if(!connect){const {default:postgres}=await import('postgres');connect=x=>postgres(x,{max:1,prepare:false,connect_timeout:5,connection:{statement_timeout:15000,lock_timeout:5000}});}
 const sql=connect(url);let started=false;
 try{
  const {database,role,commands}=databaseCommands(s.appId,random());
  // Every connectable database must be explicitly permissioned. No silent privilege changes to existing databases.
  const publicDb=await sql`SELECT datname FROM pg_database d CROSS JOIN LATERAL aclexplode(COALESCE(d.datacl,acldefault('d',d.datdba))) a WHERE d.datallowconn AND a.grantee=0 AND a.privilege_type='CONNECT'`;
  if(publicDb.length)fail('DB_PUBLIC_CONNECT_REQUIRES_REVIEW');
  const existing=await sql`SELECT 1 FROM pg_database WHERE datname=${database} UNION ALL SELECT 1 FROM pg_roles WHERE rolname=${role}`;if(existing.length)fail('DB_RESOURCE_EXISTS_REQUIRES_REVIEW');
  await mkdir(join(root,'db-secrets'),{recursive:true,mode:0o700});
  await progress('PROVISION_DATABASE');started=true;
  // Write the credential to a root-controlled file before enabling the role. Never log SQL or URL.
  const password=commands[0].match(/PASSWORD '([a-f0-9]{64})'/)[1];const path=secretPath(s,root);
  await writeFile(path,`postgresql://${role}:${password}@db:5432/${database}\n`,{flag:'wx',mode:0o400});await chown(path,0,1000);await chmod(path,0o440);
  for(const cmd of commands)await sql.unsafe(cmd);
  return {database,role};
 }catch(e){if(started)fail('DB_PROVISIONING_RECONCILIATION_REQUIRED');if(/^[A-Z_]{3,80}$/.test(e.message))throw e;fail('DB_PROVISIONING_PREFLIGHT_FAILED');}finally{await sql.end({timeout:5}).catch(()=>{});}
}
