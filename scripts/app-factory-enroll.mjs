// Administrator-only publisher enrollment. Generates a new application key
// locally; never edits the production policy or uses the platform OTA key.
import {lstat,readFile,mkdir,writeFile,rm,realpath} from 'node:fs/promises';
import {join,resolve,dirname} from 'node:path';
import {generateKeyPairSync,createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {approvedRuntime} from '../packages/contracts/app-factory.mjs';
import {autoGrant} from '../packages/contracts/app-factory-auto.mjs';
const fail=c=>{throw Error(c)};
const digest=b=>createHash('sha256').update(b).digest('hex');
const caps={allowConfiguration:false,allowDatabase:false,allowDbSchema:false,allowStatefulUpgrade:false,allowStorage:false};
export async function prepareEnrollment({policyFile,repositoryFile,appId,slug,keyId,destination}){
 const st=await lstat(policyFile);if(!st.isFile()||st.isSymbolicLink()||st.size>1024*1024)fail('FACTORY_ENROLL_POLICY_FILE');
 const raw=await readFile(policyFile),policy=JSON.parse(raw),runtimeDigest=approvedRuntime(policy);
 if(!Array.isArray(policy.keys)||policy.keys.some(k=>!k||typeof k.id!=='string')||new Set(policy.keys.map(k=>k.id)).size!==policy.keys.length)fail('FACTORY_ENROLL_POLICY_KEYS');
 const rs=await lstat(repositoryFile);if(!rs.isFile()||rs.isSymbolicLink()||rs.size>1024*1024)fail('FACTORY_ENROLL_REPO_FILE');
 const repo=JSON.parse(await readFile(repositoryFile,'utf8'));
 if(repo.private!==true||repo.default_branch!=='main'||!Number.isSafeInteger(repo.id)||repo.id<1)fail('FACTORY_ENROLL_REPO_IDENTITY');
 const grant={appId,slug,keyId,repository:repo.full_name,repositoryId:repo.id,capabilities:{...caps}};
 const auto={format:1,grants:[grant]};
 autoGrant(auto,{appId,repository:repo.full_name,commit:'a'.repeat(40),version:'1.0.0',requestId:'00000000-0000-4000-8000-000000000001'});
 if(policy.keys.some(k=>k.id===keyId||k.appIds?.includes(appId)||k.idPrefixes?.some(p=>appId.startsWith(p))))fail('FACTORY_ENROLL_EXISTING_AUTHORIZATION');
 const root=resolve(destination);if(await realpath(dirname(root))!==dirname(root))fail('FACTORY_ENROLL_DESTINATION');
 await mkdir(root,{mode:0o700});
 let secret;
 try{
  const pair=generateKeyPairSync('ed25519');secret=Buffer.from(pair.privateKey.export({type:'pkcs8',format:'pem'}),'utf8');
  const publisher={id:keyId,publicKey:pair.publicKey.export({type:'spki',format:'pem'}),appIds:[appId],...caps};
  const candidate={...policy,keys:[...policy.keys,publisher]};
  const candidateRaw=JSON.stringify(candidate,null,2)+'\n';
  await writeFile(join(root,'publisher.pem'),secret,{flag:'wx',mode:0o600});
  await writeFile(join(root,'installer-trust.candidate.json'),candidateRaw,{flag:'wx',mode:0o600});
  await writeFile(join(root,'auto-sign.json'),JSON.stringify(auto,null,2)+'\n',{flag:'wx',mode:0o600});
  const plan={status:'CANDIDATE_NOT_APPROVED_NOT_APPLIED',appId,slug,keyId,repository:repo.full_name,repositoryId:repo.id,runtimeDigest,baselineSha256:digest(raw),candidateSha256:digest(candidateRaw),publisherFingerprint:digest(pair.publicKey.export({type:'spki',format:'der'})),change:'append one exact app-scoped publisher; preserve existing runtime and all keys'};
  await writeFile(join(root,'enrollment.json'),JSON.stringify(plan,null,2)+'\n',{flag:'wx',mode:0o600});
  return plan;
 }catch(e){await rm(root,{recursive:true,force:true});throw e}
 finally{if(Buffer.isBuffer(secret))secret.fill(0)}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 const [policyFile,repositoryFile,appId,slug,keyId,destination,...extra]=process.argv.slice(2);
 if(!destination||extra.length)fail('USAGE: app-factory-enroll EXPORTED_TRUST SOURCE_REPO_METADATA APP_ID SLUG KEY_ID NEW_SECURE_DIR');
 console.log(JSON.stringify(await prepareEnrollment({policyFile,repositoryFile,appId,slug,keyId,destination}),null,2));
}
