// Trusted control runner only. It never imports or executes application code.
import {readFile,writeFile,mkdtemp,rm} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {pathToFileURL} from 'node:url';
import {autoGrant,bindSource,bindManifest,releaseRequest} from '../packages/contracts/app-factory-auto.mjs';
import {signApproved} from './app-factory-sign.mjs';
import {describeRelease} from './app-release.mjs';
import {shaFile} from '../packages/contracts/npkg2.mjs';
const json=async p=>JSON.parse(await readFile(p,'utf8'));
const fail=c=>{throw Error(c)};
const canonical=v=>v&&typeof v==='object'?Array.isArray(v)?v.map(canonical):Object.fromEntries(Object.keys(v).sort().map(k=>[k,canonical(v[k])])):v;
export function bindCommittedManifest(committed,prepared){
 if(JSON.stringify(canonical(committed))!==JSON.stringify(canonical(prepared))||prepared.entrypoint!=='server.js')fail('FACTORY_COMMITTED_MANIFEST_MISMATCH');
 return true;
}
export async function autoSign({request,source,autoPolicy,trustPolicy,trustPolicyFile,prepared,keyFile,out,committedManifest,now=Math.floor(Date.now()/1000)}){
 const grant=autoGrant(autoPolicy,request);bindSource(request,grant,source);
 const m=await json(join(prepared,'manifest.json')),identity=bindManifest(request,grant,m,trustPolicy);
 bindCommittedManifest(committedManifest,m);
 if(JSON.stringify(await json(trustPolicyFile))!==JSON.stringify(trustPolicy))fail('FACTORY_TRUST_CHANGED');
 const reviewSha256=await shaFile(join(prepared,'review.json'));
 const dir=await mkdtemp(join(tmpdir(),'factory-auto-intent-'));
 try{
  const intentFile=join(dir,'intent.json');
  await writeFile(intentFile,JSON.stringify({format:1,appId:m.id,version:m.version,keyId:identity.keyId,reviewSha256,issuedAt:now,expiresAt:now+600}),{flag:'wx',mode:0o600});
  const result=await signApproved({prepared,intentFile,policyFile:trustPolicyFile,keyFile,out});
  return {...result,tag:identity.tag,sourceCommit:request.commit,requestId:request.requestId};
 }finally{await rm(dir,{recursive:true,force:true})}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 const [op,...a]=process.argv.slice(2);
 if(op==='authorize'&&a.length===3){const request=releaseRequest(await json(a[0])),policy=await json(a[1]),source=await json(a[2]),grant=autoGrant(policy,request);bindSource(request,grant,source);console.log(JSON.stringify(grant))}
 else if(op==='sign'&&a.length===8){
  const [requestFile,sourceFile,autoFile,trustPolicyFile,prepared,keyFile,out,committedManifestFile]=a;
  const result=await autoSign({request:await json(requestFile),source:await json(sourceFile),autoPolicy:await json(autoFile),trustPolicy:await json(trustPolicyFile),trustPolicyFile,prepared,keyFile,out,committedManifest:await json(committedManifestFile)});
  console.log(JSON.stringify(result));
 }else if(op==='describe'&&a.length===4){
  const [packageFile,repository,policyFile,out]=a;const d=await describeRelease({packageFile,repository,policy:await json(policyFile)});await writeFile(out,JSON.stringify(d,null,2)+'\n',{flag:'wx'});
 }else fail('FACTORY_AUTO_USAGE');
}
