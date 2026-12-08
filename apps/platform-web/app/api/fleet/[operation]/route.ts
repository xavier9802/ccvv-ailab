import {fleetHandler} from '../../../../lib/node-fleet.mjs';
import {getStore} from '../../../../lib/store.mjs';
import {platformMaintenance} from '../../../../lib/maintenance.mjs';
export const runtime='nodejs';export const dynamic='force-dynamic';
async function serve(req:Request,{params}:{params:Promise<{operation:string}>}){try{if(await platformMaintenance(req))return Response.json({error:'PLATFORM_MAINTENANCE'},{status:503});return await fleetHandler(req,getStore(),(await params).operation);}catch{return Response.json({error:'FLEET_UNAVAILABLE'},{status:503});}}
export const GET=serve;export const POST=serve;
