import {updateHandler} from '../../../lib/updates.mjs';
import {getStore} from '../../../lib/store.mjs';
export const dynamic='force-dynamic';
export const runtime='nodejs';
async function serve(req:Request){try{return await updateHandler(req,getStore());}catch{return Response.json({error:'UPDATER_UNAVAILABLE'},{status:503});}}
export const GET=serve;
export const POST=serve;
