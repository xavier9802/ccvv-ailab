// Internal operator-only gateway publisher. No arbitrary URL or HTTP proxy API.
// Controller deployment must supply approved node origins from local config.
import {createHash,randomUUID} from 'node:crypto';
import {readFile,open,link,unlink,rename} from 'node:fs/promises';
import {join} from 'node:path';
import {blocksDispatch} from '../../packages/contracts/fleet-dispatch.mjs';
import {health} from './docker.mjs';
import {verifyPwa} from './app-pwa-check.mjs';
const fail=c=>{throw Object.assign(Error(c),{code:c})};
const origin=v=>{const u=new URL(v);if(u.protocol!=='https:'||u.origin!==v||u.port||!/^([a-z0-9-]+\.)+[a-z0-9-]+$/.test(u.hostname))fail('FLEET_GATEWAY_TLS_ORIGIN');return u};
export function fleetRoutePlan(state,{appId,verifiedSpec,publicOrigin,nodeOrigins}){
 const a=state.dispatch?.assignments?.find(x=>x.appId===appId);
 const s=verifiedSpec;
 if(!a||!s||a.appId!==s.appId||a.version!==s.version||a.packageDigest!==s.manifestDigest||s.kind!=='native'||s.packageFormat!==3||s.database||s.storage||s.configuration||!s.pwa||!/^\/apps\/[a-z][a-z0-9-]{1,39}$/.test(s.basePath)||s.healthPath!==s.basePath+'/api/health')fail('FLEET_GATEWAY_ASSIGNMENT');
 if((state.dispatch.jobs??[]).some(j=>j.appId===appId&&blocksDispatch(j)))fail('FLEET_GATEWAY_BUSY');
 const node=(state.fleetNodes??[]).find(n=>n.id===a.nodeId);
 if(!node?.enabled||!Number.isSafeInteger(node.receivedAt)||Date.now()-node.receivedAt>120000||node.receivedAt>Date.now())fail('FLEET_GATEWAY_NODE_OFFLINE');
 if(state.apps?.some(x=>x.id===appId||x.route?.basePath===s.basePath||x.managed?.basePath===s.basePath))fail('FLEET_GATEWAY_PATH_CONFLICT');
 if(!Object.hasOwn(nodeOrigins,a.nodeId))fail('FLEET_GATEWAY_NODE_NOT_APPROVED');
 const front=origin(publicOrigin),back=origin(nodeOrigins[a.nodeId]);
 if(front.origin===back.origin)fail('FLEET_GATEWAY_LOOP');
 // File name follows path rather than node or version: one owner per route.
 const name='fleet-'+createHash('sha256').update(s.basePath).digest('hex').slice(0,24);
 const config={http:{routers:{[name]:{rule:'Host(`'+front.hostname+'`) && (Path(`'+s.basePath+'`) || PathPrefix(`'+s.basePath+'/`))',entryPoints:['websecure'],priority:100,service:name,tls:{certResolver:'le'},middlewares:[name+'-pwa']}},services:{[name]:{loadBalancer:{passHostHeader:false,servers:[{url:back.origin}]}}},middlewares:{[name+'-pwa']:{headers:{customResponseHeaders:{'Service-Worker-Allowed':s.basePath+'/'}}}}}};
 return {name,appId,nodeId:a.nodeId,fence:a.fence,spec:s,publicOrigin:front.origin,backend:back.origin,config};
}
const body=p=>JSON.stringify(p.config,null,2)+'\n';
async function read(path){try{return await readFile(path,'utf8')}catch(e){if(e.code==='ENOENT')return null;throw e}}
async function stage(dir,value){const path=join(dir,'.fleet-'+randomUUID()+'.tmp'),f=await open(path,'wx',0o644);try{await f.writeFile(value);await f.sync()}finally{await f.close()}return path}
async function sync(dir){const f=await open(dir,'r');try{await f.sync()}finally{await f.close()}}
export async function publishFleetRoute({plan,previous=null,dir='/routes',revalidate,probe=health,pwaProbe=verifyPwa}){
 // Caller holds shared catalog/route mutation exclusion; revalidate checks
 // assignment, path ownership, local collision and maintenance immediately
 // before publication. Default is fail closed if no such coordinator supplied.
 if(typeof revalidate!=='function'||!/^fleet-[a-f0-9]{24}$/.test(plan?.name)||previous&&(previous.name!==plan.name||previous.appId!==plan.appId))fail('FLEET_GATEWAY_COORDINATOR_REQUIRED');
 const path=join(dir,plan.name+'.yml'),lock=path+'.lock';let f=await open(lock,'wx',0o600);
 try{await f.sync()}finally{await f.close()}
 let tmp=null,changed=false;
 const prior=previous?body(previous):null,next=body(plan);
 try{
  if(await read(path)!==prior)fail('FLEET_GATEWAY_OWNERSHIP');
  await probe(plan.spec,plan.backend,{attempts:3});await pwaProbe(plan.spec,plan.backend);
  if(await revalidate(plan)!==true)fail('FLEET_GATEWAY_STALE');
  tmp=await stage(dir,next);
  if(prior===null){await link(tmp,path);changed=true;await unlink(tmp)}else{if(await read(path)!==prior)fail('FLEET_GATEWAY_OWNERSHIP');await rename(tmp,path);changed=true}
  tmp=null;await sync(dir);
  try{await probe(plan.spec,plan.publicOrigin,{attempts:5});await pwaProbe(plan.spec,plan.publicOrigin)}
  catch{
   if(await read(path)!==next)fail('FLEET_GATEWAY_RECONCILIATION_REQUIRED');
   if(prior===null)await unlink(path);else{tmp=await stage(dir,prior);await rename(tmp,path);tmp=null}
   await sync(dir);changed=false;
   if(previous){await probe(previous.spec,previous.publicOrigin,{attempts:5});await pwaProbe(previous.spec,previous.publicOrigin)}
   else await probe(plan.spec,plan.publicOrigin,{closed:true,attempts:5});
   fail('FLEET_GATEWAY_RESTORED');
  }
  await unlink(lock);await sync(dir);return {status:'PUBLISHED',appId:plan.appId,nodeId:plan.nodeId,fence:plan.fence};
 }catch(e){
  if(tmp)await unlink(tmp).catch(()=>{});
  // Keep the lock after ambiguous writes or unverified restoration.
  if(!changed&&e.code!=='FLEET_GATEWAY_RECONCILIATION_REQUIRED'&&(e.code==='FLEET_GATEWAY_RESTORED'||await read(path)===prior))await unlink(lock).catch(()=>{});
  throw e;
 }
}
