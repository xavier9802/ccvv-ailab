// V6.0 Fleet Foundation. Observational reports only: no deployment authority.
import {createHash,createPublicKey,verify,sign} from 'node:crypto';
const fail=c=>{throw Error(c)};
const id=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const int=(v,min,max)=>Number.isSafeInteger(v)&&v>=min&&v<=max;
const str=(v,re,max)=>typeof v==='string'&&v.length<=max&&re.test(v);
const exact=(v,keys)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).sort().join(',')===keys;
export const MAX_NODES=12, REPORT_INTERVAL_MS=30000, REPORT_STALE_MS=120000;
export function nodeKey(value){
 if(!str(value,/^[A-Za-z0-9+/]+={0,2}$/,128))fail('FLEET_KEY_INVALID');
 const raw=Buffer.from(value,'base64');if(raw.toString('base64')!==value)fail('FLEET_KEY_INVALID');
 let key;try{key=createPublicKey({key:raw,type:'spki',format:'der'})}catch{fail('FLEET_KEY_INVALID')}
 if(key.asymmetricKeyType!=='ed25519'||!key.export({type:'spki',format:'der'}).equals(raw))fail('FLEET_KEY_INVALID');
 return {publicKey:value,fingerprint:createHash('sha256').update(raw).digest('hex')};
}
export function nodeReport(r){
 if(!exact(r,'arch,cpuCount,diskFreeMiB,format,load1Milli,memoryAvailableMiB,memoryTotalMiB,nodeId,probes,sentAt,uptimeSec')||
 r.format!==1||!str(r.nodeId,id,36)||!['x64','arm64'].includes(r.arch)||
 !int(r.sentAt,1,8640000000000000)||!int(r.cpuCount,1,1024)||!int(r.load1Milli,0,10000000)||
 !int(r.memoryTotalMiB,64,16777216)||!int(r.memoryAvailableMiB,0,r.memoryTotalMiB)||!int(r.diskFreeMiB,0,1073741824)||!int(r.uptimeSec,0,3155760000)||
 !Array.isArray(r.probes)||r.probes.length>12)fail('FLEET_REPORT_INVALID');
 const seen=new Set();const probes=r.probes.map(p=>{if(!exact(p,'id,latencyMs,status')||!str(p.id,/^[a-z][a-z0-9-]*$/,40)||seen.has(p.id)||!['healthy','unhealthy','unreachable'].includes(p.status)||!int(p.latencyMs,0,10000))fail('FLEET_PROBE_INVALID');seen.add(p.id);return {id:p.id,status:p.status,latencyMs:p.latencyMs}});
 return {format:1,nodeId:r.nodeId,sentAt:r.sentAt,arch:r.arch,cpuCount:r.cpuCount,load1Milli:r.load1Milli,memoryTotalMiB:r.memoryTotalMiB,memoryAvailableMiB:r.memoryAvailableMiB,diskFreeMiB:r.diskFreeMiB,uptimeSec:r.uptimeSec,probes};
}
const bytes=r=>Buffer.from('CCVV-AILAB-FLEET/1\n'+JSON.stringify(nodeReport(r)));
export function signReport(r,privateKey){return {report:nodeReport(r),signature:sign(null,bytes(r),privateKey).toString('base64')}}
export function verifyReport(envelope,publicKey){
 if(!exact(envelope,'report,signature')||!str(envelope.signature,/^[A-Za-z0-9+/]{86}==$/,88))fail('FLEET_SIGNATURE_INVALID');
 const sig=Buffer.from(envelope.signature,'base64');if(sig.length!==64||sig.toString('base64')!==envelope.signature)fail('FLEET_SIGNATURE_INVALID');
 const key=nodeKey(publicKey),r=nodeReport(envelope.report);
 if(!verify(null,bytes(r),{key:Buffer.from(key.publicKey,'base64'),type:'spki',format:'der'},sig))fail('FLEET_SIGNATURE_INVALID');return r;
}
export function acceptReport(node,envelope,now=Date.now()){
 if(!node||node.enabled!==true)fail('FLEET_NODE_INACTIVE');
 const r=verifyReport(envelope,node.publicKey);
 if(r.nodeId!==node.id||r.sentAt<now-REPORT_STALE_MS||r.sentAt>now+30000)fail('FLEET_REPORT_TIME_OR_ID');
 if(r.sentAt<= (node.lastSentAt??0))fail('FLEET_REPLAY');
 if(node.receivedAt&&now-node.receivedAt<REPORT_INTERVAL_MS-5000)fail('FLEET_RATE_LIMIT');
 return {...node,lastSentAt:r.sentAt,receivedAt:now,report:r};
}
export function fleetStatus(node,now=Date.now()){return !node.enabled?'disabled':!node.receivedAt?'pending':now-node.receivedAt>REPORT_STALE_MS?'offline':'online'}
export function placementPreview(nodes,request,now=Date.now()){
 if(!exact(request,'cpuMilli,diskMiB,memoryMiB')||!int(request.memoryMiB,128,320)||!int(request.cpuMilli,100,500)||!int(request.diskMiB,32,4096))fail('FLEET_PLAN_INVALID');
 return nodes.map(n=>{const status=fleetStatus(n,now),r=n.report;const reasons=[];
 if(status!=='online')reasons.push('NODE_NOT_ONLINE');
 if(r){if(r.arch!=='x64')reasons.push('RUNTIME_ARCH_UNSUPPORTED');if(r.memoryAvailableMiB<request.memoryMiB+512)reasons.push('MEMORY_HEADROOM');if(r.diskFreeMiB<request.diskMiB+5120)reasons.push('DISK_HEADROOM');if(r.load1Milli+request.cpuMilli>r.cpuCount*700)reasons.push('CPU_LOAD_HEADROOM');}
 else reasons.push('NO_REPORT');
 return {id:n.id,name:n.name,status,eligibleForReview:reasons.length===0,reasons,mode:'advisory-only'};
 });
}
