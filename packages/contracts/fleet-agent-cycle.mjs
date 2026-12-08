// Internal agent orchestration, deliberately not wired to a production transport.
// The locally configured trusted runtime adapter owns actual package preparation,
// host admission, execution, and independent observation. No remote shell inputs.
import {jobSpec,specDigest,observation} from './fleet-dispatch.mjs';
import {createNodeRequest,inspectExecution,reserveExecution,recordObservation,releaseExecution,verifyStartGrant} from './fleet-execution-guard.mjs';
const fail=code=>{throw Object.assign(Error(code),{code})};
const binding=j=>({jobId:j.id??j.jobId,fence:j.fence});
export function fleetAgent({journal,privateKey,transport,runtime,clock=Date.now}){
 if(typeof transport!=='function'||!runtime||['prepare','apply','observe'].some(k=>typeof runtime[k]!=='function'))fail('AGENT_ADAPTER_REQUIRED');
 let busy=false;
 async function request(action,payload){
  const envelope=await createNodeRequest(journal,{action,payload,privateKey,now:clock()});
  return transport(envelope);
 }
 async function acknowledge(receipt){
  const response=await request('release',{jobId:receipt.jobId,fence:receipt.fence,receipt});
  if(response?.job?.id!==receipt.jobId||response.job.nodeId!==journal.nodeId||response.job.fence!==receipt.fence||!Number.isSafeInteger(response.job.releasedAt)||response.job.releasedAt<receipt.completedAt)fail('AGENT_RELEASE_UNCONFIRMED');
 }
 async function finish(active){
  const grant=active.envelope.payload,b=binding(grant);
  const response=await request('finish',{...b,result:active.result});
  const receipt=await releaseExecution({...journal,receipt:response?.receipt});
  await acknowledge(receipt);
  return {status:'RELEASED',...b,result:active.result};
 }
 async function cycle(){
  if(busy)fail('AGENT_CYCLE_BUSY');busy=true;
  try{
   const state=await inspectExecution(journal);
   // An intent with no independently verified result may already have mutated
   // the host. Never invoke the runtime again automatically.
   if(state.active?.status==='INTENT')return {status:'RECONCILIATION_REQUIRED',...binding(state.active.envelope.payload)};
   if(state.active?.status==='OBSERVED')return await finish(state.active);
   // The terminal receipt survives restart and allows idempotent resend if the
   // last release response was lost. A later version may compact these acks.
   if(state.lastReceipt)await acknowledge(state.lastReceipt);
   const claimed=await request('claim',{}),job=claimed?.job;
   if(claimed?.job===null)return {status:'IDLE'};
   if(!job||job.nodeId!==journal.nodeId||job.status!=='LEASED'||!Number.isSafeInteger(job.fence)||job.fence<=state.watermark||!Number.isSafeInteger(job.leaseUntil)||job.leaseUntil<=clock())fail('AGENT_CLAIM_INVALID');
   const spec=jobSpec(job),b=binding(job);
   // Preparation is required to be side-effect-free with respect to running apps.
   const prepared=await runtime.prepare(spec);
   if(job.leaseUntil<=clock())fail('AGENT_LEASE_EXPIRED');
   const response=await request('start',b);
   const grant=verifyStartGrant(response?.grant,journal.pinnedKey,journal.nodeId,clock());
   if(grant.jobId!==b.jobId||grant.fence!==b.fence||specDigest(grant.spec)!==specDigest(spec))fail('AGENT_GRANT_MISMATCH');
   await reserveExecution({...journal,envelope:response.grant,now:clock()});
   // Reservation performs durable I/O; verify the permit again before the first
   // host mutation. If time expired, keep INTENT and require reconciliation.
   verifyStartGrant(response.grant,journal.pinnedKey,journal.nodeId,clock());
   // No auto-retry, even if apply throws. Only independent local observation may
   // establish applied/restored. Ambiguous results retain the durable intent.
   let renewChain=Promise.resolve(),renewError;
   const renew=(step)=>{const task=renewChain.then(async()=>{if(renewError)throw renewError;const r=await request('renew',{...b,...(step?{step}:{})});if(r?.job?.id!==b.jobId||r.job.fence!==b.fence||r.job.status!=='EXECUTING'||r.job.leaseUntil<=clock())fail('AGENT_RENEW_UNCONFIRMED');});renewChain=task.catch(e=>{renewError=e});return task};
   // Keep a single serialized signed request stream while a local operation runs.
   const timer=setInterval(()=>{void renew().catch(()=>{})},15000);
   try{
    await runtime.apply({spec,prepared,jobId:b.jobId,fence:b.fence,progress:renew});
    await renew('VERIFY_RESULT');
    const result=observation(spec,await runtime.observe({spec,jobId:b.jobId,fence:b.fence}));
    clearInterval(timer);await renewChain;
    // Preserve a verified local observation even if network renewal was lost.
    await recordObservation(journal,{...b,result});
    if(renewError)throw renewError;
   }finally{clearInterval(timer);await renewChain;}
   return await finish((await inspectExecution(journal)).active);
  }finally{busy=false}
 }
 return {cycle};
}
