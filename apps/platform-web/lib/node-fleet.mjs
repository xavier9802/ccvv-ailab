import {expireDispatch,nodeRemovalBlocked,reserveFleetPath} from '../../../packages/contracts/fleet-dispatch.mjs';
import {randomUUID,createPrivateKey} from 'node:crypto';
import {open} from 'node:fs/promises';
import {constants} from 'node:fs';
import {reviewFleetArtifact} from './fleet-admission.mjs';
import {dispatchService} from './fleet-dispatch-service.mjs';
import {verifyNodeRequest} from '../../../packages/contracts/fleet-node-request.mjs';
import {actor,fail} from './catalog.mjs';
import {nodeKey,nodeReport,acceptReport,fleetStatus,placementPreview,MAX_NODES} from '../../../packages/contracts/node-fleet.mjs';
const json=(v,status=200)=>Response.json(v,{status,headers:{'Cache-Control':'no-store'}});
const session=req=>req.headers.get('cookie')?.split(';').map(x=>x.trim()).find(x=>x.startsWith('np_session='))?.slice(11);
const admin=(s,req,env)=>{const u=actor(s,session(req),env);if(u?.role!=='admin')fail('FORBIDDEN',403);return u};
async function body(req){if(req.headers.get('content-type')?.split(';')[0]!=='application/json')fail('FLEET_JSON_REQUIRED',415);const reader=req.body?.getReader();if(!reader)fail('FLEET_BODY_INVALID');let timer,n=0,parts=[];const timeout=new Promise((_,reject)=>{timer=setTimeout(()=>reject(Object.assign(Error('FLEET_BODY_TIMEOUT'),{status:408})),5000)});try{while(true){const {done,value}=await Promise.race([reader.read(),timeout]);if(done)break;n+=value.length;if(n>8192)fail('FLEET_BODY_LIMIT',413);parts.push(value)}}finally{clearTimeout(timer);void reader.cancel().catch(()=>{})}let v;try{v=JSON.parse(Buffer.concat(parts).toString('utf8'))}catch{fail('FLEET_BODY_INVALID')}if(!v||typeof v!=='object'||Array.isArray(v))fail('FLEET_BODY_INVALID');return v}
const audit=(u,action,target)=>({id:randomUUID(),actor:u.name,action,target,createdAt:new Date().toISOString()});
const view=(s,env=process.env)=>{const d=s.dispatch?expireDispatch(s.dispatch,Math.max(Date.now(),s.dispatch.lastClock)):null;return {mode:env.NP_FLEET_PILOT_ENABLED==='true'&&env.NP_STORAGE==='postgres'?'pilot':'observe-only',nodes:(s.fleetNodes??[]).map(n=>({...n,status:fleetStatus(n)})),dispatch:{jobs:(d?.jobs??[]).map(j=>({id:j.id,appId:j.appId,nodeId:j.nodeId,operation:j.operation,version:j.version,status:j.status,createdAt:j.createdAt,claimedAt:j.claimedAt,startedAt:j.startedAt,completedAt:j.completedAt,releasedAt:j.releasedAt,leaseUntil:j.leaseUntil,progress:j.progress??null})),assignments:(d?.assignments??[]).map(a=>({appId:a.appId,nodeId:a.nodeId,version:a.version,fence:a.fence}))}}};
let ingress=0;
async function pilotKey(env){
 if(env.NP_FLEET_PILOT_ENABLED!=='true'||env.NP_STORAGE!=='postgres')fail('FLEET_PILOT_DISABLED',503);
 // Fixed mounted secret, never supplied by a request or environment URL.
 const f=await open('/fleet-policy/controller-private.pem',constants.O_RDONLY|constants.O_NOFOLLOW);
 try{const s=await f.stat();if(!s.isFile()||s.size>8192||s.mode&0o077)fail('FLEET_CONTROLLER_KEY',503);const key=createPrivateKey(await f.readFile());if(key.asymmetricKeyType!=='ed25519')fail('FLEET_CONTROLLER_KEY',503);return key}finally{await f.close()}
}

