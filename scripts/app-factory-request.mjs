// Trusted controller input helpers; no application modules are loaded.
import {writeFile,readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {releaseRequest,autoGrant} from '../packages/contracts/app-factory-auto.mjs';
const json=async p=>JSON.parse(await readFile(p,'utf8'));
const semver=/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
export function versionGate(grant,refs,version){
 if(!semver.test(version)||version.length>32)throw Error('FACTORY_VERSION_INVALID');
 const prefix='refs/tags/app-'+grant.slug+'-v';
 const v=version.split('.').map(BigInt);
 for(const ref of refs.trim().split(/\r?\n/).filter(Boolean)){
  if(!ref.startsWith(prefix))throw Error('FACTORY_RELEASE_REF_INVALID');
  const prior=ref.slice(prefix.length);
  if(!semver.test(prior)||prior.length>32)throw Error('FACTORY_RELEASE_REF_INVALID');
  const p=prior.split('.').map(BigInt),i=v.findIndex((n,i)=>n!==p[i]);
  if(i===-1||v[i]<p[i])throw Error('FACTORY_RELEASE_VERSION_NOT_NEW');
 }
 return true;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 const [op,...a]=process.argv.slice(2);
 if(op==='request'&&a.length===1){
  const e=process.env,r=releaseRequest({requestId:e.REQ_ID,repository:e.SOURCE_REPO,commit:e.SOURCE_COMMIT,appId:e.APP_ID,version:e.APP_VERSION});
  await writeFile(a[0],JSON.stringify(r),{flag:'wx'});
 }else if(op==='grant'&&a.length===2){
  console.log(JSON.stringify(autoGrant(await json(a[1]),await json(a[0]))));
 }else if(op==='source'&&a.length===3){
  const p=await json(a[0]),commit=(await readFile(a[1],'utf8')).trim();
  await writeFile(a[2],JSON.stringify({id:p.id,full_name:p.full_name,default_branch:p.default_branch,commit}),{flag:'wx'});
 }else if(op==='version'&&a.length===3){
  versionGate(await json(a[0]),await readFile(a[1],'utf8'),a[2]);
 }else throw Error('FACTORY_REQUEST_USAGE');
}
