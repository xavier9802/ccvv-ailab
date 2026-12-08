// v2 durable node journal. Explicit provisioning, no auto recreation.
// Only a trusted exclusive agent may write this directory. A crash holding the
// operation lock is intentionally an operator-reconciliation event.
import {createHash,createPublicKey,sign,verify,randomUUID} from 'node:crypto';
import {lstat,mkdir,open,readFile,realpath,rename,unlink} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {dispatchSpec,jobSpec,specDigest,observation,terminalReceipt} from './fleet-dispatch.mjs';
import {signNodeRequest} from './fleet-node-request.mjs';
const fail=code=>{throw Object.assign(Error(code),{code})};
const id=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const hex=/^[a-f0-9]{64}$/;
const int=(v,min,max)=>Number.isSafeInteger(v)&&v>=min&&v<=max;
const exact=(v,keys)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).sort().join(',')===keys;
const str=(v,re)=>typeof v==='string'&&re.test(v);
const hash=v=>createHash('sha256').update(v).digest('hex');
function key(pem){const k=createPublicKey(pem);if(k.asymmetricKeyType!=='ed25519')fail('GUARD_CONTROLLER_KEY');return k}
const fingerprint=pem=>hash(key(pem).export({type:'spki',format:'der'}));
function canonical(g){if(!exact(g,'expiresAt,fence,format,issuedAt,jobId,spec')||g.format!==2||!str(g.jobId,id)||!int(g.fence,1,Number.MAX_SAFE_INTEGER)||!int(g.issuedAt,1,8640000000000000)||!int(g.expiresAt,g.issuedAt+1,g.issuedAt+60000))fail('GUARD_GRANT_INVALID');return {format:2,jobId:g.jobId,fence:g.fence,issuedAt:g.issuedAt,expiresAt:g.expiresAt,spec:dispatchSpec(g.spec)}}
function canonicalReceipt(r){if(!exact(r,'completedAt,fence,format,jobId,nodeId,result,specDigest')||r.format!==2||!str(r.jobId,id)||!str(r.nodeId,id)||!str(r.specDigest,hex)||!int(r.fence,1,Number.MAX_SAFE_INTEGER)||!int(r.completedAt,1,8640000000000000)||!exact(r.result,'observedDigest,outcome')||!['applied','restored'].includes(r.result.outcome)||!(r.result.observedDigest===null||str(r.result.observedDigest,hex)))fail('GUARD_RECEIPT_INVALID');return {format:2,jobId:r.jobId,nodeId:r.nodeId,fence:r.fence,specDigest:r.specDigest,completedAt:r.completedAt,result:{outcome:r.result.outcome,observedDigest:r.result.observedDigest}}}
const bytes=(domain,v)=>Buffer.from('CCVV-AILAB-FLEET-'+domain+'/2\n'+JSON.stringify(v));
function envelope(domain,v,privateKey){return {payload:v,signature:sign(null,bytes(domain,v),privateKey).toString('base64')}}
function verifyEnvelope(domain,e,pinned,normalize){if(!exact(e,'payload,signature')||!str(e.signature,/^[A-Za-z0-9+/]{86}==$/))fail('GUARD_SIGNATURE');const sig=Buffer.from(e.signature,'base64'),v=normalize(e.payload);if(sig.toString('base64')!==e.signature||!verify(null,bytes(domain,v),key(pinned),sig))fail('GUARD_SIGNATURE');return v}
export function signStartGrant(job,privateKey,issuedAt){if(job.status!=='EXECUTING')fail('GUARD_JOB_NOT_STARTED');return envelope('START',canonical({format:2,jobId:job.id,fence:job.fence,issuedAt,expiresAt:job.leaseUntil,spec:jobSpec(job)}),privateKey)}
export function verifyStartGrant(e,pinned,nodeId,now){const g=verifyEnvelope('START',e,pinned,canonical);if(g.spec.nodeId!==nodeId||!int(now,1,8640000000000000)||g.issuedAt>now+5000||g.expiresAt<=now)fail('GUARD_NODE_OR_EXPIRY');return g}
export function signTerminalReceipt(job,privateKey){return envelope('TERMINAL',canonicalReceipt(terminalReceipt(job)),privateKey)}
export function verifyTerminalReceipt(e,pinned){return verifyEnvelope('TERMINAL',e,pinned,canonicalReceipt)}
async function syncDir(dir){const f=await open(dir,'r');try{await f.sync()}finally{await f.close()}}
async function directory(path){const dir=resolve(path),s=await lstat(dir);if(!s.isDirectory()||s.isSymbolicLink()||await realpath(dir)!==dir||s.mode&0o077||(process.getuid&&s.uid!==process.getuid()))fail('GUARD_DIRECTORY_UNSAFE');return dir}
async function safeRead(p){const s=await lstat(p);if(!s.isFile()||s.isSymbolicLink()||s.mode&0o077||s.size>16384||(process.getuid&&s.uid!==process.getuid()))fail('GUARD_RECORD_INVALID');return JSON.parse(await readFile(p,'utf8'))}
async function writeAtomic(dir,value){const tmp=join(dir,'.journal-'+randomUUID()),f=await open(tmp,'wx',0o600);try{await f.writeFile(JSON.stringify(value)+'\n');await f.sync()}finally{await f.close()}await rename(tmp,join(dir,'journal.json'));await syncDir(dir)}
export async function provisionJournal({directory:path,pinnedKey,nodeId}){if(!str(nodeId,id))fail('GUARD_NODE_INVALID');const p=resolve(path);await mkdir(p,{mode:0o700});const dir=await directory(p);await syncDir(resolve(dir,'..'));await writeAtomic(dir,{format:2,nodeId,controller:fingerprint(pinnedKey),watermark:0,requestCounter:0,active:null,lastReceipt:null});return true}
async function readJournal(dir,pinned,nodeId){const s=await safeRead(join(dir,'journal.json'));if(!exact(s,'active,controller,format,lastReceipt,nodeId,requestCounter,watermark')||s.format!==2||s.nodeId!==nodeId||s.controller!==fingerprint(pinned)||!int(s.watermark,0,Number.MAX_SAFE_INTEGER)||!int(s.requestCounter,0,Number.MAX_SAFE_INTEGER))fail('GUARD_RECORD_INVALID');
 if(s.lastReceipt!==null){const r=canonicalReceipt(s.lastReceipt);if(r.nodeId!==nodeId||r.fence!==s.watermark)fail('GUARD_RECORD_INVALID')}else if(s.watermark!==0)fail('GUARD_RECORD_INVALID');
 if(s.active!==null){const a=s.active;if(!exact(a,'envelope,result,status')||!['INTENT','OBSERVED'].includes(a.status))fail('GUARD_RECORD_INVALID');const g=verifyEnvelope('START',a.envelope,pinned,canonical);if(g.spec.nodeId!==nodeId||g.fence<=s.watermark||a.status==='INTENT'&&a.result!==null)fail('GUARD_RECORD_INVALID');if(a.status==='OBSERVED')observation(g.spec,a.result)}
 return s}
