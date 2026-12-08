// Independently signed agent requests. Counters are stored by controller.
import {createPublicKey,sign,verify} from 'node:crypto';
import {nodeKey} from './node-fleet.mjs';
const fail=code=>{throw Object.assign(Error(code),{code})};
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const exact=(v,k)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).sort().join(',')===k;
const id=v=>typeof v==='string'&&uuid.test(v);
const pos=v=>Number.isSafeInteger(v)&&v>0;
function ordered(v,depth=0){if(depth>8)fail('DISPATCH_REQUEST_INVALID');if(v===null||typeof v==='boolean'||typeof v==='string'&&v.length<=256||Number.isSafeInteger(v))return v;if(!v||typeof v!=='object'||Array.isArray(v)||Object.keys(v).length>12)fail('DISPATCH_REQUEST_INVALID');return Object.fromEntries(Object.keys(v).sort().map(k=>{if(!/^[A-Za-z][A-Za-z0-9]*$/.test(k)||k.length>32||k==='constructor'||k==='prototype')fail('DISPATCH_REQUEST_INVALID');return [k,ordered(v[k],depth+1)]}))}
function normalize(p){if(!exact(p,'action,counter,format,nodeId,payload,sentAt')||p.format!==1||!id(p.nodeId)||!pos(p.counter)||!pos(p.sentAt)||!['claim','start','renew','finish','release'].includes(p.action))fail('DISPATCH_REQUEST_INVALID');const required={claim:'',start:'fence,jobId',renew:'fence,jobId',finish:'fence,jobId,result',release:'fence,jobId,receipt'}[p.action];if(!(exact(p.payload,required)||(p.action==='renew'&&exact(p.payload,'fence,jobId,step')&&typeof p.payload.step==='string'&&/^[A-Z_]{3,64}$/.test(p.payload.step)))||p.action!=='claim'&&(!id(p.payload.jobId)||!pos(p.payload.fence)))fail('DISPATCH_REQUEST_INVALID');return ordered(p)}
const bytes=p=>Buffer.from('CCVV-AILAB-DISPATCH-REQUEST/1\n'+JSON.stringify(normalize(p)));
export function signNodeRequest(p,key){return {request:normalize(p),signature:sign(null,bytes(p),key).toString('base64')}}
export function verifyNodeRequest(node,e,now){if(!node||node.enabled!==true||!exact(e,'request,signature')||typeof e.signature!=='string'||!/^[A-Za-z0-9+/]{86}==$/.test(e.signature))fail('DISPATCH_NODE_AUTH');const p=normalize(e.request),sig=Buffer.from(e.signature,'base64'),pub=nodeKey(node.publicKey);if(p.nodeId!==node.id||sig.toString('base64')!==e.signature||!verify(null,bytes(p),createPublicKey({key:Buffer.from(pub.publicKey,'base64'),format:'der',type:'spki'}),sig))fail('DISPATCH_NODE_AUTH');if(!pos(now)||p.sentAt<now-60000||p.sentAt>now+5000||p.counter<=(node.dispatchCounter??0))fail('DISPATCH_REQUEST_REPLAY_OR_TIME');return p}
