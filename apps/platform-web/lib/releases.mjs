import {actor} from './catalog.mjs';
import {createInstallationToken,githubApi,APP_REPO} from './github-app.mjs';

const WORKFLOW='release-v2.yml';
const cookie='np_session';
const reply=(data,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'no-store'}});
const session=req=>req.headers.get('cookie')?.split(';').map(v=>v.trim()).find(v=>v.startsWith(cookie+'='))?.slice(cookie.length+1);
const validVersion=v=>typeof v==='string'&&/^[0-9]+\.[0-9]+\.[0-9]+(?:-[0-9A-Za-z.-]{1,40})?$/.test(v)&&v.length<=64;
const DEFAULT_FEED_URL='https://xavier9802.github.io/ccvv-ailab-releases';
async function releaseFeed(env,fetcher){
  const base=(env.NP_RELEASE_FEED_BASE_URL||DEFAULT_FEED_URL).replace(/\/+$/,'');
  try{
    const response=await fetcher(base+'/release-index.json',{cache:'no-store',signal:AbortSignal.timeout(5000)});
    if(!response.ok)throw Error('FEED_HTTP_'+response.status);
    const index=await response.json();
    if(index?.format!==1||index?.product!=='ccvv-ailab'||!index.channels||!Array.isArray(index.releases))throw Error('FEED_INDEX_INVALID');
    for(const channel of ['stable','beta','nightly']){
      if(!index.channels[channel]||!Number.isSafeInteger(index.channels[channel].releaseCount)||index.channels[channel].releaseCount<0)throw Error('FEED_CHANNEL_INVALID');
    }
    return {healthy:true,url:base+'/',generatedAt:index.generatedAt||null,channels:index.channels,releases:index.releases.slice(0,8)};
  }catch{
    return {healthy:false,url:base+'/',generatedAt:null,channels:null,releases:[]};
  }
}

async function signerHealthy(env,fetcher){
  if(!env.NP_RELEASE_SIGNER_URL||!env.NP_RELEASE_KEY_ID)return false;
  const base=(env.NP_RELEASE_SIGNER_INTERNAL_URL||env.NP_RELEASE_SIGNER_URL).replace(/\/$/,'');
  try{
    const [health,keyResponse]=await Promise.all([
      fetcher(base+'/healthz',{signal:AbortSignal.timeout(4000)}),
      fetcher(base+'/v1/public-key',{signal:AbortSignal.timeout(4000)})
    ]);
    if(!health.ok||!keyResponse.ok)return false;
    const key=await keyResponse.json();
    return key.keyId===env.NP_RELEASE_KEY_ID&&typeof key.publicKey==='string'&&key.publicKey.includes('BEGIN PUBLIC KEY');
  }catch{return false;}
}

