import {identityHandler} from '../../../../lib/identity.mjs';
import {getStore} from '../../../../lib/store.mjs';
import {platformMaintenance} from '../../../../lib/maintenance.mjs';
export const runtime='nodejs';
export const dynamic='force-dynamic';
async function serve(req:Request,{params}:{params:Promise<{operation:string}>}){try{if(await platformMaintenance(req))return Response.json({error:'PLATFORM_MAINTENANCE'},{status:503});return await identityHandler(req,getStore(),(await params).operation);}catch{return Response.json({error:'IDENTITY_UNAVAILABLE'},{status:503});}}
export const GET=serve;
export const HEAD=serve;
export const POST=serve;
