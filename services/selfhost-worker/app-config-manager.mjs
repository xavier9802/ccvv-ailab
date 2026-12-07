// Root-controlled per-release configuration. Never put values in Docker args or catalog.
import {createHash} from 'node:crypto';
import {open,mkdir,lstat,chmod,chown,unlink} from 'node:fs/promises';
import {constants} from 'node:fs';
import {join} from 'node:path';
import {configurationSchema,configurationValues} from '../../packages/contracts/app-config.mjs';
const fail=c=>{throw Error(c)};
export const CONFIG_TARGET='/run/ailab-app-config.json';
export function configPath(s,root='/installer'){
 if(typeof s.appId!=='string'||!/^[a-z][a-z0-9-]*(\.[a-z][a-z0-9-]*){2,}$/.test(s.appId)||s.appId.length>100||typeof s.manifestDigest!=='string'||!/^[a-f0-9]{64}$/.test(s.manifestDigest))fail('APP_CONFIG_IDENTITY_INVALID');
 return join(root,'app-config',createHash('sha256').update(s.appId+'\0'+s.manifestDigest).digest('hex')+'.json');
}
async function directory(root,create=false){
 const path=join(root,'app-config');
 if(create)await mkdir(path,{mode:0o700}).catch(e=>{if(e.code!=='EEXIST')throw e});
 const d=await lstat(path);if(!d.isDirectory()||d.uid!==0||(d.mode&0o777)!==0o700)fail('APP_CONFIG_DIRECTORY_UNSAFE');
 return path;
}
export async function loadConfiguration(s,root='/installer'){
 try{
  configurationSchema(s.configuration);await directory(root);
  const f=await open(configPath(s,root),constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
  try{
   const st=await f.stat();if(!st.isFile()||st.uid!==0||st.gid!==1000||(st.mode&0o777)!==0o440||st.nlink!==1||st.size>512*1024)fail('APP_CONFIG_FILE_UNSAFE');
   return configurationValues(s.configuration,JSON.parse(await f.readFile('utf8')));
  }finally{await f.close();}
 }catch(e){if(e.code==='ENOENT')fail('APP_CONFIG_NOT_PROVISIONED');if(/^[A-Z_]{3,80}$/.test(e.message))throw e;fail('APP_CONFIG_READ_FAILED');}
}
export async function provisionConfiguration(s,values,root='/installer'){
 if(process.getuid?.()!==0)fail('APP_CONFIG_ROOT_REQUIRED');
 const clean=configurationValues(s.configuration,values);
 await directory(root,true);const path=configPath(s,root);
 const f=await open(path,'wx',0o600);
 try{await f.writeFile(JSON.stringify(clean));await f.chown(0,1000);await f.chmod(0o440);await f.sync();}
 catch(e){await unlink(path).catch(()=>{});throw e;}
 finally{await f.close();}
}
// Node 22 preloads the root-controlled file before Next's standalone entrypoint.
// Only declared names are passed in the generated source; never values.
export function configBootstrap(schema){
 const declared=configurationSchema(schema).map(x=>x.name);
 const code="import {readFileSync} from 'node:fs';const v=JSON.parse(readFileSync("+JSON.stringify(CONFIG_TARGET)+",'utf8'));for(const k of "+JSON.stringify(declared)+"){if(Object.hasOwn(v,k))process.env[k]=v[k];}";
 return 'data:text/javascript;base64,'+Buffer.from(code).toString('base64');
}
