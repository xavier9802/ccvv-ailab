import {actor} from './catalog.mjs';
import {createInstallationToken,githubApi,APP_REPO} from './github-app.mjs';
import {createPublicKey,verify as verifySignature} from 'node:crypto';
import {readFile,lstat} from 'node:fs/promises';

const BUILD_WORKFLOW='release-v2.yml';
const PUBLISH_WORKFLOW='publish-signed-release.yml';
const cookie='np_session';
const reply=(data,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'no-store'}});
const session=req=>req.headers.get('cookie')?.split(';').map(v=>v.trim()).find(v=>v.startsWith(cookie+'='))?.slice(cookie.length+1);
const validVersion=v=>typeof v==='string'&&/^[0-9]+\.[0-9]+\.[0-9]+(?:-[0-9A-Za-z.-]{1,40})?$/.test(v)&&v.length<=64;
const validKeyId=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,64}$/.test(v);
const appConfigured=env=>!!(env.NP_RELEASE_GITHUB_APP_ID&&env.NP_RELEASE_GITHUB_INSTALLATION_ID&&env.NP_RELEASE_GITHUB_PRIVATE_KEY_FILE);
const keyConfigured=env=>!!(env.NP_RELEASE_PUBLIC_KEY_FILE&&validKeyId(env.NP_RELEASE_KEY_ID));

async function authorize(req,store,env){
  if(!env.NP_SESSION_SECRET||env.NP_SESSION_SECRET.length<32||!env.NP_ADMIN_PASSWORD_HASH)return {response:reply({error:'AUTH_NOT_CONFIGURED'},503)};
  if(env.NODE_ENV==='production'&&(!env.NP_PUBLIC_ORIGIN||!env.NP_PUBLIC_ORIGIN.startsWith('https://')))return {response:reply({error:'PUBLIC_ORIGIN_REQUIRED'},503)};
  const state=await store.read(),user=actor(state,session(req),env);
  if(user?.role!=='admin')return {response:reply({error:'FORBIDDEN'},403)};
  return {user};
}
function checkOrigin(req,env){
  if(req.headers.get('origin')!==(env.NP_PUBLIC_ORIGIN||new URL(req.url).origin))return reply({error:'ORIGIN_REJECTED'},403);
  return null;
}
async function readTrustedPublicKey(env){
  if(!keyConfigured(env))throw Error('RELEASE_PUBLIC_KEY_NOT_CONFIGURED');
  const path=env.NP_RELEASE_PUBLIC_KEY_FILE,st=await lstat(path);
  if(!st.isFile()||st.isSymbolicLink()||st.size>8192)throw Error('RELEASE_PUBLIC_KEY_INVALID');
  const pem=await readFile(path),key=createPublicKey(pem);
  if(key.asymmetricKeyType!=='ed25519')throw Error('RELEASE_PUBLIC_KEY_INVALID');
  return {key,pem};
}
async function workflowRuns(token,workflow,kind,fetcher){
  const result=await githubApi(token,'/repos/'+APP_REPO+'/actions/workflows/'+workflow+'/runs?per_page=10',{},fetcher);
  return (result.workflow_runs||[]).map(r=>({id:r.id,runNumber:r.run_number,status:r.status,conclusion:r.conclusion,createdAt:r.created_at,updatedAt:r.updated_at,url:r.html_url,actor:r.actor?.login,headSha:r.head_sha,workflow:kind}));
}

