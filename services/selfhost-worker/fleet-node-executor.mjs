// First native node adapter: fresh stateless install only. Internal API,
// locally approved policy/paths/gateway, pre-positioned digest-named NPKG.
// No arbitrary network download, remote commands, or public deployment route.
import {lstat,mkdir,realpath,statfs} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {dispatchSpec,specDigest} from '../../packages/contracts/fleet-dispatch.mjs';
import {prepareRemotePackage} from '../../packages/contracts/fleet-package-admission.mjs';
import {verifyStartGrant,inspectExecution} from '../../packages/contracts/fleet-execution-guard.mjs';
import {shaFile} from '../../packages/contracts/npkg2.mjs';
import {specFrom,activate,releasePath,installerRoutes,assertNative} from './installer-engine.mjs';
import {archivePackage,archivePath} from './release-engine.mjs';
import {command,containerName,checkCapacity,health} from './docker.mjs';
import {verifyPwa} from './app-pwa-check.mjs';
const fail=code=>{throw Error(code)};
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
async function exists(p){try{await lstat(p);return true}catch(e){if(e.code==='ENOENT')return false;throw e}}
async function privateDir(p){const s=await lstat(p);if(!s.isDirectory()||s.isSymbolicLink()||await realpath(p)!==p||s.mode&0o022||(process.getuid&&s.uid!==process.getuid()))fail('FLEET_EXECUTOR_DIRECTORY_UNSAFE')}
export function nativeFleetRuntime({journal,policy,ctx,incoming}){
 const root=resolve(ctx.root),sourceDir=resolve(incoming),call=ctx.call??command,routes=ctx.routes??installerRoutes(ctx.origin),capacity=ctx.capacityCheck??checkCapacity,probe=ctx.probe??health,pwaProbe=ctx.pwaProbe??verifyPwa;
 const staged=new WeakSet();let applied=null;
 const readContainer=async s=>{const v=await call(['inspect','--type','container',containerName(s)]);return v?JSON.parse(v)[0]:null};
 async function prepare(input,{jobId,fence}={}){
  const spec=dispatchSpec(input);if(spec.operation!=='install'||spec.nodeId!==journal.nodeId||typeof jobId!=='string'||!uuid.test(jobId)||!Number.isSafeInteger(fence)||fence<1)fail('FLEET_EXECUTOR_PROFILE');
  await privateDir(root);await privateDir(sourceDir);
  const local=await inspectExecution(journal);if(local.active||fence<=local.watermark)fail('FLEET_EXECUTOR_JOURNAL_BUSY');
  const disk=await statfs(root);if(disk.bavail*disk.bsize<(spec.resources.diskMiB+5120)*1048576)fail('FLEET_EXECUTOR_DISK');
  const archive=archivePath(jobId,root);
  if(!await exists(archive)){const source=join(sourceDir,spec.artifactDigest+'.npkg');const st=await lstat(source);if(!st.isFile()||st.isSymbolicLink()||await realpath(source)!==source||await shaFile(source)!==spec.artifactDigest)fail('FLEET_EXECUTOR_SOURCE');await archivePackage(source,jobId,root)}
  const ast=await lstat(archive);if(!ast.isFile()||ast.isSymbolicLink()||ast.mode&0o077||await realpath(archive)!==archive||await shaFile(archive)!==spec.artifactDigest)fail('FLEET_EXECUTOR_ARCHIVE_MISMATCH');
  const stage=join(root,'staging');await mkdir(stage,{recursive:true,mode:0o700});await privateDir(stage);
  const verified=await prepareRemotePackage({file:archive,policy,spec,prepared:join(stage,'fleet-'+jobId+'-'+fence),baseline:null});
  const s=specFrom(verified.info,policy);
  // Check real host before requesting start. Installer repeats admission.
  if(await exists(releasePath(s,root))||await exists(join(root,'static','apps',s.slug))||await routes.exists(s)||await readContainer(s))fail('FLEET_EXECUTOR_RESOURCE_CONFLICT');
  const img=JSON.parse(await call(['image','inspect',s.image]))[0];if(img?.Architecture!=='amd64'||img.Os!=='linux'||!img.RepoDigests?.includes(s.image))fail('FLEET_EXECUTOR_RUNTIME_IMAGE');
  const ids=(await call(['ps','-aq','--filter','label=np.managed=1','--filter','label=np.instance='+ctx.instance])).split(/\s+/).filter(Boolean);if(ids.length>20)fail('FLEET_EXECUTOR_CAPACITY');
  await capacity(s,ids.length?JSON.parse(await call(['inspect','--type','container',...ids])):[],'/routes');
  const prepared=Object.freeze({jobId,fence,digest:specDigest(spec),s:Object.freeze(s),directory:verified.prepared});staged.add(prepared);return prepared;
 }
 async function apply({spec,prepared,jobId,fence}){
  if(!staged.has(prepared)||prepared.jobId!==jobId||prepared.fence!==fence||prepared.digest!==specDigest(spec))fail('FLEET_EXECUTOR_PREPARED_MISMATCH');
  staged.delete(prepared);
  const state=await inspectExecution(journal);if(state.active?.status!=='INTENT')fail('FLEET_EXECUTOR_INTENT_REQUIRED');
  const g=verifyStartGrant(state.active.envelope,journal.pinnedKey,journal.nodeId,Date.now());
  if(g.jobId!==jobId||g.fence!==fence||specDigest(g.spec)!==prepared.digest)fail('FLEET_EXECUTOR_GRANT_MISMATCH');
  // Error leaves INTENT and no automatic re-execution/cleanup.
  const status=await activate(prepared.s,'install',{...ctx,root,prepared:prepared.directory,routes,call,capacityCheck:capacity,probe,pwaProbe});if(status!=='RUNNING')fail('FLEET_EXECUTOR_RESULT_UNCERTAIN');
  applied=prepared;
 }
 async function observe({spec,jobId,fence}){
  const p=applied;if(!p||p.jobId!==jobId||p.fence!==fence||p.digest!==specDigest(spec))fail('FLEET_EXECUTOR_OBSERVATION_REQUIRED');
  const s=p.s,c=assertNative(await readContainer(s),s,ctx.instance,ctx.hostRoot);
  if(!c.State.Running||!await routes.owned(s))fail('FLEET_EXECUTOR_OBSERVATION_UNCERTAIN');
  await probe(s,'http://'+containerName(s)+':3000');await pwaProbe(s,'http://'+containerName(s)+':3000');await probe(s,ctx.origin);await pwaProbe(s,ctx.origin);
  applied=null;return {outcome:'applied',observedDigest:s.manifestDigest};
 }
 return {prepare,apply,observe};
}
