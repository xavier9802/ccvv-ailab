import http from 'node:http';
import {createPublicKey,createPrivateKey,verify as verifySignature,timingSafeEqual} from 'node:crypto';
import {readFile,mkdtemp,writeFile,rm,lstat,mkdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawn} from 'node:child_process';

const MAX_BODY=48*1024*1024;
const MAX_FILES=20;
const MAX_FILE=24*1024*1024;
const ALLOWED_FILES=new Set([
  'candidate.json','manifest.json','approval.json','report.md',
  'ci-tests.log','license-report.json','sbom.spdx.json','THIRD_PARTY_NOTICES.txt',
  'core.image.json','core.spdx.json','worker.image.json','worker.spdx.json',
  'runtime.image.json','runtime.spdx.json'
]);
const json=(res,status,data)=>{const body=Buffer.from(JSON.stringify(data));res.writeHead(status,{'content-type':'application/json; charset=utf-8','content-length':body.length,'cache-control':'no-store','x-content-type-options':'nosniff'});res.end(body);};
const b64url=s=>Buffer.from(s).toString('base64url');
const decodePart=s=>JSON.parse(Buffer.from(s,'base64url').toString('utf8'));
const safeEqual=(a,b)=>{const x=Buffer.from(a),y=Buffer.from(b);return x.length===y.length&&timingSafeEqual(x,y);};

export async function verifyOidcToken(token,cfg,fetcher=fetch){
  if(typeof token!=='string'||token.length>20000)throw Error('OIDC_TOKEN_INVALID');
  const parts=token.split('.');
  if(parts.length!==3)throw Error('OIDC_TOKEN_INVALID');
  const [headPart,payloadPart,sigPart]=parts;
  const header=decodePart(headPart),claims=decodePart(payloadPart);
  if(header.alg!=='RS256'||typeof header.kid!=='string')throw Error('OIDC_ALGORITHM_REJECTED');
  let jwks=cfg.jwks;
  if(!jwks){
    const response=await fetcher('https://token.actions.githubusercontent.com/.well-known/jwks',{headers:{accept:'application/json'},signal:AbortSignal.timeout(8000)});
    if(!response.ok)throw Error('OIDC_JWKS_UNAVAILABLE');
    jwks=await response.json();
  }
  const jwk=jwks.keys?.find(k=>k.kid===header.kid&&k.kty==='RSA'&&k.use==='sig'&&(!k.alg||k.alg==='RS256'));
  if(!jwk)throw Error('OIDC_SIGNING_KEY_UNKNOWN');
  const key=createPublicKey({key:jwk,format:'jwk'});
  const valid=verifySignature('RSA-SHA256',Buffer.from(headPart+'.'+payloadPart),key,Buffer.from(sigPart,'base64url'));
  if(!valid)throw Error('OIDC_SIGNATURE_INVALID');
  const now=Math.floor(Date.now()/1000);
  if(claims.iss!=='https://token.actions.githubusercontent.com'||!(Array.isArray(claims.aud)?claims.aud.includes(cfg.audience):claims.aud===cfg.audience))throw Error('OIDC_ISSUER_OR_AUDIENCE');
  if(!Number.isInteger(claims.exp)||claims.exp<=now||!Number.isInteger(claims.iat)||claims.iat>now+60||claims.iat<now-900)throw Error('OIDC_TIME_INVALID');
  if(claims.nbf!==undefined&&(!Number.isInteger(claims.nbf)||claims.nbf>now+30))throw Error('OIDC_NOT_YET_VALID');
  const expectedSub='repo:'+cfg.repository+':environment:release-signing';
  if(claims.sub!==expectedSub||claims.repository!==cfg.repository||claims.repository_owner!==cfg.owner||
     claims.ref!==cfg.ref||claims.workflow_ref!==cfg.workflowRef||
     claims.event_name!=='workflow_dispatch'||claims.environment!=='release-signing'||
     !/^[a-f0-9]{40}$/.test(claims.sha||'')||!/^[0-9]+$/.test(String(claims.run_id||''))||
     !/^[0-9]+$/.test(String(claims.run_attempt||''))||typeof claims.actor!=='string'||!claims.actor){
    throw Error('OIDC_WORKFLOW_NOT_AUTHORIZED');
  }
  return claims;
}

