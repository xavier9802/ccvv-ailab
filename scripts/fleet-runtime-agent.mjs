// Dedicated pilot node only. Local operator configures the trusted Docker
// executor, fixed artifact mount, controller key pin and local ingress.
import {readFile,lstat} from 'node:fs/promises';
import {createPrivateKey} from 'node:crypto';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {fleetAgent} from '../packages/contracts/fleet-agent-cycle.mjs';
import {provisionJournal} from '../packages/contracts/fleet-execution-guard.mjs';
import {nativeFleetRuntime} from '../services/selfhost-worker/fleet-native-runtime.mjs';
import {validateConfig,reportOnce} from './node-agent.mjs';
const fail=c=>{throw Error(c)};
export function dispatchTransport(origin,fetcher=fetch){
 const u=new URL(origin);if(u.origin!==origin||u.protocol!=='https:'||u.username||u.password)fail('FLEET_TRANSPORT_HTTPS');
 return async envelope=>{
  const r=await fetcher(origin+'/api/fleet/dispatch',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(envelope),redirect:'error',cache:'no-store',signal:AbortSignal.timeout(10000)});
  if(!r.ok){await r.body?.cancel();fail('FLEET_DISPATCH_HTTP_'+r.status)}
  const reader=r.body?.getReader();if(!reader)fail('FLEET_DISPATCH_BODY');let n=0,parts=[];
  try{while(true){const {done,value}=await reader.read();if(done)break;n+=value.length;if(n>16384)fail('FLEET_DISPATCH_BODY');parts.push(value)}}finally{await reader.cancel().catch(()=>{})}
  return JSON.parse(Buffer.concat(parts).toString('utf8'));
 };
}
async function localFile(path,max,secret=false){const s=await lstat(path);if(!s.isFile()||s.isSymbolicLink()||s.size>max||(secret&&(s.mode&0o077)))fail('FLEET_LOCAL_FILE');return readFile(path)}
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function main(){
 const [op,file,...extra]=process.argv.slice(2);if(!file||extra.length||!['provision','run'].includes(op))fail('USAGE: fleet-runtime-agent provision|run LOCAL_CONFIG');
 if(process.env.NP_FLEET_PILOT_ENABLED!=='true')fail('FLEET_PILOT_DISABLED');
 const c=JSON.parse(await localFile(resolve(file),16384,true));
 const monitor=validateConfig(c.monitor),nodeId=monitor.nodeId;
 const journal={directory:c.journalDirectory,nodeId,pinnedKey:(await localFile(c.controllerPublicKeyFile,8192)).toString('utf8')};
 if(op==='provision'){await provisionJournal(journal);return}
 const privateKey=createPrivateKey(await localFile(c.nodePrivateKeyFile,8192,true));if(privateKey.asymmetricKeyType!=='ed25519')fail('FLEET_NODE_KEY');
 const policy=JSON.parse(await localFile('/fleet-policy/installer-trust.json',65536));
 const runtime=nativeFleetRuntime({nodeId,instance:c.instance,origin:c.nodeOrigin,hostRoot:c.hostRoot,policy});
 const agent=fleetAgent({journal,privateKey,transport:dispatchTransport(monitor.origin),runtime});
 let stop=false,reporting=false;
 process.on('SIGTERM',()=>stop=true);process.on('SIGINT',()=>stop=true);
 async function heartbeat(){if(reporting)return;reporting=true;try{await reportOnce(monitor,privateKey)}catch{console.error('FLEET_HEARTBEAT_FAILED')}finally{reporting=false}}
 await heartbeat();const timer=setInterval(()=>{void heartbeat()},30000);
 try{while(!stop){try{const r=await agent.cycle();console.log(JSON.stringify(r));if(r.status==='RECONCILIATION_REQUIRED')break}catch(e){console.error('FLEET_CYCLE_FAILED');break}if(!stop)await sleep(5000)}}finally{clearInterval(timer)}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href)await main();