export async function releaseHandler(req,store,env=process.env,fetcher=fetch){
  try{
    const auth=await authorize(req,store,env);if(auth.response)return auth.response;
    if(req.method==='GET'){
      const appReady=appConfigured(env),publicKeyReady=keyConfigured(env);
      if(!appReady||!publicKeyReady)return reply({configured:false,appConfigured:appReady,publicKeyConfigured:publicKeyReady,keyId:env.NP_RELEASE_KEY_ID||null,runs:[]});
      await readTrustedPublicKey(env);
      const token=await createInstallationToken(APP_REPO,{actions:'read',contents:'read'},env,fetcher);
      const [build,publish,ota]=await Promise.all([
        workflowRuns(token,BUILD_WORKFLOW,'build',fetcher),
        workflowRuns(token,PUBLISH_WORKFLOW,'publish',fetcher),
        workflowRuns(token,'ota-release.yml','ota',fetcher).catch(()=>[])
      ]);
      const runs=[...build,...publish,...ota].sort((a,b)=>Date.parse(b.createdAt)-Date.parse(a.createdAt)).slice(0,10);
      return reply({configured:true,appConfigured:true,publicKeyConfigured:true,keyId:env.NP_RELEASE_KEY_ID,
        buildWorkflowUrl:'https://github.com/'+APP_REPO+'/actions/workflows/'+BUILD_WORKFLOW,
        publishWorkflowUrl:'https://github.com/'+APP_REPO+'/actions/workflows/'+PUBLISH_WORKFLOW,runs});
    }
    if(req.method!=='POST')return reply({error:'METHOD'},405);
    if(!appConfigured(env)||!keyConfigured(env))return reply({error:'RELEASE_CONTROL_NOT_CONFIGURED'},503);
    const originError=checkOrigin(req,env);if(originError)return originError;
    if(!req.headers.get('content-type')?.startsWith('application/json'))return reply({error:'CONTENT_TYPE'},415);
    const length=Number(req.headers.get('content-length')||0);if(length>12000)return reply({error:'BODY_TOO_LARGE'},413);
    let input;try{input=await req.json();}catch{return reply({error:'INVALID_JSON'},400);}
    const version=input?.version,channel=input?.channel,releaseStage=input?.releaseStage,source=Number(input?.sourceSequence),notes=input?.notes;
    if(!validVersion(version))return reply({error:'VERSION_INVALID'},400);
    if(!['nightly','beta','stable'].includes(channel))return reply({error:'CHANNEL_INVALID'},400);
    if(!['alpha','beta','stable'].includes(releaseStage))return reply({error:'RELEASE_STAGE_INVALID'},400);
    if(!Number.isInteger(source)||source<0||source>2147483647)return reply({error:'SOURCE_SEQUENCE_INVALID'},400);
    if(typeof notes!=='string'||notes.trim().length<8||notes.length>8000)return reply({error:'RELEASE_NOTES_INVALID'},400);
    if(input.rollbackCompatible!==true)return reply({error:'ROLLBACK_ATTESTATION_REQUIRED'},400);
    if(typeof input.worker!=='boolean')return reply({error:'WORKER_SELECTION_REQUIRED'},400);
    await readTrustedPublicKey(env);
    const token=await createInstallationToken(APP_REPO,{actions:'write',contents:'read'},env,fetcher);
    await githubApi(token,'/repos/'+APP_REPO+'/actions/workflows/'+BUILD_WORKFLOW+'/dispatches',{
      method:'POST',body:{ref:'main',inputs:{version,channel,release_stage:releaseStage,source_sequence:String(source),
        worker:String(input.worker),notes:notes.trim(),rollback_compatible:'true'}}
    },fetcher);
    return reply({ok:true,dispatched:true,workflowUrl:'https://github.com/'+APP_REPO+'/actions/workflows/'+BUILD_WORKFLOW});
  }catch(error){
    const code=error.message==='GITHUB_APP_AUTH_FAILED'?'GITHUB_APP_AUTH_FAILED':
      error.message==='GITHUB_API_404'?'RELEASE_WORKFLOW_NOT_FOUND':
      error.message==='RELEASE_PUBLIC_KEY_NOT_CONFIGURED'?'RELEASE_PUBLIC_KEY_NOT_CONFIGURED':'RELEASE_DISPATCH_FAILED';
    return reply({error:code},error.status===403?403:503);
  }
}

