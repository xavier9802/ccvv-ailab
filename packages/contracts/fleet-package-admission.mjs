// Restricted remote runtime preflight: stateless NPKG3 only. No network,
// shell or Docker operations. Actual host capacity and baseline health still
// need verification before the node asks for a start permit.
import {lstat,realpath,rm} from 'node:fs/promises';
import {resolve} from 'node:path';
import {inspectPackage,extractPackage,shaFile,MAX_PACKAGE} from './npkg2.mjs';
import {dispatchSpec} from './fleet-dispatch.mjs';
const fail=code=>{throw Object.assign(Error(code),{code})};
export async function prepareRemotePackage({file,policy,spec:input,prepared,baseline}){
 const spec=dispatchSpec(input),path=resolve(file),st=await lstat(path);
 if(!st.isFile()||st.isSymbolicLink()||st.size>MAX_PACKAGE||await realpath(path)!==path)fail('DISPATCH_PACKAGE_PATH');
 if(await shaFile(path)!==spec.artifactDigest)fail('DISPATCH_ARTIFACT_DIGEST');
 const info=await inspectPackage(path,policy),m=info.index.manifest;
 if(info.index.format!==3||m.kind!=='native'||m.platform!=='0.5.x'||m.arch!=='linux/amd64'||m.stateless!==true||m.database||m.storage||m.configuration||m.dbSchema||!m.pwa)fail('DISPATCH_STATELESS_PROFILE');
 if(m.id!==spec.appId||m.version!==spec.version||info.packageDigest!==spec.packageDigest||m.memoryMiB!==spec.resources.memoryMiB||Math.round(m.cpu*1000)!==spec.resources.cpuMilli)fail('DISPATCH_PACKAGE_BINDING');
 const publishers=(policy.keys??[]).filter(k=>k.id===info.keyId&&Array.isArray(k.appIds)&&k.appIds.includes(m.id));
 if(policy.enableNativeV5!==true||publishers.length!==1||typeof policy.runtimes?.[m.runtime]!=='string'||!policy.runtimes[m.runtime].endsWith('@sha256:'+m.runtimeDigest))fail('DISPATCH_RUNTIME_TRUST');
 if(spec.operation==='install'?baseline!==null:!baseline||baseline.appId!==spec.appId||baseline.nodeId!==spec.nodeId||baseline.packageDigest!==spec.baselineDigest||baseline.keyId!==info.keyId||baseline.basePath!==m.basePath)fail('DISPATCH_BASELINE_MISMATCH');
 const raw=info.index.files.reduce((n,f)=>n+(f.size??0),0);
 if(Math.ceil((raw+2*st.size)/1048576)>spec.resources.diskMiB)fail('DISPATCH_DISK_RESERVATION');
 const dest=resolve(prepared);let extracted=false;
 try{await extractPackage(path,info,dest);extracted=true;if(await shaFile(path)!==spec.artifactDigest)fail('DISPATCH_ARTIFACT_CHANGED');return {spec,info,prepared:dest,runtime:policy.runtimes[m.runtime]}}
 catch(e){if(extracted)await rm(dest,{recursive:true,force:true});throw e}
}
