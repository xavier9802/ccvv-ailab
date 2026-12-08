// Administrator-only local bootstrap. Never run in a business source agent.
// Requires already authenticated gh CLI and explicit --apply for remote writes.
// No key generation, production trust mutation, or secrets in Git.
import {spawnSync} from 'node:child_process';
import {readFile,lstat,writeFile,mkdtemp,rm,realpath} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {createPrivateKey,createPublicKey} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {autoGrant} from '../packages/contracts/app-factory-auto.mjs';
import {approvedRuntime} from '../packages/contracts/app-factory.mjs';
import {validateLicenseReviews} from './app-factory-license.mjs';
import {exportControl} from './app-factory-export-control.mjs';
const fail=c=>{throw Error(c)};
async function secret(path){
 const s=await lstat(path);if(!s.isFile()||s.isSymbolicLink()||(s.mode&0o077)||s.size<1||s.size>65536)fail('FACTORY_BOOTSTRAP_SECRET_FILE');
 return readFile(path);
}
async function readJson(path){const s=await lstat(path);if(!s.isFile()||s.isSymbolicLink()||s.size>1024*1024)fail('FACTORY_BOOTSTRAP_POLICY');return JSON.parse(await readFile(path,'utf8'))}
function command(exe,args,{cwd,input,env=process.env}={}){
 const r=spawnSync(exe,args,{cwd,input,env,encoding:'utf8',timeout:180000,maxBuffer:2*1024*1024,stdio:['pipe','pipe','pipe']});
 // Never print subprocess stderr: it may contain credentials.
 if(r.status!==0)fail('FACTORY_BOOTSTRAP_COMMAND_FAILED:'+exe+':'+args[0]);
 return r.stdout.trim();
}
const gh=(args,options)=>command('gh',args,options);
export async function bootstrap({repository,autoPolicyFile,trustPolicyFile,keyFile,sourceTokenFile,output,licenseReviewsFile,apply=false}){
 if(!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repository??''))fail('FACTORY_BOOTSTRAP_REPO');
 const auto=await readJson(autoPolicyFile),trust=await readJson(trustPolicyFile);
 const reviews=validateLicenseReviews(licenseReviewsFile?await readJson(licenseReviewsFile):[]);
 approvedRuntime(trust);
 if(!Array.isArray(auto.grants)||!auto.grants.length)fail('FACTORY_BOOTSTRAP_EMPTY_GRANTS');
 if(reviews.some(r=>!auto.grants.some(g=>g.appId===r.appId)))fail('FACTORY_BOOTSTRAP_LICENSE_SCOPE');
 const privateKey=await secret(keyFile);let token;
 try{
  token=await secret(sourceTokenFile);
  const k=createPrivateKey(privateKey);if(k.asymmetricKeyType!=='ed25519')fail('FACTORY_BOOTSTRAP_KEY');
  const publicDer=createPublicKey(k).export({format:'der',type:'spki'});
  for(const g of auto.grants){
   autoGrant(auto,{appId:g.appId,repository:g.repository,commit:'a'.repeat(40),version:'1.0.0',requestId:'00000000-0000-4000-8000-000000000001'});
   if(g.repository.toLowerCase()===repository.toLowerCase())fail('FACTORY_BOOTSTRAP_SOURCE_EQUALS_CONTROL');
   const p=(trust.keys??[]).filter(x=>x.id===g.keyId);
   if(p.length!==1||!p[0].appIds?.includes(g.appId)||!createPublicKey(p[0].publicKey).export({format:'der',type:'spki'}).equals(publicDer)||Object.keys(g.capabilities).some(x=>g.capabilities[x]&&p[0][x]!==true))fail('FACTORY_BOOTSTRAP_TRUST_MISMATCH');
  }
  const env={...process.env,GH_TOKEN:token.toString('utf8').trim(),GH_HOST:'github.com',GH_PROMPT_DISABLED:'1'};
  for(const g of auto.grants){
   const r=JSON.parse(gh(['api','repos/'+g.repository],{env}));
   if(r.id!==g.repositoryId||r.full_name!==g.repository||r.default_branch!=='main')fail('FACTORY_BOOTSTRAP_SOURCE_IDENTITY');
  }
  if(!apply)return {status:'PREFLIGHT_PASSED_NO_WRITES',repository,authorizedApps:auto.grants.length};
  // Check local output before remote mutation; no overwrite of existing config.
  try{await lstat(resolve(output));fail('FACTORY_BOOTSTRAP_OUTPUT_EXISTS')}catch(e){if(e.code!=='ENOENT')throw e}
  const d=await mkdtemp(join(await realpath(tmpdir()),'factory-control-bootstrap-'));
  try{
   const root=join(d,'control');await exportControl(root);
   await writeFile(join(root,'policy/auto-sign.json'),JSON.stringify(auto,null,2)+'\n');
   await writeFile(join(root,'policy/installer-trust.json'),JSON.stringify(trust,null,2)+'\n');
   await writeFile(join(root,'policy/license-reviews.json'),JSON.stringify(reviews,null,2)+'\n');
   command('git',['init','-b','main'],{cwd:root});
   command('git',['add','--all'],{cwd:root});
   command('git',['-c','user.name=AILAB Administrator','-c','user.email=ailab-admin@users.noreply.github.com','commit','-m','Provision isolated AILAB app signing controller'],{cwd:root});
   // New repo only. Existing repo causes gh to fail without replacing anything.
   gh(['repo','create',repository,'--private','--source',root,'--push']);
   const r=JSON.parse(gh(['api','repos/'+repository]));
   if(r.private!==true||r.full_name!==repository||r.default_branch!=='main')fail('FACTORY_BOOTSTRAP_REMOTE_IDENTITY');
   gh(['secret','set','APP_FACTORY_SOURCE_READ_TOKEN','--repo',repository],{input:token});
   gh(['secret','set','APP_FACTORY_PUBLISHER_KEY','--repo',repository],{input:privateKey});
   const head=JSON.parse(gh(['api','repos/'+repository+'/commits/main']));
   if(head.sha!==command('git',['rev-parse','HEAD'],{cwd:root}))fail('FACTORY_BOOTSTRAP_HEAD_MISMATCH');
   const config={format:1,controlRepo:repository,controlRepoId:r.id,controlCommit:head.sha};
   await writeFile(resolve(output),JSON.stringify(config,null,2)+'\n',{flag:'wx',mode:0o600});
   return {status:'CONTROL_PROVISIONED_NOT_ACCEPTED',repository,controlCommit:head.sha,config:resolve(output)};
  }finally{await rm(d,{recursive:true,force:true})}
 }finally{privateKey.fill(0);token?.fill(0)}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 const [repository,autoPolicyFile,trustPolicyFile,keyFile,sourceTokenFile,output,...rest]=process.argv.slice(2);
 let apply=false,licenseReviewsFile;
 for(let i=0;i<rest.length;i++){if(rest[i]==='--apply'&&!apply)apply=true;else if(rest[i]==='--reviews'&&!licenseReviewsFile&&rest[i+1])licenseReviewsFile=rest[++i];else fail('FACTORY_BOOTSTRAP_ARGUMENTS')}
 if(!output)fail('USAGE: app-factory-bootstrap REPO AUTO_POLICY TRUST_POLICY APP_PRIVATE_KEY SOURCE_READ_TOKEN_FILE NEW_CONFIG [--reviews FILE] [--apply]');
 console.log(JSON.stringify(await bootstrap({repository,autoPolicyFile,trustPolicyFile,keyFile,sourceTokenFile,output,licenseReviewsFile,apply}),null,2));
}
