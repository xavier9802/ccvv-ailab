// Trusted signer entrypoint. Run in separately provisioned environment only.
// Approval must originate from trusted control, never the application or agent.
import {open,realpath} from 'node:fs/promises';
import {constants} from 'node:fs';
import {resolve,relative,isAbsolute,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {seal} from './native-builder.mjs';
import {validateFactoryManifest} from '../packages/contracts/app-factory.mjs';
const fail=c=>{throw Error(c)};
const hex=/^[a-f0-9]{64}$/;
const inside=(a,b)=>{const r=relative(a,b);return r===''||!isAbsolute(r)&&r!=='..'&&!r.startsWith('../')};
async function jsonFile(path,privateFile=false){
 const f=await open(path,constants.O_RDONLY|constants.O_NOFOLLOW);
 try{const st=await f.stat();if(!st.isFile()||st.size>65536||(privateFile&&(st.mode&0o077)))fail('FACTORY_SIGN_CONTROL_FILE');return JSON.parse(await f.readFile('utf8'))}finally{await f.close()}
}
export function validateSigningIntent(i,m,now=Math.floor(Date.now()/1000)){
 validateFactoryManifest(m);
 if(!i||Object.keys(i).sort().join(',')!=='appId,expiresAt,format,issuedAt,keyId,reviewSha256,version'||i.format!==1||i.appId!==m.id||i.version!==m.version||typeof i.reviewSha256!=='string'||!hex.test(i.reviewSha256)||typeof i.keyId!=='string'||!/^[A-Za-z0-9_-]{1,64}$/.test(i.keyId)||!Number.isSafeInteger(i.issuedAt)||!Number.isSafeInteger(i.expiresAt)||i.issuedAt>now||i.expiresAt<=now||i.expiresAt-i.issuedAt>86400)fail('FACTORY_SIGN_INTENT_INVALID');
 return i;
}
export async function signApproved({prepared,intentFile,policyFile,keyFile,out}){
 const root=await realpath(resolve(prepared));
 for(const path of [intentFile,policyFile,keyFile]){const actual=await realpath(resolve(path));if(inside(root,actual)||actual!==resolve(path))fail('FACTORY_SIGN_CONTROL_LOCATION')}
 const m=await jsonFile(join(root,'manifest.json')),intent=validateSigningIntent(await jsonFile(resolve(intentFile),true),m);
 // Existing seal checks reviewed bytes, exact app authorization, permissions,
 // pinned runtime, Ed25519 key identity, and verifies complete extraction.
 return {status:'SIGNED_NOT_DEPLOYED',...await seal({prepared:root,reviewSha256:intent.reviewSha256,policyFile,keyId:intent.keyId,keyFile,out})};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 const [prepared,intentFile,policyFile,keyFile,out,...rest]=process.argv.slice(2);
 if(!out||rest.length)fail('USAGE: app-factory-sign PREPARED TRUSTED_INTENT TRUST_POLICY PRIVATE_KEY NEW_PACKAGE');
 console.log(JSON.stringify(await signApproved({prepared,intentFile,policyFile,keyFile,out}),null,2));
}