function runPython(args,env){
  return new Promise((resolve,reject)=>{
    const child=spawn(env.PYTHON_BIN||'python3',args,{stdio:['ignore','pipe','pipe'],env:{PATH:process.env.PATH||'/usr/bin:/bin',PYTHONUNBUFFERED:'1'}});
    let stdout='',stderr='';
    child.stdout.on('data',c=>{stdout=(stdout+c).slice(-12000);});
    child.stderr.on('data',c=>{stderr=(stderr+c).slice(-12000);});
    const timer=setTimeout(()=>{child.kill('SIGKILL');reject(Error('SIGNING_TIMEOUT'));},90000);
    child.on('error',error=>{clearTimeout(timer);reject(error);});
    child.on('close',code=>{clearTimeout(timer);code===0?resolve(stdout):reject(Object.assign(Error('SIGNING_REJECTED'),{detail:(stderr||stdout).slice(-4000)}));});
  });
}

function validateFiles(files){
  if(!files||typeof files!=='object'||Array.isArray(files))throw Error('BUNDLE_INVALID');
  const names=Object.keys(files);
  if(names.length<10||names.length>MAX_FILES||!names.every(n=>ALLOWED_FILES.has(n)))throw Error('BUNDLE_FILES_INVALID');
  for(const name of ['candidate.json','manifest.json','approval.json','report.md','ci-tests.log','license-report.json','sbom.spdx.json','THIRD_PARTY_NOTICES.txt','core.image.json','core.spdx.json']){
    if(typeof files[name]!=='string')throw Error('BUNDLE_REQUIRED_FILE_MISSING');
  }
  let total=0;
  const decoded={};
  for(const [name,value] of Object.entries(files)){
    if(typeof value!=='string'||value.length>Math.ceil(MAX_FILE*4/3)||!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value))throw Error('BUNDLE_ENCODING_INVALID');
    const bytes=Buffer.from(value,'base64');
    if(bytes.length>MAX_FILE||bytes.toString('base64')!==value)throw Error('BUNDLE_ENCODING_INVALID');
    total+=bytes.length;if(total>MAX_BODY)throw Error('BUNDLE_TOO_LARGE');
    decoded[name]=bytes;
  }
  return decoded;
}

async function readRequest(req){
  const declared=Number(req.headers['content-length']||0);
  if(declared>MAX_BODY)throw Object.assign(Error('BODY_TOO_LARGE'),{status:413});
  const chunks=[];let size=0;
  for await(const chunk of req){size+=chunk.length;if(size>MAX_BODY)throw Object.assign(Error('BODY_TOO_LARGE'),{status:413});chunks.push(chunk);}
  try{return JSON.parse(Buffer.concat(chunks).toString('utf8'));}catch{throw Error('JSON_INVALID');}
}

async function claimWorkflowRun(claims,cfg){
  const id=claims.run_id+'-'+claims.run_attempt;
  const path=join(cfg.replayDir,id+'.json');
  try{
    await writeFile(path,JSON.stringify({runId:claims.run_id,runAttempt:claims.run_attempt,sha:claims.sha,usedAt:new Date().toISOString()})+'\\n',{mode:0o600,flag:'wx'});
  }catch(error){
    if(error.code==='EEXIST')throw Object.assign(Error('OIDC_RUN_REPLAY'),{status:409});
    throw error;
  }
}

