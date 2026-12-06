import {publishSignedReleaseHandler} from '../../../../lib/releases.mjs';
import {getStore} from '../../../../lib/store.mjs';
export const dynamic='force-dynamic';
export const runtime='nodejs';
export const maxDuration=30;
async function serve(req:Request){try{return await publishSignedReleaseHandler(req,getStore());}catch{return Response.json({error:'RELEASE_PUBLISH_UNAVAILABLE'},{status:503,headers:{'Cache-Control':'no-store'}});}}
export const POST=serve;
