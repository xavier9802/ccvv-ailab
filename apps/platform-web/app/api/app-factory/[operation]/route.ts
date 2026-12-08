import {factoryGateway} from '../../../../lib/app-factory-gateway.mjs';
import {getStore} from '../../../../lib/store.mjs';
import {platformMaintenance} from '../../../../lib/maintenance.mjs';
export const runtime='nodejs';
export const dynamic='force-dynamic';
async function serve(req:Request,{params}:{params:Promise<{operation:string}>}){try{if(await platformMaintenance(req))return Response.json({error:'PLATFORM_MAINTENANCE'},{status:503,headers:{'Cache-Control':'no-store'}});return await factoryGateway(req,getStore(),(await params).operation);}catch{return Response.json({error:'FACTORY_UNAVAILABLE'},{status:503,headers:{'Cache-Control':'no-store'}});}}
export const GET=serve;
export const POST=serve;