async function signBundle(body,claims,cfg){
  const channels=cfg.channels;
  if(!channels.includes(body.channel)||!Number.isInteger(body.source)||!Number.isInteger(body.highest)||body.source<0||body.highest<body.source||body.highest>2147483647)throw Error('RELEASE_STATE_INVALID');
  const files=validateFiles(body.files);
  const candidate=JSON.parse(files['candidate.json'].toString('utf8'));
  if(candidate.sourceCommit!==claims.sha||candidate.run!==claims.run_id+'-'+claims.run_attempt)throw Error('CANDIDATE_PROVENANCE_MISMATCH');
  const manifest=JSON.parse(files['manifest.json'].toString('utf8'));
  if(manifest.channel!==body.channel||manifest.fromSequence!==body.source||manifest.sequence<=body.highest||manifest.version!==candidate.version)throw Error('MANIFEST_BINDING_INVALID');
  await claimWorkflowRun(claims,cfg);
  const work=await mkdtemp(join(tmpdir(),'ccvv-release-sign-'));
  try{
    const policy={...cfg.basePolicy,channel:body.channel};
    await writeFile(join(work,'policy.json'),JSON.stringify(policy),{mode:0o600,flag:'wx'});
    for(const [name,bytes] of Object.entries(files))await writeFile(join(work,name),bytes,{mode:0o600,flag:'wx'});
    const output=join(work,'signed.json');
    await runPython([
      cfg.releaseToolkitPath,'sign','--policy',join(work,'policy.json'),
      '--source',String(body.source),'--highest',String(body.highest),
      '--candidate',join(work,'candidate.json'),'--manifest',join(work,'manifest.json'),
      '--report',join(work,'report.md'),'--approval',join(work,'approval.json'),
      '--private-key',cfg.privateKeyPath,'--public-key',cfg.publicKeyPath,'--output',output
    ],cfg);
    const envelope=JSON.parse(await readFile(output,'utf8'));
    if(envelope.keyId!==policy.keyId)throw Error('SIGNING_KEY_ID_MISMATCH');
    return {envelope,manifest,claims:{runId:claims.run_id,runAttempt:claims.run_attempt,sha:claims.sha,actor:claims.actor}};
  }finally{await rm(work,{recursive:true,force:true});}
}

export async function createSignerConfig(env=process.env){
  const required=['RELEASE_SIGNER_PRIVATE_KEY_FILE','RELEASE_SIGNER_PUBLIC_KEY_FILE','RELEASE_SIGNER_BASE_POLICY_FILE','RELEASE_SIGNER_ALLOWED_REPOSITORY','RELEASE_SIGNER_WORKFLOW_REF','RELEASE_SIGNER_AUDIENCE','RELEASE_SIGNER_REPLAY_DIR'];
  for(const key of required)if(!env[key])throw Error('SIGNER_CONFIG_MISSING_'+key);
  const repository=env.RELEASE_SIGNER_ALLOWED_REPOSITORY;
  const [owner,name]=repository.split('/');
  if(!owner||!name||repository.split('/').length!==2)throw Error('SIGNER_REPOSITORY_INVALID');
  const privateKeyPath=env.RELEASE_SIGNER_PRIVATE_KEY_FILE,publicKeyPath=env.RELEASE_SIGNER_PUBLIC_KEY_FILE,replayDir=env.RELEASE_SIGNER_REPLAY_DIR;
  await mkdir(replayDir,{recursive:true,mode:0o700});
  const replayStat=await lstat(replayDir);
  if(!replayStat.isDirectory()||replayStat.isSymbolicLink()||(replayStat.mode&0o077)!==0)throw Error('SIGNER_REPLAY_DIRECTORY_PERMISSIONS');
  const st=await lstat(privateKeyPath);
  if(!st.isFile()||st.isSymbolicLink()||((st.mode&0o077)!==0))throw Error('SIGNING_KEY_PERMISSIONS');
  const [publicStat,policyStat]=await Promise.all([lstat(publicKeyPath),lstat(env.RELEASE_SIGNER_BASE_POLICY_FILE)]);
  if(!publicStat.isFile()||publicStat.isSymbolicLink()||!policyStat.isFile()||policyStat.isSymbolicLink())throw Error('SIGNER_CONFIG_FILE_INVALID');
  const privatePem=await readFile(privateKeyPath),publicPem=await readFile(publicKeyPath);
  const privateKey=createPrivateKey(privatePem),publicKey=createPublicKey(publicPem);
  if(privateKey.asymmetricKeyType!=='ed25519'||publicKey.asymmetricKeyType!=='ed25519')throw Error('ED25519_REQUIRED');
  const derived=createPublicKey(privateKey).export({format:'der',type:'spki'});
  const configured=publicKey.export({format:'der',type:'spki'});
  if(!safeEqual(derived,configured))throw Error('SIGNING_KEY_PAIR_MISMATCH');
  const basePolicy=JSON.parse(await readFile(env.RELEASE_SIGNER_BASE_POLICY_FILE,'utf8'));
  if(!basePolicy.keyId||!basePolicy.repositories?.core||!Array.isArray(basePolicy.repositories.core)||!basePolicy.repositories.core.length)throw Error('SIGNER_POLICY_INVALID');
  return {
    repository,owner,ref:env.RELEASE_SIGNER_REF||'refs/heads/main',
    workflowRef:env.RELEASE_SIGNER_WORKFLOW_REF,audience:env.RELEASE_SIGNER_AUDIENCE,
    channels:(env.RELEASE_SIGNER_CHANNELS||'nightly,beta,stable').split(',').map(x=>x.trim()).filter(Boolean),
    privateKeyPath,publicKeyPath,replayDir,basePolicy,
    releaseToolkitPath:env.RELEASE_SIGNER_RELEASE_TOOLKIT_PATH||'/app/infra/release-toolkit/release.py',
    pythonBin:env.PYTHON_BIN||'python3'
  };
}

