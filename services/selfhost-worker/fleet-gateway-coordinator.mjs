import {randomUUID} from 'node:crypto';
import {fleetRoutePlan,publishFleetRoute} from './fleet-gateway.mjs';
import {blocksDispatch} from '../../packages/contracts/fleet-dispatch.mjs';
const fail=code=>{throw Object.assign(Error(code),{code})};
const pending=j=>['UPLOADING','AWAITING_CONFIG','QUEUED','RUNNING','NEEDS_ATTENTION'].includes(j?.status);
const audit=(action,target)=>({id:randomUUID(),actor:'fleet-gateway-worker',action,target,createdAt:new Date().toISOString()});
function bounded(s){if(Buffer.byteLength(JSON.stringify(s))>480000)fail('FLEET_GATEWAY_CATALOG_LIMIT')}
function checked(s,input){
 const p=fleetRoutePlan(s,input),reservation=(s.fleetPaths??[]).find(r=>r.appId===p.appId);
 if(!reservation||reservation.basePath!==p.spec.basePath||reservation.nodeId!==p.nodeId)fail('FLEET_GATEWAY_PATH_NOT_RESERVED');
 return p;
}
// Dedicated trusted operator/worker only. Reservation survives process crash;
// never expire automatically or overwrite an ambiguous filesystem mutation.
export async function coordinateFleetRoute({store,input,dir='/routes',maintenance,probe,pwaProbe}){
 if(typeof maintenance!=='function'||await maintenance())fail('FLEET_GATEWAY_MAINTENANCE');
 const id=randomUUID();
 const {plan,previous}=await store.transact(s=>{
  if(s.fleetGatewayOperation||pending(s.installerJob)||(s.jobs??[]).some(j=>!['SUCCEEDED','FAILED','CANCELLED'].includes(j.status))||(s.dispatch?.jobs??[]).some(blocksDispatch))fail('FLEET_GATEWAY_BUSY');
  const plan=checked(s,input),previous=(s.fleetRoutes??[]).find(r=>r.appId===plan.appId)??null;
  if((s.fleetRoutes??[]).some(r=>r.name===plan.name&&r.appId!==plan.appId))fail('FLEET_GATEWAY_PATH_CONFLICT');
  s.fleetGatewayOperation={id,appId:plan.appId,nodeId:plan.nodeId,fence:plan.fence,basePath:plan.spec.basePath,startedAt:Date.now(),plan,previous};bounded(s);
  return {value:{plan,previous},audit:audit('fleet-route-reserve',plan.appId)};
 });
 const revalidate=async p=>{
  if(await maintenance())return false;
  const s=await store.read();if(s.fleetGatewayOperation?.id!==id)return false;
  try{return JSON.stringify(checked(s,input))===JSON.stringify(p)}catch{return false}
 };
 // Any error leaves catalog reservation for operator reconciliation, even if
 // file rollback succeeded. This is intentionally conservative for the pilot.
 const result=await publishFleetRoute({plan,previous,dir,revalidate,...(probe?{probe}:{}),...(pwaProbe?{pwaProbe}:{})});
 return store.transact(s=>{
  if(s.fleetGatewayOperation?.id!==id||JSON.stringify(checked(s,input))!==JSON.stringify(plan))fail('FLEET_GATEWAY_RECONCILIATION_REQUIRED');
  s.fleetRoutes=[...(s.fleetRoutes??[]).filter(r=>r.appId!==plan.appId),plan];
  delete s.fleetGatewayOperation;bounded(s);
  return {value:result,audit:audit('fleet-route-publish',plan.appId)};
 });
}