export async function fleetHandler(req,store,op,env=process.env){
 try{
  if(!env.NP_SESSION_SECRET||env.NP_SESSION_SECRET.length<32||!env.NP_ADMIN_PASSWORD_HASH)fail('AUTH_NOT_CONFIGURED',503);
  if(op==='dispatch'){
   if(env.NP_FLEET_PILOT_ENABLED!=='true'||env.NP_STORAGE!=='postgres')fail('FLEET_PILOT_DISABLED',503);
   if(req.method!=='POST'||req.headers.has('cookie')||req.headers.has('origin'))fail('FLEET_SERVER_ONLY',403);
   if(ingress>=4)fail('FLEET_BUSY',429);ingress++;
   try{const p=await body(req),state=await store.read(),node=(state.fleetNodes??[]).find(n=>n.id===p?.request?.nodeId);
    // Precheck before row lock; the dispatch service verifies again inside it.
    verifyNodeRequest(node,p,Date.now());
    const key=await pilotKey(env);return json(await dispatchService(store,{controllerPrivateKey:key}).nodeRequest(p));
   }catch(e){if(/^DISPATCH_[A-Z_]+$/.test(e.code??''))return json({error:e.code},e.code==='DISPATCH_NODE_AUTH'?403:409);throw e}finally{ingress--}
  }
  if(op==='report'){
   if(req.method!=='POST'||req.headers.has('cookie')||req.headers.has('origin'))fail('FLEET_SERVER_ONLY',403);
   if(ingress>=4)fail('FLEET_BUSY',429);ingress++;
   try{
    const p=await body(req),r=nodeReport(p.report),s=await store.read(),candidate=(s.fleetNodes??[]).find(n=>n.id===r.nodeId);
    // Reject unsigned, stale and excessive reports before opening a write transaction.
    acceptReport(candidate,p);
    return json(await store.transact(s=>{const nodes=s.fleetNodes??[],i=nodes.findIndex(n=>n.id===r.nodeId);if(i<0)fail('FLEET_NODE_INACTIVE',403);nodes[i]=acceptReport(nodes[i],p);if(Buffer.byteLength(JSON.stringify(s))>480000)fail('CATALOG_STORAGE_LIMIT',409);return {value:{ok:true,receivedAt:nodes[i].receivedAt}}}));
   }finally{ingress--}
  }
  if(op!=='admin')fail('FLEET_OPERATION_INVALID',404);
  const s=await store.read();admin(s,req,env);
  if(req.method==='GET')return json(view(s,env));
  if(req.method!=='POST'||req.headers.get('origin')!==env.NP_PUBLIC_ORIGIN)fail('ORIGIN_REJECTED',403);
  const p=await body(req);
  if(p.action==='queue'){
   if(p.confirmed!==true)fail('FLEET_REVIEW_CONFIRMATION',400);
   if(ingress>=4)fail('FLEET_BUSY',429);ingress++;
   try{
    const key=await pilotKey(env);
    const f=await open('/fleet-policy/installer-trust.json',constants.O_RDONLY|constants.O_NOFOLLOW);
    let policy;try{const st=await f.stat();if(!st.isFile()||st.size>65536||st.mode&0o022)fail('FLEET_TRUST_POLICY',503);policy=JSON.parse(await f.readFile('utf8'))}finally{await f.close()}
    const reviewed=await reviewFleetArtifact({state:s,input:p.spec,policy});
    const job=await dispatchService(store,{controllerPrivateKey:key}).queueReviewed(reviewed.spec,admin(s,req,env).name,(current,j)=>{admin(current,req,env);reserveFleetPath(current,j,reviewed.basePath)});
    return json({job});
   }catch(e){if(/^DISPATCH_[A-Z_]+$/.test(e.code??''))return json({error:e.code},409);throw e}finally{ingress--}
  }
  if(p.action==='plan')return json({mode:'advisory-only',nodes:placementPreview(s.fleetNodes??[],p.request)});
  return json(await store.transact(s=>{const u=admin(s,req,env),nodes=s.fleetNodes??=[];let target;
   if(p.action==='register'){
    if(nodes.length>=MAX_NODES)fail('FLEET_NODE_LIMIT',409);
    if(typeof p.name!=='string'||!p.name.trim()||p.name.length>64||/[\x00-\x1f\x7f]/.test(p.name))fail('FLEET_NAME_INVALID');
    const key=nodeKey(p.publicKey);if(nodes.some(n=>n.fingerprint===key.fingerprint))fail('FLEET_KEY_EXISTS',409);
    const node={id:randomUUID(),name:p.name.trim(),...key,enabled:true,createdAt:new Date().toISOString()};nodes.push(node);target=node.id;
   }else{
    const i=nodes.findIndex(n=>n.id===p.id);if(i<0)fail('FLEET_NODE_NOT_FOUND',404);target=nodes[i].id;
    if(p.action==='disable'){nodes[i].enabled=false;delete nodes[i].report;delete nodes[i].receivedAt;}
    else if(p.action==='enable')nodes[i].enabled=true;
    else if(p.action==='remove'){if(nodes[i].enabled)fail('FLEET_DISABLE_FIRST',409);if(nodeRemovalBlocked(s,nodes[i].id))fail('FLEET_NODE_OWNS_WORK',409);nodes.splice(i,1)}
    else fail('FLEET_ACTION_INVALID');
   }
   if(Buffer.byteLength(JSON.stringify(s))>480000)fail('CATALOG_STORAGE_LIMIT',409);
   return {value:{...view(s,env),target},audit:audit(u,'fleet-'+p.action,target)}
  }));
 }catch(e){const c=e.status?e.message:/^FLEET_[A-Z_]+$/.test(e.message)?e.message:'FLEET_REQUEST_FAILED';return json({error:c},e.status||(c==='FLEET_RATE_LIMIT'?429:c==='FLEET_REQUEST_FAILED'?503:c==='FLEET_NODE_INACTIVE'||c==='FLEET_SIGNATURE_INVALID'?403:400))}
}