export function createServer(cfg){
  const hits=new Map();
  return http.createServer(async(req,res)=>{
    const path=new URL(req.url,'http://localhost').pathname;
    if(req.method==='GET'&&path==='/healthz')return json(res,200,{status:'ok'});
    if(req.method==='GET'&&path==='/v1/public-key')return json(res,200,{keyId:cfg.basePolicy.keyId,publicKey:await readFile(cfg.publicKeyPath,'utf8')});
    if(req.method!=='POST'||path!=='/v1/sign')return json(res,404,{error:'NOT_FOUND'});
    const ip=req.socket.remoteAddress||'unknown',now=Date.now();
    if(hits.size>1000)for(const [key,values] of hits)if(!values.some(t=>now-t<60000))hits.delete(key);
    const recent=(hits.get(ip)||[]).filter(t=>now-t<60000);
    if(recent.length>=20)return json(res,429,{error:'RATE_LIMITED'});
    recent.push(now);hits.set(ip,recent);
    try{
      if(!String(req.headers.authorization||'').startsWith('Bearer '))return json(res,401,{error:'OIDC_REQUIRED'});
      if(!String(req.headers['content-type']||'').startsWith('application/json'))return json(res,415,{error:'CONTENT_TYPE'});
      const token=String(req.headers.authorization).slice(7);
      const claims=await verifyOidcToken(token,cfg);
      const body=await readRequest(req);
      const result=await signBundle(body,claims,cfg);
      const raw=Buffer.from(JSON.stringify(result.envelope));
      return json(res,200,{keyId:result.envelope.keyId,sha256:(await import('node:crypto')).createHash('sha256').update(raw).digest('hex'),envelope:result.envelope,provenance:result.claims});
    }catch(error){
      const status=error.status||(error.message==='OIDC_JWKS_UNAVAILABLE'?503:(/OIDC_/.test(error.message)?401:400));
      if(status>=500)process.stderr.write('release-signer request failed\n');
      return json(res,status,{error:status===401?error.message:'SIGNING_REJECTED',detail:status===401?undefined:String(error.message||'').slice(0,120)});
    }
  });
}

if(process.argv[1]&&new URL(import.meta.url).pathname===process.argv[1]){
  const cfg=await createSignerConfig();
  const server=createServer(cfg);
  const port=Number(process.env.RELEASE_SIGNER_PORT||8080);
  server.listen(port,'0.0.0.0',()=>process.stdout.write('CCVV Release Signer ready on '+port+'\n'));
  const stop=()=>server.close(()=>process.exit(0));
  process.on('SIGTERM',stop);process.on('SIGINT',stop);
}
