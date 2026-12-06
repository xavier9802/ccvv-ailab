import {createHash} from 'node:crypto';
import {lstat,readdir,readFile} from 'node:fs/promises';
import {join,relative,sep} from 'node:path';

export const RELEASE_CHANNELS=Object.freeze(['stable','beta','nightly']);
const HASH=/^[a-f0-9]{64}$/;
const KEY_ID=/^[A-Za-z0-9_-]{1,64}$/;

function reject(code){throw Object.assign(new Error(code),{code});}
async function regularFile(path){
  const stat=await lstat(path);
  if(!stat.isFile()||stat.isSymbolicLink())reject('RELEASE_FILE_INVALID');
}
function decodeEnvelope(raw,expectedChannel,expectedSequence){
  let envelope;
  try{envelope=JSON.parse(raw.toString('utf8'));}catch{reject('RELEASE_ENVELOPE_JSON_INVALID');}
  if(!envelope||Object.keys(envelope).sort().join(',')!=='keyId,payload,signature')reject('RELEASE_ENVELOPE_INVALID');
  if(typeof envelope.keyId!=='string'||!KEY_ID.test(envelope.keyId))reject('RELEASE_KEY_ID_INVALID');
  if(typeof envelope.payload!=='string'||!envelope.payload||typeof envelope.signature!=='string')reject('RELEASE_ENVELOPE_INVALID');
  const payload=Buffer.from(envelope.payload,'base64');
  const signature=Buffer.from(envelope.signature,'base64');
  if(payload.length===0||payload.toString('base64')!==envelope.payload||signature.length!==64||signature.toString('base64')!==envelope.signature)reject('RELEASE_ENCODING_INVALID');
  let manifest;
  try{manifest=JSON.parse(payload.toString('utf8'));}catch{reject('RELEASE_MANIFEST_JSON_INVALID');}
  if(manifest?.format!==1||manifest.product!=='ccvv-ailab'||!RELEASE_CHANNELS.includes(manifest.channel))reject('RELEASE_MANIFEST_INVALID');
  if(!Number.isSafeInteger(manifest.sequence)||manifest.sequence<1||!Number.isSafeInteger(manifest.fromSequence)||manifest.fromSequence<0||manifest.fromSequence>=manifest.sequence)reject('RELEASE_SEQUENCE_INVALID');
  if(typeof manifest.version!=='string'||!manifest.version||!Number.isSafeInteger(manifest.issuedAt)||!Number.isSafeInteger(manifest.expiresAt)||manifest.expiresAt<=manifest.issuedAt)reject('RELEASE_MANIFEST_INVALID');
  if(expectedChannel&&manifest.channel!==expectedChannel)reject('RELEASE_CHANNEL_MISMATCH');
  if(expectedSequence!==undefined&&manifest.sequence!==expectedSequence)reject('RELEASE_SEQUENCE_MISMATCH');
  if(!manifest.components||typeof manifest.components!=='object'||Array.isArray(manifest.components))reject('RELEASE_COMPONENTS_INVALID');
  const payloadSha256=createHash('sha256').update(payload).digest('hex');
  return {envelope,manifest,payloadSha256};
}
function entryFor(record,archivePath){
  const m=record.manifest;
  return {
    channel:m.channel,version:m.version,sequence:m.sequence,fromSequence:m.fromSequence,
    issuedAt:m.issuedAt,expiresAt:m.expiresAt,keyId:record.envelope.keyId,
    payloadSha256:record.payloadSha256,archivePath,notes:m.notes||'',
    components:m.components
  };
}
async function scanChannel(root,channel){
  const base=join(root,'releases',channel),records=[];
  let entries=[];
  try{entries=await readdir(base,{withFileTypes:true});}catch(error){if(error.code==='ENOENT')entries=[];else throw error;}
  for(const dir of entries){
    if(dir.isSymbolicLink()||!dir.isDirectory()||!/^[1-9][0-9]*$/.test(dir.name))reject('RELEASE_ARCHIVE_DIRECTORY_INVALID');
    const sequence=Number(dir.name);
    if(!Number.isSafeInteger(sequence))reject('RELEASE_SEQUENCE_INVALID');
    const dirPath=join(base,dir.name),files=await readdir(dirPath,{withFileTypes:true});
    for(const file of files){
      if(file.isSymbolicLink()||!file.isFile()||!file.name.endsWith('.json'))reject('RELEASE_ARCHIVE_FILE_INVALID');
      const hash=file.name.slice(0,-5);
      if(!HASH.test(hash))reject('RELEASE_ARCHIVE_NAME_INVALID');
      const path=join(dirPath,file.name);
      await regularFile(path);
      const raw=await readFile(path),record=decodeEnvelope(raw,channel,sequence);
      if(record.payloadSha256!==hash)reject('RELEASE_ARCHIVE_DIGEST_MISMATCH');
      records.push({...record,archivePath:relative(root,path).split(sep).join('/')});
    }
  }
  records.sort((a,b)=>b.manifest.issuedAt-a.manifest.issuedAt||b.manifest.sequence-a.manifest.sequence);
  const seen=new Set();
  for(const record of records){const seq=record.manifest.sequence;if(seen.has(seq))reject('RELEASE_SEQUENCE_DUPLICATE');seen.add(seq);}
  return records;
}
async function readPointer(root,path,channel){
  try{
    const full=join(root,path);await regularFile(full);
    return decodeEnvelope(await readFile(full),channel);
  }catch(error){if(error.code==='ENOENT')return null;throw error;}
}

export async function buildReleaseIndex(root,{now=Math.floor(Date.now()/1000)}={}){
  const marker=join(root,'.ccvv-release-site');
  await regularFile(marker);
  const releases=[],channels={};
  for(const channel of RELEASE_CHANNELS){
    const records=await scanChannel(root,channel);
    const latest=await readPointer(root,channel+'.json',channel);
    let latestEntry=null;
    if(latest){
      const matching=records.find(r=>r.manifest.sequence===latest.manifest.sequence&&r.payloadSha256===latest.payloadSha256);
      if(!matching||matching.envelope.signature!==latest.envelope.signature||matching.envelope.keyId!==latest.envelope.keyId)reject('RELEASE_LATEST_ARCHIVE_MISSING');
      const routePath=channel+'/from-'+latest.manifest.fromSequence+'.json';
      const route=await readPointer(root,routePath,channel);
      if(!route||route.manifest.sequence!==latest.manifest.sequence||route.payloadSha256!==latest.payloadSha256||route.envelope.signature!==latest.envelope.signature)reject('RELEASE_SOURCE_ROUTE_MISMATCH');
      latestEntry={...entryFor(matching,matching.archivePath),latestPath:channel+'.json',routePath};
    }
    const entries=records.map(r=>entryFor(r,r.archivePath));
    releases.push(...entries);
    channels[channel]={latest:latestEntry,releaseCount:entries.length};
  }
  releases.sort((a,b)=>b.issuedAt-a.issuedAt||b.sequence-a.sequence||a.channel.localeCompare(b.channel));
  return {format:1,product:'ccvv-ailab',generatedAt:now,channels,releases};
}
