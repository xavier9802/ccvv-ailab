// Opt-in dedicated-node runtime adapter. No arbitrary remote command input.
// Local operator provisions immutable incoming packages, trust and node ingress.
// Never use this adapter on the controller's existing installer volume.
import {lstat,readFile,statfs,mkdtemp,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {prepareRemotePackage} from '../../packages/contracts/fleet-package-admission.mjs';
import {inspectPackage,shaFile} from '../../packages/contracts/npkg2.mjs';
import {dispatchSpec,specDigest} from '../../packages/contracts/fleet-dispatch.mjs';
import {activate,cleanupInstall,specFrom,assertNative,releasePath,installerRoutes} from './installer-engine.mjs';
import {switchRelease,sameRelease} from './release-engine.mjs';
import {command,containerName,health} from './docker.mjs';
import {verifyPwa} from './app-pwa-check.mjs';
const fail=code=>{throw Object.assign(Error(code),{code})};
const exists=async p=>{try{await lstat(p);return true}catch(e){if(e.code==='ENOENT')return false;throw e}};
const ROOT='/installer';
const safePolicy=p=>p&&p.enableNativeV5===true;
export function nativeFleetRuntime({nodeId,instance,origin,hostRoot,policy,artifacts='/fleet-artifacts',progress=async()=>{}}){
 if(!/^[a-f0-9]{32}$/.test(instance??'')||!/^\/[a-zA-Z0-9_/-]+$/.test(hostRoot??'')||hostRoot.split('/').includes('..')||!safePolicy(policy))fail('FLEET_RUNTIME_CONFIG');
 const u=new URL(origin);if(u.protocol!=='https:'||u.origin!==origin||u.port||!/^([a-z0-9-]+\.)+[a-z0-9-]+$/.test(u.hostname))fail('FLEET_RUNTIME_ORIGIN');
 if(!/^\/[a-zA-Z0-9_/-]+$/.test(artifacts)||artifacts.split('/').includes('..'))fail('FLEET_RUNTIME_ARTIFACT_ROOT');
 const routes=installerRoutes(origin),ctx={instance,origin,hostRoot,root:ROOT,routes,progress};
 const pending=new Map();
 const fileFor=d=>join(artifacts,d+'.npkg');
 const inspect=async s=>{const v=await command(['inspect','--type','container',containerName(s)]);return v?JSON.parse(v)[0]:null};
 async function running(s){
  const c=assertNative(await inspect(s),s,instance,hostRoot);
  if(!c.State.Running||!await routes.owned(s))fail('FLEET_RUNTIME_NOT_RUNNING');
  const saved=JSON.parse(await readFile(join(releasePath(s),'installer-spec.json'),'utf8'));
  if(!sameRelease(saved,s))fail('FLEET_RUNTIME_SPEC_MISMATCH');
  await health(s,origin,{attempts:3});await verifyPwa(s,origin);
 }
 async function absent(s){
  if(await inspect(s)||await routes.exists(s)||await exists(releasePath(s))||await exists(join(ROOT,'static','apps',s.slug)))fail('FLEET_RUNTIME_ABSENCE_UNPROVEN');
  await health(s,origin,{closed:true,attempts:3});
 }
 function nativeSpec(info){const s=specFrom(info,policy);if(s.kind!=='native'||s.packageFormat!==3||s.database||s.storage||s.configuration||s.dbSchema)fail('FLEET_RUNTIME_PROFILE');return s}
 async function prepare(input){
  const spec=dispatchSpec(input);if(spec.nodeId!==nodeId)fail('FLEET_RUNTIME_NODE');
  const fs=await statfs(ROOT);if(fs.bavail*fs.bsize<(spec.resources.diskMiB+5120)*1048576)fail('FLEET_RUNTIME_DISK');
  // Local staging is controlled by the operator; controller sends no URLs.
  const file=fileFor(spec.artifactDigest),info=await inspectPackage(file,policy),next=nativeSpec(info);
  const dir=await mkdtemp(join(ROOT,'staging','fleet-'));let old=null,oldPrepared=null;
  try{
   let baseline=null;
   if(spec.operation==='upgrade'){
    // Operator stages the previously signed package under its package digest.
    const oldFile=fileFor(spec.baselineDigest),oldInfo=await inspectPackage(oldFile,policy);
    if(oldInfo.packageDigest!==spec.baselineDigest)fail('FLEET_RUNTIME_BASELINE');
    old=nativeSpec(oldInfo);await running(old);
    const oldInput={...spec,operation:'install',baselineDigest:null,version:old.version,packageDigest:oldInfo.packageDigest,artifactDigest:await shaFile(oldFile),resources:{cpuMilli:Math.round(old.cpu*1000),memoryMiB:old.memory,diskMiB:spec.resources.diskMiB}};
    oldPrepared=await prepareRemotePackage({file:oldFile,policy,spec:oldInput,prepared:join(dir,'old'),baseline:null});
    baseline={appId:old.appId,nodeId,packageDigest:old.manifestDigest,keyId:old.keyId,basePath:old.basePath};
   }else await absent(next);
   const verified=await prepareRemotePackage({file,policy,spec,prepared:join(dir,'next'),baseline});
   if(!sameRelease(next,nativeSpec(verified.info)))fail('FLEET_RUNTIME_SPEC_MISMATCH');
   return {dir,spec,next,old,oldPrepared:oldPrepared?.prepared,prepared:verified.prepared,token:randomUUID()};
  }catch(e){await rm(dir,{recursive:true,force:true});throw e}
 }
 async function apply({spec,prepared:p,jobId,fence,progress:report=progress}){
  if(!p||specDigest(p.spec)!==specDigest(spec)||pending.has(jobId)||!Number.isSafeInteger(fence)||fence<1)fail('FLEET_RUNTIME_BINDING');
  pending.set(jobId,{p,fence});
  const taskCtx={...ctx,progress:report};
  if(p.old){await running(p.old);await switchRelease(p.old,p.next,{oldPrepared:p.oldPrepared,newPrepared:p.prepared,ctx:taskCtx});return}
  await absent(p.next);
  let published=false;
  try{await activate(p.next,'install',{...taskCtx,prepared:p.prepared,progress:async step=>{await report(step);if(step==='PUBLISH_ARTIFACT')published=true}})}
  catch(e){if(published){await cleanupInstall(p.next,ctx)}else await absent(p.next);}
 }
 async function observe({spec,jobId,fence}){
  const entry=pending.get(jobId);if(!entry||entry.fence!==fence||specDigest(entry.p.spec)!==specDigest(spec))fail('FLEET_RUNTIME_OBSERVATION_BINDING');
  const {p}=entry;let result;
  try{await running(p.next);result={outcome:'applied',observedDigest:spec.packageDigest}}
  catch{if(p.old){await running(p.old);if(await exists(releasePath(p.next)))fail('FLEET_RUNTIME_TARGET_REMAINS');}else await absent(p.next);result={outcome:'restored',observedDigest:spec.baselineDigest}}
  await rm(p.dir,{recursive:true,force:true});pending.delete(jobId);return result;
 }
 return {prepare,apply,observe};
}