export async function releaseHandler(req,store,env=process.env,fetcher=fetch){
  try{
    if(!env.NP_SESSION_SECRET||env.NP_SESSION_SECRET.length<32||!env.NP_ADMIN_PASSWORD_HASH)return reply({error:'AUTH_NOT_CONFIGURED'},503);
    if(env.NODE_ENV==='production'&&(!env.NP_PUBLIC_ORIGIN||!env.NP_PUBLIC_ORIGIN.startsWith('https://')))return reply({error:'PUBLIC_ORIGIN_REQUIRED'},503);
    const state=await store.read(),user=actor(state,session(req),env);
    if(user?.role!=='admin')return reply({error:'FORBIDDEN'},403);
    const appConfigured=!!(env.NP_RELEASE_GITHUB_APP_ID&&env.NP_RELEASE_GITHUB_INSTALLATION_ID&&env.NP_RELEASE_GITHUB_PRIVATE_KEY_FILE);
    const signerConfigured=!!(env.NP_RELEASE_SIGNER_URL&&env.NP_RELEASE_KEY_ID&&/^[A-Za-z0-9_-]{1,64}$/.test(env.NP_RELEASE_KEY_ID));
    if(req.method==='GET'){
      const feed=await releaseFeed(env,fetcher);
      const feedState={feedHealthy:feed.healthy,feedUrl:feed.url,feedUpdatedAt:feed.generatedAt,feedChannels:feed.channels,feedReleases:feed.releases};
      if(!appConfigured)return reply({configured:false,appConfigured:false,signerConfigured,signerHealthy:false,keyId:env.NP_RELEASE_KEY_ID||null,runs:[],...feedState});
      const healthy=signerConfigured&&await signerHealthy(env,fetcher);
      if(!healthy)return reply({configured:false,appConfigured,signerConfigured,signerHealthy:false,keyId:env.NP_RELEASE_KEY_ID||null,runs:[],...feedState});
      const token=await createInstallationToken(APP_REPO,{actions:'read',contents:'read'},env,fetcher);
      const result=await githubApi(token,'/repos/'+APP_REPO+'/actions/workflows/'+WORKFLOW+'/runs?per_page=10',{},fetcher);
      const runs=(result.workflow_runs||[]).map(r=>({id:r.id,runNumber:r.run_number,status:r.status,conclusion:r.conclusion,createdAt:r.created_at,updatedAt:r.updated_at,url:r.html_url,actor:r.actor?.login,headSha:r.head_sha}));
      return reply({configured:feed.healthy,appConfigured,signerConfigured,signerHealthy:true,keyId:env.NP_RELEASE_KEY_ID||null,workflowUrl:'https://github.com/'+APP_REPO+'/actions/workflows/'+WORKFLOW,runs,...feedState});
    }
    if(req.method!=='POST')return reply({error:'METHOD'},405);
    if(!appConfigured||!signerConfigured)return reply({error:'RELEASE_CONTROL_NOT_CONFIGURED'},503);
    if(env.NODE_ENV==='production'){
      try{const signer=new URL(env.NP_RELEASE_SIGNER_URL),origin=new URL(env.NP_PUBLIC_ORIGIN);if(signer.protocol!=='https:'||signer.origin!==origin.origin||signer.pathname!=='/_release-signer'||signer.search||signer.hash)return reply({error:'RELEASE_SIGNER_URL_INVALID'},503);}
      catch{return reply({error:'RELEASE_SIGNER_URL_INVALID'},503);}
    }
    if(req.headers.get('origin')!==(env.NP_PUBLIC_ORIGIN||new URL(req.url).origin))return reply({error:'ORIGIN_REJECTED'},403);
    if(!req.headers.get('content-type')?.startsWith('application/json'))return reply({error:'CONTENT_TYPE'},415);
    const reader=req.body?.getReader();let raw='',size=0;
    if(reader){const decoder=new TextDecoder();while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>12000){await reader.cancel();return reply({error:'BODY_TOO_LARGE'},413);}raw+=decoder.decode(value,{stream:true});}raw+=decoder.decode();}
    let input;try{input=JSON.parse(raw);}catch{return reply({error:'INVALID_JSON'},400);}
    const version=input?.version,channel=input?.channel,releaseStage=input?.releaseStage,source=Number(input?.sourceSequence),notes=input?.notes;
    if(!validVersion(version))return reply({error:'VERSION_INVALID'},400);
    if(!['nightly','beta','stable'].includes(channel))return reply({error:'CHANNEL_INVALID'},400);
    if(!['alpha','beta','stable'].includes(releaseStage))return reply({error:'RELEASE_STAGE_INVALID'},400);
    if(!Number.isInteger(source)||source<0||source>2147483647)return reply({error:'SOURCE_SEQUENCE_INVALID'},400);
    if(typeof notes!=='string'||notes.trim().length<8||notes.length>8000)return reply({error:'RELEASE_NOTES_INVALID'},400);
    if(input.rollbackCompatible!==true)return reply({error:'ROLLBACK_ATTESTATION_REQUIRED'},400);
    if(typeof input.worker!=='boolean')return reply({error:'WORKER_SELECTION_REQUIRED'},400);
    if(!(await signerHealthy(env,fetcher)))return reply({error:'RELEASE_SIGNER_UNAVAILABLE'},503);
    if(!(await releaseFeed(env,fetcher)).healthy)return reply({error:'RELEASE_FEED_UNAVAILABLE'},503);
    const token=await createInstallationToken(APP_REPO,{actions:'write',contents:'read'},env,fetcher);
    await githubApi(token,'/repos/'+APP_REPO+'/actions/workflows/'+WORKFLOW+'/dispatches',{
      method:'POST',
      body:{ref:'main',inputs:{
        version,channel,release_stage:releaseStage,source_sequence:String(source),worker:String(input.worker),
        notes:notes.trim(),rollback_compatible:'true'
      }}
    },fetcher);
    return reply({ok:true,dispatched:true,workflowUrl:'https://github.com/'+APP_REPO+'/actions/workflows/'+WORKFLOW});
  }catch(error){
    const code=error.message==='RELEASE_CONTROL_NOT_CONFIGURED'?'RELEASE_CONTROL_NOT_CONFIGURED':
      error.message==='GITHUB_APP_AUTH_FAILED'?'GITHUB_APP_AUTH_FAILED':
      error.message==='GITHUB_API_404'?'RELEASE_WORKFLOW_NOT_FOUND':'RELEASE_DISPATCH_FAILED';
    return reply({error:code},error.status===403?403:503);
  }
}
