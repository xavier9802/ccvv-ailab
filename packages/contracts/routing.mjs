const fail=(code,status=400)=>{throw Object.assign(new Error(code),{status});};
const slugRE=/^[a-z][a-z0-9-]{1,39}$/;
export function validateRouting(r){if(!r||r.mode!=='path'||typeof r.slug!=='string'||!slugRE.test(r.slug)||r.basePath!==`/apps/${r.slug}`||r.pathTransmission!==true)fail('ROUTING_INVALID');return r;}
export function basePath(value=''){if(value!==''&&!/^\/apps\/[a-z][a-z0-9-]{1,39}$/.test(value))fail('BASE_PATH_INVALID');return value;}
export function appPath(base,path='/'){basePath(base);if(typeof path!=='string'||!/^\/(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-]*$/.test(path))fail('APP_PATH_INVALID');return base+path;}
export function publicEntry(a){if(a.managed?.status==='RUNNING')return a.managed.basePath+a.managed.frontend;const r=a.route;return r?.status==='OPERATOR_CONFIRMED'&&r.version===a.version?r.basePath+(r.frontend==='/'?'/':r.frontend):a.url;}
export function changeRoute(state,a,action,input,env){
 const m=a.releases.at(-1)?.manifest;const r=a.route;
 if(action==='route-plan'){
  if(a.archived||!m?.routing)fail('ROUTING_MANIFEST_REQUIRED');const d=validateRouting(m.routing);
  const service=input.service;if(typeof service!=='string'||! /^[a-z][a-z0-9-]{1,62}$/.test(service))fail('ROUTE_SERVICE_INVALID');
  if(r&&(r.basePath!==d.basePath||r.service!==service))fail('ROUTE_RELEASE_REQUIRED',409);
  if(state.apps.some(x=>x.id!==a.id&&(x.route?.basePath===d.basePath||x.managed?.basePath===d.basePath)))fail('ROUTE_CONFLICT',409);
  let origin;try{const u=new URL(env.NP_PUBLIC_ORIGIN);if(u.protocol!=='https:'||u.origin!==env.NP_PUBLIC_ORIGIN||u.username||u.password)throw Error();origin=u.origin;}catch{fail('ROUTE_HTTPS_ORIGIN_REQUIRED');}
  if(input.trusted!==true)fail('TRUSTED_APP_REQUIRED');
  a.route={basePath:d.basePath,service,origin,version:m.version,frontend:m.entrypoints.frontend,healthPath:appPath(d.basePath,m.runtime.healthCheck),status:'PENDING',updatedAt:new Date().toISOString()};
 }else if(action==='route-confirm'){
  if(!r||a.archived||r.status!=='PENDING'||!m?.routing||r.basePath!==m.routing.basePath||r.version!==m.version||r.origin!==env.NP_PUBLIC_ORIGIN)fail('ROUTE_PLAN_REQUIRED');
  if(input.attested!==true)fail('ROUTE_ATTESTATION_REQUIRED');r.status='OPERATOR_CONFIRMED';r.updatedAt=new Date().toISOString();
 }else if(action==='route-unpublish'){if(!r)fail('ROUTE_PLAN_REQUIRED');r.status='PENDING';r.updatedAt=new Date().toISOString();}
 else if(action==='route-release'){if(!r||r.status==='OPERATOR_CONFIRMED'||input.removed!==true)fail('ROUTE_REMOVAL_ATTESTATION_REQUIRED');delete a.route;}
 else fail('ROUTE_OPERATION_UNSUPPORTED');
}

/**
 * Resolve the app-owned administration entrypoint.
 * Managed and attested path-routed apps use the platform gateway; ordinary
 * registered apps fall back to their own HTTPS origin. Apps own their auth.
 */
export function adminEntry(a){
 if(a?.installer){
  const entry=typeof a.adminPath==='string'&&a.adminPath?a.adminPath:a.installer.adminPath;
  if(typeof entry!=='string')return null;
  try{return a.managed?.status==='RUNNING'?appPath(a.installer.basePath,entry):null;}catch{return null;}
 }
 if(typeof a?.adminPath==='string'&&a.adminPath){
  try{
   if(a.adminPath.startsWith('/')){
    const u=new URL(a.url);
    if(u.username||u.password||u.protocol!=='https:'&&!(u.protocol==='http:'&&['localhost','127.0.0.1'].includes(u.hostname)))return null;
    return u.origin+appPath('',a.adminPath);
   }
   const u=new URL(a.adminPath);
   if(u.username||u.password||u.protocol!=='https:'&&!(u.protocol==='http:'&&['localhost','127.0.0.1'].includes(u.hostname)))return null;
   return u.toString();
  }catch{return null;}
 }
 const m=a?.releases?.at(-1)?.manifest,entry=m?.entrypoints?.admin;
 if(typeof entry!=='string')return null;
 try{
  if(a.managed)return a.managed.status==='RUNNING'?appPath(a.managed.basePath,entry):null;
  const r=a.route;
  if(r?.status==='OPERATOR_CONFIRMED'&&r.version===a.version)return appPath(r.basePath,entry);
  const u=new URL(a.url);
  if(u.username||u.password||u.protocol!=='https:'&&!(u.protocol==='http:'&&['localhost','127.0.0.1'].includes(u.hostname)))return null;
  const base=m.routing?.basePath;
  const alreadyAtBase=typeof base==='string'&&(u.pathname===base||u.pathname===base+'/');
  return u.origin+(alreadyAtBase?appPath(base,entry):entry);
 }catch{return null;}
}
