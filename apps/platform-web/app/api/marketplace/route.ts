import {marketplaceHandler} from '../../../lib/marketplace.mjs';
import {getStore} from '../../../lib/store.mjs';
import {platformMaintenance} from '../../../lib/maintenance.mjs';
export const runtime='nodejs';export const dynamic='force-dynamic';
async function serve(req:Request){try{if(await platformMaintenance(req))return Response.json({error:'PLATFORM_MAINTENANCE'},{status:503});return await marketplaceHandler(req,getStore());}catch{return Response.json({error:'MARKET_UNAVAILABLE'},{status:503});}}
export const GET=serve;export const POST=serve;
