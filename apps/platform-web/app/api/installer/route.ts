import {platformMaintenance} from '../../../lib/maintenance.mjs';
import {installerHandler} from '../../../lib/installer.mjs';
import {getStore} from '../../../lib/store.mjs';
export const dynamic='force-dynamic';
export const runtime='nodejs';
async function serve(req:Request){try{if(await platformMaintenance(req))return Response.json({error:'PLATFORM_MAINTENANCE'},{status:503,headers:{'Cache-Control':'no-store'}});return await installerHandler(req,getStore());}catch{return Response.json({error:'STORAGE_NOT_CONFIGURED'},{status:503});}}
export const GET=serve;
export const POST=serve;
