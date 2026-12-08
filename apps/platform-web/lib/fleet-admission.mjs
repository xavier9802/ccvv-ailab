import {lstat,realpath,mkdtemp,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {dispatchSpec} from '../../../packages/contracts/fleet-dispatch.mjs';
import {inspectPackage,shaFile,MAX_PACKAGE} from '../../../packages/contracts/npkg2.mjs';
import {prepareRemotePackage} from '../../../packages/contracts/fleet-package-admission.mjs';
const fail=code=>{throw Object.assign(Error(code),{code})};
const hex=/^[a-f0-9]{64}$/;
async function artifact(root,digest){
 if(typeof digest!=='string'||!hex.test(digest))fail('DISPATCH_ARTIFACT_DIGEST');
 const path=join(root,digest+'.npkg'),st=await lstat(path);
 if(!st.isFile()||st.isSymbolicLink()||st.size>MAX_PACKAGE||await realpath(path)!==path||await shaFile(path)!==digest)fail('DISPATCH_ARTIFACT_DIGEST');
 return path;
}
// Both the controller and worker independently verify signed package contents.
// The trusted artifact mount is operator-owned and read-only to the web service.
export async function reviewFleetArtifact({state,input,policy,root='/fleet-artifacts'}){
 const spec=dispatchSpec(input),file=await artifact(root,spec.artifactDigest);
 let baseline=null;
 if(spec.operation==='upgrade'){
  const a=state.dispatch?.assignments?.find(a=>a.appId===spec.appId);
  if(!a||a.nodeId!==spec.nodeId||a.packageDigest!==spec.baselineDigest)fail('DISPATCH_BASELINE_MISMATCH');
  const old=await inspectPackage(await artifact(root,a.artifactDigest),policy),m=old.index.manifest;
  if(old.packageDigest!==a.packageDigest||m.id!==a.appId||m.version!==a.version)fail('DISPATCH_BASELINE_MISMATCH');
  baseline={appId:a.appId,nodeId:a.nodeId,packageDigest:a.packageDigest,keyId:old.keyId,basePath:m.basePath};
 }
 const dir=await mkdtemp(join(tmpdir(),'fleet-admission-'));
 try{
  const checked=await prepareRemotePackage({file,policy,spec,prepared:join(dir,'package'),baseline});
  const basePath=checked.info.index.manifest.basePath;
  if(!/^\/apps\/[a-z][a-z0-9-]{1,39}$/.test(basePath))fail('DISPATCH_PATH_INVALID');
  return {spec,basePath};
 }finally{await rm(dir,{recursive:true,force:true})}
}