export async function publishSignedReleaseHandler(req,store,env=process.env,fetcher=fetch){
  try{
    const auth=await authorize(req,store,env);if(auth.response)return auth.response;
    if(req.method!=='POST')return reply({error:'METHOD'},405);
    if(!appConfigured(env)||!keyConfigured(env))return reply({error:'RELEASE_CONTROL_NOT_CONFIGURED'},503);
    const originError=checkOrigin(req,env);if(originError)return originError;
    const type=req.headers.get('content-type')||'';
    if(!type.startsWith('multipart/form-data'))return reply({error:'CONTENT_TYPE'},415);
    const length=Number(req.headers.get('content-length')||0);if(length>128*1024)return reply({error:'BODY_TOO_LARGE'},413);
    let form;try{form=await req.formData();}catch{return reply({error:'MULTIPART_INVALID'},400);}
    const file=form.get('signed');
    if(!file||typeof file.arrayBuffer!=='function'||file.size<32||file.size>32*1024)return reply({error:'SIGNED_FILE_INVALID'},400);
    let envelope;try{envelope=JSON.parse(Buffer.from(await file.arrayBuffer()).toString('utf8'));}catch{return reply({error:'SIGNED_JSON_INVALID'},400);}
    if(!envelope||typeof envelope!=='object'||Array.isArray(envelope)||Object.keys(envelope).sort().join(',')!=='keyId,payload,signature')return reply({error:'SIGNED_ENVELOPE_INVALID'},400);
    if(envelope.keyId!==env.NP_RELEASE_KEY_ID)return reply({error:'SIGNING_KEY_ID_MISMATCH'},400);
    if(typeof envelope.payload!=='string'||typeof envelope.signature!=='string'||
       !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(envelope.payload)||
       !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(envelope.signature))return reply({error:'SIGNED_ENCODING_INVALID'},400);
    const payload=Buffer.from(envelope.payload,'base64'),signature=Buffer.from(envelope.signature,'base64');
    if(payload.toString('base64')!==envelope.payload||signature.toString('base64')!==envelope.signature||signature.length!==64)return reply({error:'SIGNED_ENCODING_INVALID'},400);
    const trusted=await readTrustedPublicKey(env);
    if(!verifySignature(null,payload,trusted.key,signature))return reply({error:'SIGNATURE_INVALID'},400);
    let manifest;try{manifest=JSON.parse(payload.toString('utf8'));}catch{return reply({error:'MANIFEST_INVALID'},400);}
    const now=Math.floor(Date.now()/1000);
    const keys=['format','product','version','sequence','fromSequence','channel','issuedAt','expiresAt','components','migrations','notes','rollbackCompatible'];
    if(!manifest||typeof manifest!=='object'||Array.isArray(manifest)||Object.keys(manifest).sort().join(',')!==keys.sort().join(','))return reply({error:'MANIFEST_FIELDS_INVALID'},400);
    if(manifest.format!==1||manifest.product!=='ccvv-ailab'||!validVersion(manifest.version)||
       !['nightly','beta','stable'].includes(manifest.channel)||!Number.isInteger(manifest.sequence)||
       !Number.isInteger(manifest.fromSequence)||manifest.fromSequence<0||manifest.sequence<=manifest.fromSequence||
       manifest.sequence>2147483647||!Number.isInteger(manifest.issuedAt)||!Number.isInteger(manifest.expiresAt)||
       manifest.issuedAt>now+60||manifest.expiresAt<=now||manifest.expiresAt>manifest.issuedAt+30*86400||
       manifest.rollbackCompatible!==true||!manifest.components||typeof manifest.components!=='object'||
       !manifest.components.core||!Array.isArray(manifest.migrations)||typeof manifest.notes!=='string'||manifest.notes.length>8000){
      return reply({error:'MANIFEST_INVALID'},400);
    }
    const token=await createInstallationToken(APP_REPO,{actions:'write',contents:'read'},env,fetcher);
    await githubApi(token,'/repos/'+APP_REPO+'/actions/workflows/'+PUBLISH_WORKFLOW+'/dispatches',{
      method:'POST',body:{ref:'main',inputs:{
        channel:manifest.channel,source_sequence:String(manifest.fromSequence),
        signed_envelope:Buffer.from(JSON.stringify(envelope)).toString('base64'),
        public_key:trusted.pem.toString('base64')
      }}
    },fetcher);
    return reply({ok:true,dispatched:true,version:manifest.version,channel:manifest.channel,sequence:manifest.sequence,
      workflowUrl:'https://github.com/'+APP_REPO+'/actions/workflows/'+PUBLISH_WORKFLOW});
  }catch(error){
    const code=error.message==='GITHUB_APP_AUTH_FAILED'?'GITHUB_APP_AUTH_FAILED':
      error.message==='GITHUB_API_404'?'PUBLISH_WORKFLOW_NOT_FOUND':
      error.message==='RELEASE_PUBLIC_KEY_NOT_CONFIGURED'?'RELEASE_PUBLIC_KEY_NOT_CONFIGURED':'RELEASE_PUBLISH_DISPATCH_FAILED';
    return reply({error:code},error.status===403?403:503);
  }
}
