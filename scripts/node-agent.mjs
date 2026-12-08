// Unprivileged outbound-only node monitor. No Docker socket, remote shell,
// credentials for Core, or inbound ports. Run with Node.js 22.
import {generateKeyPairSync,createPrivateKey} from 'node:crypto';
import {readFile,writeFile,lstat,statfs} from 'node:fs/promises';
import {resolve} from 'node:path';
import {cpus,totalmem,freemem,loadavg,uptime,arch} from 'node:os';
import {pathToFileURL} from 'node:url';
import {signReport} from '../packages/contracts/node-fleet.mjs';
const fail=c=>{throw Error(c)};
async function safeFile(path,max,secret=false){const s=await lstat(path);if(!s.isFile()||s.isSymbolicLink()||s.size>max||(secret&&(s.mode&0o077)))fail('NODE_AGENT_FILE_INVALID');return readFile(path)}
export async function initKey(path){const {privateKey,publicKey}=generateKeyPairSync('ed25519');await writeFile(path,privateKey.export({type:'pkcs8',format:'pem'}),{flag:'wx',mode:0o600});return {publicKey:publicKey.export({type:'spki',format:'der'}).toString('base64')}}
export function validateConfig(c){
 if(!c||Object.keys(c).sort().join(',')!=='diskPath,nodeId,origin,probes'||typeof c.origin!=='string'||typeof c.diskPath!=='string'||!c.diskPath.startsWith('/')||!Array.isArray(c.probes)||c.probes.length>12||typeof c.nodeId!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(c.nodeId))fail('NODE_AGENT_CONFIG_INVALID');
 const u=new URL(c.origin);if(u.protocol!=='https:'||u.origin!==c.origin||u.username||u.password)fail('NODE_AGENT_HTTPS_REQUIRED');
 const ids=new Set();for(const p of c.probes){if(!p||Object.keys(p).sort().join(',')!=='id,url'||typeof p.id!=='string'||!/^[a-z][a-z0-9-]{0,39}$/.test(p.id)||ids.has(p.id)||typeof p.url!=='string'||p.url.length>256)fail('NODE_AGENT_PROBE_INVALID');
 const v=new URL(p.url);if(v.protocol!=='http:'||v.hostname!=='127.0.0.1'||!v.port||v.username||v.password||v.hash||v.search||!/^\/[A-Za-z0-9/_-]*$/.test(v.pathname))fail('NODE_AGENT_LOOPBACK_PROBE_REQUIRED');ids.add(p.id)}
 return c
}
export async function collect(c,fetcher=fetch){
 validateConfig(c);const fs=await statfs(c.diskPath),mib=n=>Math.floor(n/1048576);
 let available=freemem();try{const raw=await readFile('/proc/meminfo','utf8'),v=raw.match(/^MemAvailable:\s+(\d+)\s+kB$/m);if(v)available=Number(v[1])*1024}catch{}
 const probes=await Promise.all(c.probes.map(async p=>{const t=Date.now();let status='unreachable';try{const r=await fetcher(p.url,{redirect:'error',signal:AbortSignal.timeout(3000),cache:'no-store'});status=r.ok?'healthy':'unhealthy';await r.body?.cancel()}catch{}return {id:p.id,status,latencyMs:Math.min(10000,Math.max(0,Date.now()-t))}}));
 return {format:1,nodeId:c.nodeId,sentAt:Date.now(),arch:arch(),cpuCount:cpus().length,load1Milli:Math.round(loadavg()[0]*1000),memoryTotalMiB:mib(totalmem()),memoryAvailableMiB:Math.min(mib(available),mib(totalmem())),diskFreeMiB:mib(fs.bavail*fs.bsize),uptimeSec:Math.floor(uptime()),probes};
}
export async function reportOnce(c,key,fetcher=fetch){
 validateConfig(c);const report=await collect(c,fetcher),envelope=signReport(report,key);
 const r=await fetcher(c.origin+'/api/fleet/report',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(envelope),redirect:'error',cache:'no-store',signal:AbortSignal.timeout(8000)});await r.body?.cancel();if(!r.ok)fail('NODE_AGENT_REPORT_'+r.status);return {ok:true,sentAt:report.sentAt}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 const [op,a,b,...extra]=process.argv.slice(2);if(extra.length||!a)fail('USAGE: node-agent init NEW_PRIVATE_KEY | once CONFIG PRIVATE_KEY | run CONFIG PRIVATE_KEY');
 if(op==='init'&&!b)console.log(JSON.stringify(await initKey(resolve(a))));
 else if(['once','run'].includes(op)&&b){
  if(process.getuid?.()===0)fail('NODE_AGENT_NONROOT_REQUIRED');
  const c=validateConfig(JSON.parse(await safeFile(resolve(a),8192))),key=createPrivateKey(await safeFile(resolve(b),8192,true));if(key.asymmetricKeyType!=='ed25519')fail('NODE_AGENT_KEY_INVALID');
  if(op==='once')console.log(JSON.stringify(await reportOnce(c,key)));
  else {let stop=false;process.on('SIGTERM',()=>stop=true);process.on('SIGINT',()=>stop=true);while(!stop){try{console.log(JSON.stringify(await reportOnce(c,key)))}catch(e){console.error(/^NODE_AGENT_[A-Z0-9_]+$/.test(e.message)?e.message:'NODE_AGENT_REPORT_FAILED')}if(!stop)await new Promise(r=>setTimeout(r,30000))}}
 }else fail('NODE_AGENT_USAGE');
}
