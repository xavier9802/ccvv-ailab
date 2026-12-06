import {createSign,createPrivateKey} from 'node:crypto';
import {readFile,lstat} from 'node:fs/promises';

const API='https://api.github.com';
const APP_REPO='xavier9802/ccvv-ailab';
const API_VERSION='2022-11-28';
const b64url=value=>Buffer.from(value).toString('base64url');

async function appJwt(env){
  const appId=String(env.NP_RELEASE_GITHUB_APP_ID||'');
  const installationId=String(env.NP_RELEASE_GITHUB_INSTALLATION_ID||'');
  const path=env.NP_RELEASE_GITHUB_PRIVATE_KEY_FILE||'';
  if(!/^\d+$/.test(appId)||!/^\d+$/.test(installationId)||!path)throw Error('RELEASE_CONTROL_NOT_CONFIGURED');
  const st=await lstat(path);
  if(!st.isFile()||st.isSymbolicLink()||(st.mode&0o077)!==0)throw Error('GITHUB_APP_KEY_PERMISSIONS');
  const key=createPrivateKey(await readFile(path));
  if(key.asymmetricKeyType!=='rsa')throw Error('GITHUB_APP_KEY_INVALID');
  const now=Math.floor(Date.now()/1000);
  const input=b64url(JSON.stringify({alg:'RS256',typ:'JWT'}))+'.'+b64url(JSON.stringify({iat:now-30,exp:now+540,iss:appId}));
  const signer=createSign('RSA-SHA256');signer.update(input);signer.end();
  return {jwt:input+'.'+signer.sign(key).toString('base64url'),installationId};
}

export async function createInstallationToken(repository,permissions,env=process.env,fetcher=fetch){
  const {jwt,installationId}=await appJwt(env);
  const name=repository.split('/')[1];
  const response=await fetcher(API+'/app/installations/'+installationId+'/access_tokens',{
    method:'POST',
    headers:{Authorization:'Bearer '+jwt,Accept:'application/vnd.github+json','X-GitHub-Api-Version':API_VERSION,'Content-Type':'application/json'},
    body:JSON.stringify({repositories:[name],permissions})
  });
  if(!response.ok)throw Error('GITHUB_APP_AUTH_FAILED');
  const result=await response.json();
  if(typeof result.token!=='string'||!result.token||!result.permissions||Object.entries(permissions).some(([name,level])=>result.permissions[name]!==level))throw Error('GITHUB_APP_AUTH_FAILED');
  return result.token;
}

export async function githubApi(token,path,{method='GET',body}={},fetcher=fetch){
  const response=await fetcher(API+path,{
    method,
    headers:{Authorization:'Bearer '+token,Accept:'application/vnd.github+json','X-GitHub-Api-Version':API_VERSION,...(body?{'Content-Type':'application/json'}:{})},
    ...(body?{body:JSON.stringify(body)}:{})
  });
  const raw=await response.text();
  let data=null;try{data=raw?JSON.parse(raw):null;}catch{}
  if(!response.ok)throw Object.assign(Error('GITHUB_API_'+response.status),{status:response.status});
  return data;
}

export {APP_REPO};
