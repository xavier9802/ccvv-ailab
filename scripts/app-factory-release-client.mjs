// Agent-side request/download only. gh auth must be separately provisioned with
// Actions write + Contents read on the private controller, never Contents write.
import {spawnSync} from 'node:child_process';
import {mkdir,writeFile,readFile,lstat,readdir} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {releaseRequest} from '../packages/contracts/app-factory-auto.mjs';
import {inspectPackage,extractPackage,shaFile} from '../packages/contracts/npkg2.mjs';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
const fail=c=>{throw Error(c)};
const json=async p=>{const s=await lstat(p);if(!s.isFile()||s.isSymbolicLink()||s.size>1024*1024)fail('FACTORY_CLIENT_FILE');return JSON.parse(await readFile(p,'utf8'))};
function gh(args,input){
 const r=spawnSync('gh',args,{input,encoding:'utf8',timeout:60000,maxBuffer:2*1024*1024,env:{...process.env,GH_PROMPT_DISABLED:'1',GH_HOST:'github.com'},stdio:['pipe','pipe','pipe']});
 if(r.status!==0)fail('FACTORY_CONTROLLER_REQUEST_FAILED');
 return r.stdout;
}
export function clientConfig(c){
 if(!c||Object.keys(c).sort().join(',')!=='controlCommit,controlRepo,controlRepoId,format'||c.format!==1||!(/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/).test(c.controlRepo??'')||!Number.isSafeInteger(c.controlRepoId)||c.controlRepoId<1||!(/^[a-f0-9]{40}$/).test(c.controlCommit??''))fail('FACTORY_CONTROLLER_CONFIG');
 return c;
}
function api(call,path){return JSON.parse(call(['api',path]))}
export async function checkController(c,call=gh){
 clientConfig(c);
 const repo=api(call,'repos/'+c.controlRepo),head=api(call,'repos/'+c.controlRepo+'/commits/main');
 if(repo.id!==c.controlRepoId||repo.full_name!==c.controlRepo||repo.private!==true||repo.default_branch!=='main'||head.sha!==c.controlCommit)fail('FACTORY_CONTROLLER_IDENTITY');
 return true;
}
export function matchingRun(runs,request,c){
 const rows=runs.filter(r=>r.display_title==='app-sign '+request.requestId);
 if(rows.length>1)fail('FACTORY_DUPLICATE_REQUEST');
 const r=rows[0];if(!r)return null;
 if(!Number.isSafeInteger(r.id)||r.head_sha!==c.controlCommit||r.head_branch!=='main'||r.event!=='workflow_dispatch')fail('FACTORY_RUN_IDENTITY');
 return r;
}
export async function requestRelease({config,repository,commit,appId,version,output,call=gh}){
 const c=clientConfig(config),r=releaseRequest({repository,commit,appId,version,requestId:randomUUID()});
 await checkController(c,call);
 const dest=resolve(output);await mkdir(dest,{mode:0o700});
 // Save before dispatch: ambiguous network response must not create a second request.
 await writeFile(join(dest,'request.json'),JSON.stringify({config:c,request:r},null,2)+'\n',{flag:'wx',mode:0o600});
 call(['api','-X','POST','repos/'+c.controlRepo+'/actions/workflows/app-sign.yml/dispatches','--input','-'],JSON.stringify({ref:'main',inputs:{request_id:r.requestId,source_repo:r.repository,source_commit:r.commit,app_id:r.appId,version:r.version}}));
 return {status:'REQUESTED_NOT_SIGNED',requestId:r.requestId,output:dest};
}
export async function fetchRelease({output,policy,call=gh,waitMs=30*60*1000,sleep=ms=>new Promise(r=>setTimeout(r,ms)),clock=Date.now}){
 const dest=resolve(output),saved=await json(join(dest,'request.json')),c=clientConfig(saved.config),r=releaseRequest(saved.request);
 const endpoint='repos/'+c.controlRepo+'/actions/workflows/app-sign.yml/runs?branch=main&event=workflow_dispatch&per_page=50';
 const end=clock()+waitMs;let found;
 do{
  found=matchingRun(api(call,endpoint).workflow_runs??[],r,c);
  if(found?.status==='completed')break;
  if(clock()>=end)fail('FACTORY_RELEASE_PENDING_RESUME:'+r.requestId);
  await sleep(5000);
 }while(true);
 if(found.conclusion!=='success')fail('FACTORY_RELEASE_RUN_FAILED:'+found.id);
 const out=join(dest,'signed');await mkdir(out,{mode:0o700});
 try{
  call(['run','download',String(found.id),'--repo',c.controlRepo,'--name','ailab-signed-app','--dir',out]);
  if((await readdir(out)).sort().join(',')!=='app.npkg,app.npkg.sha256,sign-result.json')fail('FACTORY_RELEASE_FILES');
  const report=await json(join(out,'sign-result.json')),file=join(out,'app.npkg'),s=await lstat(file);
  if(!s.isFile()||s.isSymbolicLink())fail('FACTORY_RELEASE_FILES');
  const info=await inspectPackage(file,policy),digest=await shaFile(file),m=info.index.manifest;
  if(m.id!==r.appId||m.version!==r.version||report.requestId!==r.requestId||report.sourceCommit!==r.commit||report.sha256!==digest||report.packageDigest!==info.packageDigest||report.keyId!==info.keyId||report.status!=='SIGNED_NOT_DEPLOYED')fail('FACTORY_RELEASE_BINDING');
  const checksum=await readFile(join(out,'app.npkg.sha256'),'utf8');if(checksum.trim()!==digest+'  app.npkg')fail('FACTORY_RELEASE_CHECKSUM');
  const temp=await mkdtemp(join(tmpdir(),'factory-release-check-'));
  try{await extractPackage(file,info,join(temp,'verified'));if(await shaFile(file)!==digest)fail('FACTORY_RELEASE_CHANGED')}finally{await rm(temp,{recursive:true,force:true})}
  return {status:'VERIFIED_PACKAGE_NOT_DEPLOYED',appId:m.id,version:m.version,sourceCommit:r.commit,runId:found.id,sha256:digest,package:file};
 }catch(e){await rm(out,{recursive:true,force:true});throw e}
}
export async function releaseFromFiles(args){
 const [configFile,repository,commit,appId,version,policyFile,output]=args;
 const config=await json(configFile),policy=await json(policyFile);
 await requestRelease({config,repository,commit,appId,version,output});
 return fetchRelease({output,policy});
}
export async function resumeFromFiles(output,policyFile){return fetchRelease({output,policy:await json(policyFile)})}
