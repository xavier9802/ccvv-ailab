import {getStore} from '../../../lib/store.mjs';
export const runtime='nodejs';
export const dynamic='force-dynamic';
export async function GET(){try{if(!process.env.NP_ADMIN_PASSWORD_HASH||!process.env.NP_SESSION_SECRET||process.env.NP_SESSION_SECRET.length<32||!process.env.NP_PUBLIC_ORIGIN)throw Error('configuration');await getStore().read();return Response.json({status:'ready'},{headers:{'Cache-Control':'no-store'}});}catch{return Response.json({status:'not_ready'},{status:503,headers:{'Cache-Control':'no-store'}});}}
