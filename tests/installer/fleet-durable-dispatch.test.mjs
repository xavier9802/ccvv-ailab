import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,writeFile,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {generateKeyPairSync,randomUUID} from 'node:crypto';
import {initialDispatch,enqueueDispatch,claimDispatch,startDispatch,expireDispatch,finishDispatch,reconcileDispatch,terminalReceipt,acknowledgeRelease} from '../../packages/contracts/fleet-dispatch.mjs';
import {provisionJournal,inspectExecution,reserveExecution,recordObservation,releaseExecution,signStartGrant,signTerminalReceipt,createNodeRequest} from '../../packages/contracts/fleet-execution-guard.mjs';
const now=1700000000000;
function setup(){
 const nodeId=randomUUID(),node={id:nodeId,enabled:true,receivedAt:now,report:{nodeId,arch:'x64',sentAt:now,memoryAvailableMiB:4096,diskFreeMiB:30000,cpuCount:4,load1Milli:100}};
 const spec={appId:'com.example.fixture',nodeId,operation:'install',version:'1.0.0',stateless:true,packageDigest:'a'.repeat(64),artifactDigest:'b'.repeat(64),baselineDigest:null,resources:{cpuMilli:200,memoryMiB:256,diskMiB:512}};
 const q=enqueueDispatch(initialDispatch(),[node],spec,now),l=claimDispatch(q.state,[node],nodeId,now+1),e=startDispatch(l.state,[node],nodeId,l.job.id,l.job.fence,now+2);
 return {nodeId,node,spec,q,l,e};
}
async function fixture(t){
 const s=setup(),root=await mkdtemp(join(tmpdir(),'fleet-guard-'));t.after(()=>rm(root,{recursive:true,force:true}));
 const {privateKey,publicKey}=generateKeyPairSync('ed25519'),pinnedKey=publicKey.export({type:'spki',format:'pem'}),directory=join(root,'journal');
 const opts={directory,pinnedKey,nodeId:s.nodeId};
 await provisionJournal(opts);
 const envelope=signStartGrant(s.e.job,privateKey,now+2);
 return {...s,root,opts,privateKey,envelope,request:{...opts,envelope,now:now+3}};
}
test('expired unstarted lease is reclaimed with new fence; old lease rejected',()=>{
 const {node,nodeId,l}=setup(),time=now+60002;
 const expired=expireDispatch(l.state,time);assert.equal(expired.jobs[0].status,'QUEUED');
 const next=claimDispatch(expired,[node],nodeId,time);assert.ok(next.job.fence>l.job.fence);
 assert.throws(()=>startDispatch(next.state,[node],nodeId,l.job.id,l.job.fence,time),/LEASE_INVALID/);
});
test('expired execution stays uncertain and blocks dispatch',()=>{
 const {e,node,spec}=setup(),time=now+60003,s=expireDispatch(e.state,time);
 assert.equal(s.jobs[0].status,'UNCERTAIN');
 assert.throws(()=>enqueueDispatch(s,[node],spec,time),/APP_BUSY/);
 assert.throws(()=>finishDispatch(s,spec.nodeId,e.job.id,e.job.fence,{outcome:'applied',observedDigest:spec.packageDigest},time),/LEASE_INVALID/);
 const settled=reconcileDispatch(s,e.job.id,e.job.fence,{outcome:'restored',observedDigest:null},'fixture-verified',time);
 assert.equal(settled.job.status,'FAILED_RESTORED');
});
test('concurrent reservations and restart never grant duplicate execution',async t=>{
 const {opts,request}=await fixture(t);
 const results=await Promise.allSettled(Array.from({length:8},()=>reserveExecution(request)));
 assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
 assert.equal((await inspectExecution(opts)).active.status,'INTENT');
 await assert.rejects(reserveExecution(request),/ALREADY_RESERVED/);
});
test('wrong node, expired and tampered full-spec grants are rejected',async t=>{
 const {request,envelope}=await fixture(t);
 await assert.rejects(reserveExecution({...request,nodeId:randomUUID()}),/NODE_OR_EXPIRY/);
 await assert.rejects(reserveExecution({...request,now:envelope.payload.expiresAt}),/NODE_OR_EXPIRY/);
 await assert.rejects(reserveExecution({...request,envelope:{...envelope,payload:{...envelope.payload,spec:{...envelope.payload.spec,artifactDigest:'c'.repeat(64)}}}}),/SIGNATURE/);
});
test('terminal observation and signed receipt required before release; replay safe',async t=>{
 const {opts,request,e,spec,nodeId,privateKey}=await fixture(t);
 await reserveExecution(request);
 const result={outcome:'applied',observedDigest:spec.packageDigest};
 const finished=finishDispatch(e.state,nodeId,e.job.id,e.job.fence,result,now+4);
 const receipt=signTerminalReceipt(finished.job,privateKey);
 await assert.rejects(releaseExecution({...opts,receipt}),/OBSERVATION_REQUIRED/);
 await assert.rejects(recordObservation(opts,{jobId:e.job.id,fence:e.job.fence,result:{outcome:'applied',observedDigest:'c'.repeat(64)}}),/RESULT_INVALID/);
 await assert.rejects(recordObservation(opts,{jobId:randomUUID(),fence:e.job.fence,result}),/OBSERVATION_MISMATCH/);
 await recordObservation(opts,{jobId:e.job.id,fence:e.job.fence,result});
 await assert.rejects(recordObservation(opts,{jobId:e.job.id,fence:e.job.fence,result:{outcome:'restored',observedDigest:null}}),/OBSERVATION_CONFLICT/);
 await releaseExecution({...opts,receipt});await releaseExecution({...opts,receipt});
 assert.equal((await inspectExecution(opts)).watermark,e.job.fence);
 await assert.rejects(reserveExecution(request),/FENCE_REPLAY/);
 const ack=acknowledgeRelease(finished.state,nodeId,e.job.id,e.job.fence,terminalReceipt(finished.job),now+5);
 assert.equal(ack.job.releasedAt,now+5);
});
test('crash operation lock blocks further writes',async t=>{
 const {opts,request}=await fixture(t);
 await writeFile(join(opts.directory,'operation.lock'),'crashed',{mode:0o600});
 await assert.rejects(reserveExecution(request),/OPERATION_LOCKED/);
});
test('missing or corrupt journal cannot be recreated by reserve',async t=>{
 const {opts,request}=await fixture(t);
 await rm(join(opts.directory,'journal.json'));
 await assert.rejects(reserveExecution(request));
 await assert.rejects(provisionJournal(opts),/EEXIST/);
});

test('durable node counter is preserved across real process restart',async t=>{
 const {opts,root}=await fixture(t),node=generateKeyPairSync('ed25519'),privateKey=node.privateKey.export({type:'pkcs8',format:'pem'});
 const keyFile=join(root,'node.pem');await writeFile(keyFile,privateKey,{mode:0o600});
 const first=await createNodeRequest(opts,{action:'claim',payload:{},privateKey,now});
 assert.equal(first.request.counter,1);
 const moduleURL=new URL('../../packages/contracts/fleet-execution-guard.mjs',import.meta.url).href;
 const script="import {createNodeRequest} from "+JSON.stringify(moduleURL)+";import {readFile} from 'node:fs/promises';const o=JSON.parse(process.argv[1]);const k=await readFile(process.argv[2]);console.log(JSON.stringify(await createNodeRequest(o,{action:'claim',payload:{},privateKey:k,now:"+now+"})))";
 const child=await promisify(execFile)(process.execPath,['--input-type=module','-e',script,JSON.stringify(opts),keyFile]);assert.equal(JSON.parse(child.stdout).request.counter,2);assert.equal((await inspectExecution(opts)).requestCounter,2);
});
