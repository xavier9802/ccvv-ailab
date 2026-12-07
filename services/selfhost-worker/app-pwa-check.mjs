import {pwaProfile,validateWebManifest} from '../../packages/contracts/app-pwa.mjs';
const fail=c=>{throw Error(c)};
async function bounded(response,max){
 if(!response.ok){await response.body?.cancel();fail('APP_PWA_HTTP_FAILED');}
 const r=response.body?.getReader();if(!r)fail('APP_PWA_HTTP_FAILED');
 let n=0,b=[];while(true){const {done,value}=await r.read();if(done)break;n+=value.length;if(n>max){await r.cancel();fail('APP_PWA_RESPONSE_TOO_LARGE');}b.push(value);}
 return Buffer.concat(b).toString('utf8');
}
export async function verifyPwa(s,origin,fetcher=fetch){
 if(!s.pwa)return;
 const p=pwaProfile(s.pwa,s.basePath),options={redirect:'error',signal:AbortSignal.timeout(5000),headers:{'Cache-Control':'no-cache'}};
 try{
  const manifest=await fetcher(origin+p.manifest,options);const m=JSON.parse(await bounded(manifest,65536));validateWebManifest(m,s.basePath,origin);
  const sw=await fetcher(origin+p.serviceWorker,{...options,signal:AbortSignal.timeout(5000)});
  const mime=sw.headers.get('content-type')||'',allowed=sw.headers.get('service-worker-allowed');
  if(!/^(?:text|application)\/(?:x-)?javascript(?:;|$)/i.test(mime)||allowed!==null&&allowed!==s.basePath+'/'){await sw.body?.cancel();fail('APP_PWA_WORKER_SCOPE_INVALID');}
  if(!(await bounded(sw,1024*1024)).trim())fail('APP_PWA_WORKER_EMPTY');
 }catch(e){if(/^[A-Z_]{3,80}$/.test(e.message))throw e;fail('APP_PWA_CHECK_FAILED');}
}
