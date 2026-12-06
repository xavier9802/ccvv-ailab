import {connectPostgres,postgresStore} from './postgres-store.mjs';
import {mkdir,readFile,writeFile,rename} from 'node:fs/promises';
import {dirname,resolve} from 'node:path';
import {randomUUID} from 'node:crypto';
import {initial} from './catalog.mjs';
const C='np_catalog_v1', A='np_catalog_audit_v1', ID='platform';
let chain=Promise.resolve();
const clone=x=>structuredClone(x);
export function localStore(file){const load=async()=>{try{return JSON.parse(await readFile(file,'utf8'));}catch(e){if(e.code==='ENOENT')return {state:initial(),audit:[]};throw e;}};return {read:async()=>clone((await load()).state),audit:async()=>clone((await load()).audit.slice(-100).reverse()),transact(fn){const result=chain.then(async()=>{const d=await load(),out=await fn(d.state);if(out.audit)d.audit.push(out.audit);await mkdir(dirname(file),{recursive:true,mode:0o700});const tmp=file+'.'+randomUUID();await writeFile(tmp,JSON.stringify(d),{mode:0o600});await rename(tmp,file);return out.value;});chain=result.catch(()=>{});return result;}};}
function row(r){return Array.isArray(r?.data)?r.data[0]:r?.data;}
export function cloudStore(db){const get=async (client)=>{const r=await client.collection(C).doc(ID).get();const d=row(r);if(!d||!d.catalog)throw Error('CATALOG_NOT_INITIALIZED');return d.catalog;};return {read:()=>get(db),audit:async()=>{const r=await db.collection(A).orderBy('createdAt','desc').limit(100).get();return r.data??[];},transact:async fn=>{const r=await db.runTransaction(async tx=>{const state=await get(tx);const out=await fn(state);await tx.collection(C).doc(ID).set({catalog:state});if(out.audit)await tx.collection(A).doc(out.audit.id).set({...out.audit});return {value:out.value};});return r?.result?.value??r?.value;}};}
let store;
export function getStore(env=process.env){if(store)return store;if(env.NP_STORAGE==='local'&&env.NODE_ENV!=='production'){store=localStore(resolve(/* turbopackIgnore: true */ env.NP_LOCAL_FILE||'.local-state/catalog.json'));return store;}if(env.NP_STORAGE==='postgres'){const lazy=connectPostgres(env).then(postgresStore);store={read:async()=> (await lazy).read(),audit:async()=> (await lazy).audit(),transact:async fn=>(await lazy).transact(fn)};return store;}if(env.NP_STORAGE!=='cloudbase'||!env.CLOUDBASE_ENV_ID)throw Error('STORAGE_NOT_CONFIGURED');const lazy=import('@cloudbase/node-sdk').then(mod=>{const tcb=mod.default??mod;return cloudStore(tcb.init({env:env.CLOUDBASE_ENV_ID}).database());});store={read:async()=> (await lazy).read(),audit:async()=> (await lazy).audit(),transact:async fn=>(await lazy).transact(fn)};return store;}
