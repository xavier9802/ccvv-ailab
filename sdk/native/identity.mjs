// Server-only SDK. Never place the confidential client secret in browser code.
import {randomBytes,createHash,timingSafeEqual} from 'node:crypto';
const opaque=/^[A-Za-z0-9_-]{43}$/;
export function identityClient({origin,clientId,clientSecret,redirectUri}){
 const host=new URL(origin),callback=new URL(redirectUri);
 if(host.protocol!=='https:'||host.origin!==origin||callback.protocol!=='https:'||callback.username||callback.password||callback.search||callback.hash||!opaque.test(clientSecret)||!/^[a-f0-9-]{36}$/.test(clientId))throw Error('AILAB_IDENTITY_CONFIG');
 async function call(op,params){const r=await fetch(origin+'/api/identity/'+op,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({clientId,clientSecret,...params}),redirect:'error',cache:'no-store',signal:AbortSignal.timeout(5000)});if(!r.ok)throw Error('AILAB_IDENTITY_'+r.status);return r.json()}
 return {
  begin(){const state=randomBytes(32).toString('base64url'),verifier=randomBytes(32).toString('base64url'),challenge=createHash('sha256').update(verifier).digest('base64url');return {state,verifier,expiresAt:Date.now()+300000,url:origin+'/api/identity/authorize?'+new URLSearchParams({clientId,redirectUri,state,challenge})}},
  async exchange({code,state,pending}){if(!opaque.test(code)||!opaque.test(state)||!opaque.test(pending?.state)||!opaque.test(pending?.verifier)||pending.expiresAt<=Date.now()||!timingSafeEqual(Buffer.from(state),Buffer.from(pending.state)))throw Error('AILAB_IDENTITY_STATE');return call('token',{code,verifier:pending.verifier,redirectUri})},
  profile(accessToken){if(!opaque.test(accessToken))throw Error('AILAB_IDENTITY_TOKEN');return call('profile',{accessToken})},
  revoke(accessToken){if(!opaque.test(accessToken))throw Error('AILAB_IDENTITY_TOKEN');return call('revoke',{accessToken})}
 }
}