async function locked(opts,fn){const dir=await directory(opts.directory),p=join(dir,'operation.lock');let f;try{f=await open(p,'wx',0o600)}catch(e){if(e.code==='EEXIST')fail('GUARD_OPERATION_LOCKED');throw e}try{await f.writeFile('exclusive operation\n');await f.sync()}finally{await f.close()}await syncDir(dir);
 // Failed validation never mutates state; unexpected IO failure preserves lock.
 let result;try{const s=await readJournal(dir,opts.pinnedKey,opts.nodeId);result=await fn(s)}catch(e){if(e.code&&e.code.startsWith('GUARD_')||e.code&&e.code.startsWith('DISPATCH_')){await unlink(p);await syncDir(dir)}throw e}
 if(result.write)await writeAtomic(dir,result.state);await unlink(p);await syncDir(dir);return result.value}
export async function inspectExecution(opts){const dir=await directory(opts.directory);return readJournal(dir,opts.pinnedKey,opts.nodeId)}
export async function reserveExecution(opts){const g=verifyStartGrant(opts.envelope,opts.pinnedKey,opts.nodeId,opts.now??Date.now());return locked(opts,async s=>{verifyStartGrant(opts.envelope,opts.pinnedKey,opts.nodeId,opts.now??Date.now());if(s.active)fail('GUARD_ALREADY_RESERVED');if(g.fence<=s.watermark)fail('GUARD_FENCE_REPLAY');s.active={status:'INTENT',envelope:opts.envelope,result:null};return {write:true,state:s,value:g}})}
// Called only after the reviewed executor has independently verified the
// running digest/health, or restored baseline/absence. No execution here.
export async function recordObservation(opts,{jobId,fence,result}){return locked(opts,async s=>{if(!s.active)fail('GUARD_NO_ACTIVE');const g=verifyEnvelope('START',s.active.envelope,opts.pinnedKey,canonical);if(g.jobId!==jobId||g.fence!==fence)fail('GUARD_OBSERVATION_MISMATCH');const v=observation(g.spec,result);if(s.active.status==='OBSERVED'&&JSON.stringify(s.active.result)!==JSON.stringify(v))fail('GUARD_OBSERVATION_CONFLICT');s.active={...s.active,status:'OBSERVED',result:v};return {write:true,state:s,value:v}})}
export async function releaseExecution(opts){const r=verifyTerminalReceipt(opts.receipt,opts.pinnedKey);return locked(opts,async s=>{if(r.nodeId!==opts.nodeId)fail('GUARD_RECEIPT_MISMATCH');if(!s.active&&s.lastReceipt&&JSON.stringify(s.lastReceipt)===JSON.stringify(r))return {write:false,value:r};if(!s.active||s.active.status!=='OBSERVED')fail('GUARD_OBSERVATION_REQUIRED');const g=verifyEnvelope('START',s.active.envelope,opts.pinnedKey,canonical);
 if(r.jobId!==g.jobId||r.fence!==g.fence||r.specDigest!==specDigest(g.spec)||r.completedAt<g.issuedAt||JSON.stringify(r.result)!==JSON.stringify(s.active.result))fail('GUARD_RECEIPT_MISMATCH');
 s.watermark=r.fence;s.lastReceipt=r;s.active=null;return {write:true,state:s,value:r}})}

// Persist request counter before signing, including on restart. Gaps after
// a failed send are legal. Never recover a lost journal by resetting to zero.
export async function createNodeRequest(opts,{action,payload,privateKey,now=Date.now()}){
 const p=await locked(opts,async s=>{if(s.requestCounter>=Number.MAX_SAFE_INTEGER)fail('GUARD_REQUEST_COUNTER_EXHAUSTED');s.requestCounter++;const value={format:1,nodeId:opts.nodeId,counter:s.requestCounter,sentAt:now,action,payload};return {write:true,state:s,value}});
 return signNodeRequest(p,privateKey)
}
