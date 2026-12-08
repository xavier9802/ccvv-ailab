// Internal transaction adapter. NOT exposed as an HTTP route.
// Authenticated admin admission and maintenance gates must precede activation.
import {randomUUID,createPrivateKey} from 'node:crypto';
import {initialDispatch,expireDispatch,enqueueDispatch,claimDispatch,startDispatch,renewDispatch,finishDispatch,cancelDispatch,reconcileDispatch,acknowledgeRelease,blocksDispatch} from '../../../packages/contracts/fleet-dispatch.mjs';
import {signStartGrant,signTerminalReceipt} from '../../../packages/contracts/fleet-execution-guard.mjs';
import {verifyNodeRequest} from '../../../packages/contracts/fleet-node-request.mjs';
const fail=code=>{throw Object.assign(Error(code),{code})};
const localPending=j=>['UPLOADING','AWAITING_CONFIG','QUEUED','RUNNING','NEEDS_ATTENTION'].includes(j?.status);
export function localConflict(s,appId){return (s.dispatch?.assignments??[]).some(a=>a.appId===appId)||(s.dispatch?.jobs??[]).some(j=>j.appId===appId&&blocksDispatch(j))}
export function localInstallerBlocked(s){return (s.dispatch?.jobs??[]).some(blocksDispatch)}
function bounded(s){if(Buffer.byteLength(JSON.stringify(s))>480000)fail('DISPATCH_CATALOG_LIMIT')}
function audit(actor,action,target,now){return {id:randomUUID(),actor,action,target,createdAt:new Date(now).toISOString()}}
function admin(name){if(typeof name!=='string'||!name.trim()||name.length>80)fail('DISPATCH_ADMIN_REQUIRED')}
export function dispatchService(store,{controllerPrivateKey,clock=Date.now}){
 const key=controllerPrivateKey?.type==='private'?controllerPrivateKey:createPrivateKey(controllerPrivateKey);if(key.asymmetricKeyType!=='ed25519')fail('DISPATCH_CONTROLLER_KEY');
 async function transact(actor,action,fn){
  const result=await store.transact(s=>{const now=clock();s.dispatch=expireDispatch(s.dispatch??initialDispatch(),now);let result;try{result=fn(s,now)}catch(e){if(!/^DISPATCH_[A-Z_]+$/.test(e.code??''))throw e;bounded(s);return {value:{error:e.code}}}s.dispatch=result.state;bounded(s);return {value:{job:result.job??null},audit:audit(actor,action,result.job?.id??'fleet',now)}});
  if(result.error)fail(result.error);return result.job
 }
 // Caller must first review actual signed package. This is an internal interface,
 // not a public API and not itself proof of administrator identity.
 async function queueReviewed(spec,administrator){admin(administrator);return transact(administrator,'dispatch-queue',(s,now)=>{
  if(localPending(s.installerJob)||s.apps.some(a=>a.id===spec.appId)||s.jobs?.some(j=>!['SUCCEEDED','FAILED','CANCELLED'].includes(j.status)))fail('DISPATCH_LOCAL_CONFLICT');return enqueueDispatch(s.dispatch,s.fleetNodes??[],spec,now)
 })}
 async function nodeRequest(e){
  const result=await store.transact(s=>{const now=clock(),node=(s.fleetNodes??[]).find(n=>n.id===e?.request?.nodeId),p=verifyNodeRequest(node,e,now);s.dispatch=expireDispatch(s.dispatch??initialDispatch(),now);node.dispatchCounter=p.counter;
   const x=p.payload;let transition;try{
    if(p.action==='claim')transition=claimDispatch(s.dispatch,s.fleetNodes,p.nodeId,now);
    else if(p.action==='start')transition=startDispatch(s.dispatch,s.fleetNodes,p.nodeId,x.jobId,x.fence,now);
    else if(p.action==='renew')transition=renewDispatch(s.dispatch,s.fleetNodes,p.nodeId,x.jobId,x.fence,now);
    else if(p.action==='finish')transition=finishDispatch(s.dispatch,p.nodeId,x.jobId,x.fence,x.result,now);
    else transition=acknowledgeRelease(s.dispatch,p.nodeId,x.jobId,x.fence,x.receipt,now)
   }catch(e){if(!/^DISPATCH_[A-Z_]+$/.test(e.code??''))throw e;bounded(s);return {value:{error:e.code}}}
   s.dispatch=transition.state;bounded(s);return {value:{job:transition.job,action:p.action,now},audit:audit('node:'+p.nodeId,'dispatch-'+p.action,transition.job?.id??p.nodeId,now)}
  });
  if(result.error)fail(result.error);
  // Signing happens ONLY after the transaction has returned successfully.
  if(result.action==='start')return {job:result.job,grant:signStartGrant(result.job,key,result.now)};
  if(result.action==='finish')return {job:result.job,receipt:signTerminalReceipt(result.job,key)};
  return {job:result.job}
 }
 async function reconcile(id,fence,result,evidence,administrator){admin(administrator);const job=await transact(administrator,'dispatch-reconcile',(s,now)=>reconcileDispatch(s.dispatch,id,fence,result,evidence,now));return {job,receipt:signTerminalReceipt(job,key)}}
 async function cancel(id,administrator){admin(administrator);return transact(administrator,'dispatch-cancel',(s,now)=>cancelDispatch(s.dispatch,id,now))}
 return {queueReviewed,nodeRequest,reconcile,cancel}
}
