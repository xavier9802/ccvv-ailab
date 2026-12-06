import {createPrivateKey,createPublicKey,createSign} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

const API='https://api.github.com';
const REPOSITORY='xavier9802/ccvv-ailab-releases';
const b64url=value=>Buffer.from(value).toString('base64url');

export function validatePublicKey(keyId,pem){
  if(typeof keyId!=='string'||! /^[A-Za-z0-9_-]{1,64}$/.test(keyId))throw Error('RELEASE_KEY_ID_INVALID');
  if(typeof pem!=='string'||!pem.includes('-----BEGIN PUBLIC KEY-----')||!pem.includes('-----END PUBLIC KEY-----'))throw Error('RELEASE_PUBLIC_KEY_FORMAT_INVALID');
  const key=createPublicKey(pem);
  if(key.asymmetricKeyType!=='ed25519')throw Error('RELEASE_PUBLIC_KEY_NOT_ED25519');
  return key;
}
async function appToken(){
  const appId=process.env.RELEASE_APP_ID,installationId=process.env.RELEASE_APP_INSTALLATION_ID;
  const pem=(process.env.RELEASE_APP_PRIVATE_KEY||'').replace(/\\n/g,'\n');
  if(!/^\d+$/.test(appId||'')||!/^\d+$/.test(installationId||'')||!pem.includes('PRIVATE KEY'))throw Error('RELEASE_APP_CREDENTIALS_MISSING');
  const now=Math.floor(Date.now()/1000);
  const unsigned=b64url(JSON.stringify({alg:'RS256',typ:'JWT'}))+'.'+b64url(JSON.stringify({iat:now-30,exp:now+540,iss:appId}));
  const signer=createSign('RSA-SHA256');signer.update(unsigned);signer.end();
  const jwt=unsigned+'.'+signer.sign(createPrivateKey(pem)).toString('base64url');
  const response=await fetch(API+'/app/installations/'+installationId+'/access_tokens',{
    method:'POST',headers:{Authorization:'Bearer '+jwt,Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28','Content-Type':'application/json'},
    body:JSON.stringify({repositories:['ccvv-ailab-releases'],permissions:{contents:'write',pull_requests:'write'}})
  });
  if(!response.ok)throw Error('RELEASE_APP_TOKEN_FAILED');
  const data=await response.json();
  if(!data.token||data.permissions?.contents!=='write'||data.permissions?.pull_requests!=='write')throw Error('RELEASE_APP_TOKEN_FAILED');
  return data.token;
}
async function github(token,path,{method='GET',body}={}){
  const response=await fetch(API+path,{method,headers:{Authorization:'Bearer '+token,Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28',...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})});
  const raw=await response.text();let data=null;try{data=raw?JSON.parse(raw):null;}catch{}
  if(!response.ok)throw Object.assign(Error('GITHUB_API_'+response.status),{status:response.status,data});
  return data;
}
async function main(){
  const keyId=process.env.RELEASE_KEY_ID,pem=await readFile(process.env.RELEASE_PUBLIC_KEY_FILE,'utf8');
  validatePublicKey(keyId,pem);
  const baseSha=process.env.RELEASE_BASE_SHA,run=process.env.GITHUB_RUN_ID||String(Date.now()),attempt=process.env.GITHUB_RUN_ATTEMPT||'1';
  if(!/^[a-f0-9]{40}$/.test(baseSha||''))throw Error('RELEASE_BASE_SHA_INVALID');
  const token=await appToken(),path='keys/'+keyId+'.pem';
  const current=await github(token,'/repos/'+REPOSITORY+'/contents/'+path+'?ref=main').catch(error=>{if(error.status===404)return null;throw error;});
  if(current){
    const existing=Buffer.from(current.content.replace(/\n/g,''),'base64').toString('utf8');
    if(existing!==pem)throw Error('RELEASE_KEY_ID_COLLISION');
    process.stdout.write(JSON.stringify({published:true,unchanged:true,path})+'\n');
    return;
  }
  const ref=await github(token,'/repos/'+REPOSITORY+'/git/ref/heads/main');
  if(ref.object.sha!==baseSha)throw Error('RELEASE_BASE_MOVED');
  const parent=await github(token,'/repos/'+REPOSITORY+'/git/commits/'+baseSha);
  const blob=await github(token,'/repos/'+REPOSITORY+'/git/blobs',{method:'POST',body:{content:pem,encoding:'utf-8'}});
  const tree=await github(token,'/repos/'+REPOSITORY+'/git/trees',{method:'POST',body:{base_tree:parent.tree.sha,tree:[{path,mode:'100644',type:'blob',sha:blob.sha}]}});
  const commit=await github(token,'/repos/'+REPOSITORY+'/git/commits',{method:'POST',body:{message:'security(release-center): publish Ed25519 verification key '+keyId,tree:tree.sha,parents:[baseSha]}});
  const branch='automation/release-key-'+keyId+'-'+run+'-'+attempt;
  await github(token,'/repos/'+REPOSITORY+'/git/refs',{method:'POST',body:{ref:'refs/heads/'+branch,sha:commit.sha}});
  const pr=await github(token,'/repos/'+REPOSITORY+'/pulls',{method:'POST',body:{
    title:'Publish release verification key · '+keyId,head:branch,base:'main',
    body:'## Public release verification key\n\n- Key ID: '+keyId+'\n- Algorithm: Ed25519\n- Source: isolated Release Signer public-key endpoint\n- This adds only the public verification key. No private signing material or release manifest is included.'
  }});
  let merged=false,mergeNote='PR opened; repository policy requires a manual merge.';
  if(process.env.RELEASE_AUTO_MERGE==='true'){
    try{const result=await github(token,'/repos/'+REPOSITORY+'/pulls/'+pr.number+'/merge',{method:'PUT',body:{merge_method:'squash',commit_title:'security(release-center): publish key '+keyId}});merged=result?.merged===true;mergeNote=merged?'Public verification key published.':'PR remains open.';}
    catch(error){if([405,409,422].includes(error.status))mergeNote='PR opened but automatic merge was blocked; manual review/merge is required.';else throw error;}
  }
  const result={published:merged,unchanged:false,path,pr:pr.html_url,number:pr.number,mergeNote};
  process.stdout.write(JSON.stringify(result,null,2)+'\n');
  if(!merged)throw Error('RELEASE_PUBLIC_KEY_PR_NOT_MERGED');
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  main().catch(error=>{process.stderr.write('Public key publication failed: '+error.message+'\n');process.exitCode=1;});
}
