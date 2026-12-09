import {localConflict,localInstallerBlocked} from '../../../packages/contracts/fleet-dispatch.mjs';
import {randomUUID} from 'node:crypto';
import {actor,fail} from './catalog.mjs';
import {pending,rememberJob,publicInstallerJob} from './installer.mjs';
import {releaseDescriptor,marketPlan,verifyMarketJob} from '../../../packages/contracts/marketplace.mjs';
import {canonicalEqual} from '../../../packages/contracts/selfhost.mjs';
import {discoverRelease} from '../../../packages/contracts/marketplace-fetch.mjs';
import {validateConfigEnvelope} from '../../../packages/contracts/config-envelope.mjs';
const json=(v,status=200)=>Response.json(v,{status,headers:{'Cache-Control':'no-store'}});
const cookie=req=>req.headers.get('cookie')?.split(';').map(s=>s.trim()).find(s=>s.startsWith('np_session='))?.slice(11);
const admin=(s,req,env)=>{const u=actor(s,cookie(req),env);if(u?.role!=='admin')fail('FORBIDDEN',403);return u};
const audit=(u,action,target)=>({id:randomUUID(),actor:u.name,action,target,createdAt:new Date().toISOString()});
async function body(req){if(req.headers.get('content-type')?.split(';')[0]!=='application/json')fail('MARKET_JSON_REQUIRED',415);let n=0,parts=[];for await(const b of req.body??[]){n+=b.length;if(n>768*1024)fail('BODY_TOO_LARGE',413);parts.push(b)}let v;try{v=JSON.parse(Buffer.concat(parts).toString())}catch{fail('INVALID_JSON')}if(!v||typeof v!=='object'||Array.isArray(v))fail('INVALID_JSON');return v}
const enabled=env=>env.NP_INSTALLER_ENABLED==='true'&&env.NP_MANAGED_ENABLED!=='true'&&env.NP_STORAGE==='postgres';
let discoveryBusy=false;
export async function marketplaceHandler(req,store,env=process.env,{discover=discoverRelease}={}){
 try{
  if(!env.NP_SESSION_SECRET||env.NP_SESSION_SECRET.length<32||!env.NP_ADMIN_PASSWORD_HASH)fail('AUTH_NOT_CONFIGURED',503);
  const state=await store.read();admin(state,req,env);
  if(req.method==='GET')return json({enabled:enabled(env),releases:(state.marketplace??[]).map(r=>({...r,plan:marketPlan(state,r.release)})),job:publicInstallerJob(state.installerJob),configKey:state.installerConfigKey??null});
  if(req.method!=='POST'||req.headers.get('origin')!==env.NP_PUBLIC_ORIGIN)fail('ORIGIN_REJECTED',403);
  const p=await body(req);
  if(p.action==='preview')return json({release:releaseDescriptor(p.release)});
  if(p.action==='discover'){if(discoveryBusy)fail('MARKET_DISCOVERY_BUSY',429);discoveryBusy=true;try{return json({release:await discover(p.repository)})}finally{discoveryBusy=false}}
  return json(await store.transact(s=>{const u=admin(s,req,env),rows=s.marketplace??=[],job=s.installerJob;let value={ok:true},target='';
   if(p.action==='publish'){
    if(p.confirmed!==true)fail('MARKET_REVIEW_REQUIRED');const release=releaseDescriptor(p.release);
    const same=rows.find(r=>r.release.appId===release.appId&&r.release.version===release.version);
    if(same){if(!canonicalEqual(same.release,release))fail('MARKET_IMMUTABLE_VERSION',409);if(!same.enabled)fail('MARKET_WITHDRAWN_VERSION',409);return {value:same}}
    if(rows.length>=60)fail('MARKET_CATALOG_LIMIT',409);
    // A publisher change requires explicit manual/offline installation and
    // separate review, not a marketplace source switch.
    if(rows.some(r=>r.release.appId===release.appId&&(r.release.repository!==release.repository||r.release.keyId!==release.keyId)))fail('MARKET_PUBLISHER_CONFLICT',409);
    const row={id:randomUUID(),enabled:true,release,publishedAt:new Date().toISOString()};rows.push(row);target=row.id;value=row;
   }else if(p.action==='withdraw'){
    const row=rows.find(r=>r.id===p.id);if(!row)fail('MARKET_RELEASE_NOT_FOUND',404);if(pending(job)&&job.marketId===row.id)fail('INSTALLER_BUSY',409);row.enabled=false;target=row.id;
   }else if(p.action==='begin'){
    if(!enabled(env))fail('INSTALLER_DISABLED',503);if(pending(job))fail('INSTALLER_BUSY',409);if(p.confirmed!==true)fail('MARKET_INSTALL_CONFIRMATION_REQUIRED');
    const row=rows.find(r=>r.id===p.id&&r.enabled===true);if(!row)fail('MARKET_RELEASE_NOT_FOUND',404);
    const d=releaseDescriptor(row.release);if(localInstallerBlocked(s)||localConflict(s,d.appId))fail('FLEET_INSTALLER_CONFLICT',409);const plan=marketPlan(s,d);if(!plan.operation)fail(plan.reason,409);
    rememberJob(s);s.installerJob={id:randomUUID(),status:'AWAITING_CONFIG',...plan,marketId:row.id,marketRelease:d,manifestDigest:d.manifestDigest,size:d.size,createdAt:new Date().toISOString(),expiresAt:new Date(Date.now()+600000).toISOString()};target=s.installerJob.id;value=publicInstallerJob(s.installerJob);
   }else if(['submit','cancel'].includes(p.action)){
    if(job?.id!==p.id||!job.marketId||job.status!=='AWAITING_CONFIG')fail('MARKET_JOB_CONFLICT',409);target=job.id;
    if(p.action==='cancel'){job.status='CANCELLED';value=publicInstallerJob(job)}
    else{
     if(!enabled(env))fail('INSTALLER_DISABLED',503);if(Date.parse(job.expiresAt)<=Date.now())fail('MARKET_JOB_EXPIRED',409);if(p.confirmed!==true)fail('MARKET_INSTALL_CONFIRMATION_REQUIRED');
     const d=verifyMarketJob(s,job);
     if(p.configEnvelope!==undefined){if(!d.configuration.length||!s.installerConfigKey)fail('APP_CONFIG_INGRESS_DISABLED',409);try{validateConfigEnvelope(p.configEnvelope)}catch{fail('APP_CONFIG_ENVELOPE_INVALID')}if(p.configEnvelope.keyId!==s.installerConfigKey.id||p.configEnvelope.digest!==d.manifestDigest)fail('APP_CONFIG_ENVELOPE_BINDING_MISMATCH',409);job.configEnvelope=p.configEnvelope}
     else if(d.configuration.length&&p.useExistingConfig!==true)fail('MARKET_CONFIGURATION_REQUIRED');
     job.status='QUEUED';value=publicInstallerJob(job);
    }
   }else fail('MARKET_ACTION_INVALID');
   if(Buffer.byteLength(JSON.stringify(s))>480000)fail('CATALOG_STORAGE_LIMIT',409);return {value,audit:audit(u,'market-'+p.action,target)}
  }));
 }catch(e){const code=e.status?e.message:/^(MARKET|APP_CONFIG|HOST_DISK)_[A-Z_]+$/.test(e.message)?e.message:'MARKET_REQUEST_FAILED';return json({error:code},e.status||(code==='MARKET_REQUEST_FAILED'?503:400))}
}
