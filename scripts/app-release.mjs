// Generate metadata from an already signed package; never sign or publish here.
import {readFile,writeFile,stat,mkdtemp,rm} from 'node:fs/promises';
import {resolve,basename,join} from 'node:path';
import {tmpdir} from 'node:os';
import {pathToFileURL} from 'node:url';
import {inspectPackage,extractPackage,shaFile} from '../packages/contracts/npkg2.mjs';
import {releaseDescriptor} from '../packages/contracts/marketplace.mjs';
export async function describeRelease({packageFile,repository,policy,asset=basename(packageFile)}){
 const path=resolve(packageFile),info=await inspectPackage(path,policy),before=await shaFile(path),m=info.index.manifest;
 const dir=await mkdtemp(join(tmpdir(),'ailab-release-review-'));
 try{await extractPackage(path,info,join(dir,'verified'));if(await shaFile(path)!==before)throw Error('MARKET_PACKAGE_CHANGED');
 return releaseDescriptor({format:1,repository,tag:'v'+m.version,asset,appId:m.id,version:m.version,name:m.name,description:m.description,kind:m.kind,keyId:info.keyId,sha256:before,manifestDigest:info.packageDigest,size:(await stat(path)).size,configuration:m.configuration??[]});
 }finally{await rm(dir,{recursive:true,force:true})}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 const [packageFile,repository,policyFile,out,...extra]=process.argv.slice(2);if(!packageFile||!repository||!policyFile||!out||extra.length)throw Error('USAGE: app-release PACKAGE.npkg OWNER/REPO TRUST_POLICY NEW_ailab-release.json');
 const st=await stat(policyFile);if(!st.isFile()||st.size>1024*1024)throw Error('MARKET_POLICY_INVALID');
 const d=await describeRelease({packageFile,repository,policy:JSON.parse(await readFile(policyFile,'utf8'))});await writeFile(out,JSON.stringify(d,null,2)+'\n',{flag:'wx',mode:0o644});console.log(JSON.stringify({release:d,output:out},null,2));
}
