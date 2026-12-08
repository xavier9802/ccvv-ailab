// AILAB App ZIP 1.0. Unsigned, administrator-admitted Next.js standalone package.
// ZIP is an interchange format, not a trust signature. The installer enforces strict
// archive bounds, a fixed manifest contract, and the platform-pinned runtime.
import {open,mkdir,rm,lstat,realpath,stat,readFile} from 'node:fs/promises';
import {createReadStream,createWriteStream} from 'node:fs';
import {join,dirname,resolve,relative,isAbsolute,sep,posix} from 'node:path';
import {createHash} from 'node:crypto';
import {deflateRawSync,inflateRawSync,createInflateRaw} from 'node:zlib';
import {Transform} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import {nativeLayout} from './native-layout.mjs';
import {pwaProfile,validateWebManifest} from './app-pwa.mjs';
import {configurationSchema} from './app-config.mjs';

export const APP_ZIP_MAX_PACKAGE=200*1024**2,APP_ZIP_MAX_RAW=384*1024**2,APP_ZIP_MAX_FILES=12000,APP_ZIP_MAX_FILE=96*1024**2;
const fail=c=>{throw Error(c)};
const HEX=/^[a-f0-9]{64}$/;
const ID=/^[a-z][a-z0-9-]*(\.[a-z][a-z0-9-]*){2,}$/;
const SLUG=/^[a-z][a-z0-9-]{1,39}$/;
const VERSION=/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const hash=b=>createHash('sha256').update(b).digest('hex');
const crcTable=Uint32Array.from({length:256},(_,n)=>{let c=n;for(let k=0;k<8;k++)c=c&1?0xedb88320^(c>>>1):c>>>1;return c>>>0});
function crcUpdate(c,b){for(const v of b)c=crcTable[(c^v)&255]^(c>>>8);return c>>>0}
function crc32(b){return (crcUpdate(0xffffffff,b)^0xffffffff)>>>0}
async function readAt(file,length,position){const b=Buffer.alloc(length);let n=0;while(n<length){const r=await file.read(b,n,length-n,position+n);if(!r.bytesRead)fail('APP_ZIP_TRUNCATED');n+=r.bytesRead;}return b}
function safeName(name,dir=false){
 if(typeof name!=='string'||!name||name.length>512||name.includes('\\')||name.startsWith('/')||name.includes('\0')||/^[A-Za-z]:/.test(name)||/[\x00-\x1f\x7f]/.test(name))fail('APP_ZIP_PATH_INVALID');
 const raw=dir?name.slice(0,-1):name;if(!raw||raw.split('/').some(x=>!x||x==='.'||x==='..'||x.length>255||/^\.env(?:\.|$)/i.test(x)||x.toLowerCase()==='.git'))fail('APP_ZIP_PATH_INVALID');
 if(!['manifest.json','sbom.spdx.json','README.md'].includes(raw)&&!(dir&&['payload','licenses'].includes(raw))&&!raw.startsWith('payload/')&&!raw.startsWith('licenses/'))fail('APP_ZIP_ROOT_INVALID');
 return raw;
}
function manifestCheck(m){
 const allowed=['format','id','slug','version','name','description','kind','basePath','platform','runtime','runtimeDigest','entrypoint','arch','memoryMiB','cpu','stateless','pwa','configuration'];
 if(!m||typeof m!=='object'||Array.isArray(m)||Object.keys(m).some(k=>!allowed.includes(k))||m.format!==1||!ID.test(m.id||'')||m.id.length>100||!SLUG.test(m.slug||'')||!VERSION.test(m.version||'')||m.version.length>32||typeof m.name!=='string'||!m.name.trim()||m.name.length>80||typeof m.description!=='string'||m.description.length>500||m.kind!=='native'||m.basePath!=='/apps/'+m.slug||m.platform!=='0.7.x'||m.runtime!=='ailab-node22-v1'||typeof m.runtimeDigest!=='string'||!HEX.test(m.runtimeDigest)||/^0{64}$/.test(m.runtimeDigest)||m.arch!=='linux/amd64'||m.stateless!==true||!Number.isInteger(m.memoryMiB)||m.memoryMiB<128||m.memoryMiB>320||typeof m.cpu!=='number'||!Number.isFinite(m.cpu)||m.cpu<0.1||m.cpu>0.5)fail('APP_ZIP_MANIFEST_INVALID');
 const entry=nativeLayout(m.entrypoint||'server.js').entrypoint;
 if(entry!==m.entrypoint)fail('APP_ZIP_ENTRYPOINT_INVALID');
 pwaProfile(m.pwa,m.basePath);
 if(m.configuration!==undefined&&!configurationSchema(m.configuration).length)fail('APP_ZIP_CONFIGURATION_EMPTY');
 return m;
}
function parseExtra(b,start,length){let p=start,end=start+length;while(p<end){if(p+4>end)fail('APP_ZIP_EXTRA_INVALID');const id=b.readUInt16LE(p),n=b.readUInt16LE(p+2);p+=4;if(p+n>end||id===1)fail('APP_ZIP_EXTRA_INVALID');p+=n;}}
function decodeName(b,utf8){if(!utf8&&b.some(x=>x>127))fail('APP_ZIP_ENCODING_INVALID');try{return new TextDecoder('utf-8',{fatal:true}).decode(b)}catch{fail('APP_ZIP_ENCODING_INVALID')}}
export async function inspectAppZip(path){
 const f=await open(path,'r');try{
  const st=await f.stat();if(!st.isFile()||st.size<64||st.size>APP_ZIP_MAX_PACKAGE)fail('APP_ZIP_SIZE');
  const tailSize=Math.min(st.size,65557),tail=await readAt(f,tailSize,st.size-tailSize);let e=-1;
  for(let i=tail.length-22;i>=0;i--)if(tail.readUInt32LE(i)===0x06054b50&&i+22+tail.readUInt16LE(i+20)===tail.length){e=i;break;}
  if(e<0)fail('APP_ZIP_EOCD_INVALID');
  const disk=tail.readUInt16LE(e+4),cdDisk=tail.readUInt16LE(e+6),diskCount=tail.readUInt16LE(e+8),count=tail.readUInt16LE(e+10),cdSize=tail.readUInt32LE(e+12),cdOffset=tail.readUInt32LE(e+16),comment=tail.readUInt16LE(e+20),eocd=st.size-tailSize+e;
  if(disk||cdDisk||diskCount!==count||!count||count>APP_ZIP_MAX_FILES||comment||cdSize>16*1024**2||cdOffset+cdSize!==eocd||count===0xffff||cdOffset===0xffffffff||cdSize===0xffffffff)fail('APP_ZIP_DIRECTORY_INVALID');
  let p=cdOffset;const entries=[],names=new Set(),ranges=[];
  for(let i=0;i<count;i++){
   const h=await readAt(f,46,p);if(h.readUInt32LE(0)!==0x02014b50)fail('APP_ZIP_DIRECTORY_INVALID');
   const made=h.readUInt16LE(4),flags=h.readUInt16LE(8),method=h.readUInt16LE(10),crc=h.readUInt32LE(16),csize=h.readUInt32LE(20),usize=h.readUInt32LE(24),nl=h.readUInt16LE(28),el=h.readUInt16LE(30),cl=h.readUInt16LE(32),diskStart=h.readUInt16LE(34),attrs=h.readUInt32LE(38),local=h.readUInt32LE(42);
   if(!nl||cl||diskStart||flags&~0x080e||flags&1||![0,8].includes(method)||method===0&&(flags&6)||csize===0xffffffff||usize===0xffffffff||local===0xffffffff||usize>APP_ZIP_MAX_FILE||csize>APP_ZIP_MAX_PACKAGE)fail('APP_ZIP_ENTRY_INVALID');
   const meta=await readAt(f,nl+el,p+46),name=decodeName(meta.subarray(0,nl),!!(flags&0x800)),dir=name.endsWith('/'),clean=safeName(name,dir);
   parseExtra(meta,nl,el);
   if(names.has(name))fail('APP_ZIP_DUPLICATE_PATH');names.add(name);
   const os=made>>>8,mode=attrs>>>16,type=mode&0o170000;
   if(os===3&&type&&type!==(dir?0o040000:0o100000))fail('APP_ZIP_SPECIAL_FILE');
   if(dir&&(usize||csize)||!dir&&usize>APP_ZIP_MAX_FILE||method===0&&csize!==usize)fail('APP_ZIP_ENTRY_SIZE');
   const lh=await readAt(f,30,local);if(lh.readUInt32LE(0)!==0x04034b50||lh.readUInt16LE(6)!==flags||lh.readUInt16LE(8)!==method)fail('APP_ZIP_LOCAL_HEADER_INVALID');
   const lnl=lh.readUInt16LE(26),lel=lh.readUInt16LE(28),localMeta=await readAt(f,lnl+lel,local+30);
   if(decodeName(localMeta.subarray(0,lnl),!!(flags&0x800))!==name)fail('APP_ZIP_LOCAL_NAME_MISMATCH');parseExtra(localMeta,lnl,lel);
   const lc=lh.readUInt32LE(14),lcs=lh.readUInt32LE(18),lus=lh.readUInt32LE(22),descriptor=!!(flags&8);
   if(!descriptor&&(lc!==crc||lcs!==csize||lus!==usize)||descriptor&&([lc,lcs,lus].some(x=>x!==0)&&!(lc===crc&&lcs===csize&&lus===usize)))fail('APP_ZIP_LOCAL_SIZE_MISMATCH');
   const dataOffset=local+30+lnl+lel,dataEnd=dataOffset+csize;if(dataOffset<0||dataEnd>cdOffset)fail('APP_ZIP_DATA_RANGE');
   let end=dataEnd;
   if(descriptor){let d=await readAt(f,16,dataEnd),off=0;if(d.readUInt32LE(0)===0x08074b50)off=4;if(d.readUInt32LE(off)!==crc||d.readUInt32LE(off+4)!==csize||d.readUInt32LE(off+8)!==usize)fail('APP_ZIP_DESCRIPTOR_INVALID');end=dataEnd+off+12;if(end>cdOffset)fail('APP_ZIP_DESCRIPTOR_INVALID');}
   ranges.push({start:local,end});entries.push({name:clean,dir,method,flags,crc,csize,usize,dataOffset,local,end});p+=46+nl+el+cl;
  }
  if(p!==cdOffset+cdSize)fail('APP_ZIP_DIRECTORY_SIZE');
  ranges.sort((a,b)=>a.start-b.start);for(let i=1;i<ranges.length;i++)if(ranges[i].start<ranges[i-1].end)fail('APP_ZIP_ENTRY_OVERLAP');
  const lowerNames=new Set();for(const n of names){const lower=n.toLowerCase();if(lowerNames.has(lower))fail('APP_ZIP_CASE_COLLISION');lowerNames.add(lower);let parent=n.endsWith('/')?n.slice(0,-1):n;while(parent.includes('/')){parent=parent.slice(0,parent.lastIndexOf('/'));if(names.has(parent))fail('APP_ZIP_PATH_COLLISION');}}
  const files=entries.filter(x=>!x.dir);if(!files.length||files[0].name!=='manifest.json'||files[0].local!==0||files[0].method!==0||files[0].flags!==0x800||files[0].usize>65536)fail('APP_ZIP_MANIFEST_FIRST_REQUIRED');
  const byName=new Map(files.map(x=>[x.name,x]));const manifestEntry=byName.get('manifest.json');if(!manifestEntry)fail('APP_ZIP_MANIFEST_MISSING');
  const rawManifest=await readEntryBuffer(path,manifestEntry,65536),manifest=manifestCheck(JSON.parse(rawManifest.toString('utf8')));
  const sbomEntry=byName.get('sbom.spdx.json'),notice=[...byName.keys()].some(n=>n.startsWith('licenses/'));
  if(!sbomEntry||!notice)fail('APP_ZIP_COMPLIANCE_FILES_REQUIRED');
  const sbom=JSON.parse((await readEntryBuffer(path,sbomEntry,32*1024**2)).toString('utf8'));
  if(!/^SPDX-2\.[23]$/.test(sbom.spdxVersion||'')||!Array.isArray(sbom.packages)||!sbom.packages.length)fail('APP_ZIP_SPDX_INVALID');
  const layout=nativeLayout(manifest.entrypoint),root=layout.root?layout.root+'/':'';
  const required=['payload/'+manifest.entrypoint,'payload/'+root+'.next/BUILD_ID','payload/'+root+'node_modules/next/package.json','payload/'+root+'public/manifest.webmanifest','payload/'+root+'public/sw.js'];
  for(const n of required)if(!byName.has(n))fail('APP_ZIP_NEXT_STANDALONE_INCOMPLETE');
  if(![...byName.keys()].some(n=>n.startsWith('payload/'+root+'.next/static/')))fail('APP_ZIP_NEXT_STATIC_MISSING');
  const web=JSON.parse((await readEntryBuffer(path,byName.get('payload/'+root+'public/manifest.webmanifest'),65536)).toString('utf8'));
  validateWebManifest(web,manifest.basePath,'https://ailab.invalid');
  const iconRoot='payload/'+root+'public/';
  for(const icon of web.icons){const u=new URL(icon.src,'https://ailab.invalid'+manifest.basePath+'/manifest.webmanifest');const n=iconRoot+decodeURIComponent(u.pathname.slice((manifest.basePath+'/').length));if(!byName.has(n))fail('APP_ZIP_PWA_ICON_MISSING');}
  const total=files.reduce((n,x)=>n+x.usize,0);if(total>APP_ZIP_MAX_RAW)fail('APP_ZIP_RAW_LIMIT');
  const digest=hash(rawManifest),packageHash=await hashFile(path);
  const index={format:3,manifest,files:files.filter(x=>x.name!=='manifest.json'&&x.name!=='README.md').map(x=>({path:x.name,size:x.usize,sha256:'0'.repeat(64)}))};
  return {index,packageDigest:packageHash,manifestDigest:digest,keyId:'admin-upload',unsigned:true,entries,rawBytes:total};
 }finally{await f.close();}
}
async function hashFile(path){const h=createHash('sha256');for await(const b of createReadStream(path))h.update(b);return h.digest('hex')}
async function readEntryBuffer(path,e,max){if(e.usize>max||e.csize>APP_ZIP_MAX_PACKAGE)fail('APP_ZIP_ENTRY_LIMIT');const f=await open(path,'r');try{const b=await readAt(f,e.csize,e.dataOffset),out=e.method===0?b:inflateRawSync(b,{maxOutputLength:max});if(out.length!==e.usize||crc32(out)!==e.crc)fail('APP_ZIP_CRC_MISMATCH');return out;}finally{await f.close();}}
export async function extractAppZip(path,info,dest){
 await mkdir(dest,{mode:0o755});try{
  for(const e of info.entries){if(e.dir||e.name==='README.md')continue;const target=join(dest,...e.name.split('/'));await mkdir(dirname(target),{recursive:true,mode:0o755});
   let count=0,c=0xffffffff;const verify=new Transform({transform(chunk,enc,cb){count+=chunk.length;if(count>e.usize){cb(Error('APP_ZIP_SIZE_MISMATCH'));return;}c=crcUpdate(c,chunk);cb(null,chunk)}});
   if(e.csize===0){if(e.usize!==0||e.crc!==0)fail('APP_ZIP_EMPTY_ENTRY_INVALID');await (await import('node:fs/promises')).writeFile(target,Buffer.alloc(0),{flag:'wx',mode:0o644});continue;}
   const source=createReadStream(path,{start:e.dataOffset,end:e.dataOffset+e.csize-1,highWaterMark:64*1024});
   const stages=e.method===8?[source,createInflateRaw(),verify,createWriteStream(target,{flags:'wx',mode:0o644})]:[source,verify,createWriteStream(target,{flags:'wx',mode:0o644})];
   await pipeline(...stages);if(count!==e.usize||((c^0xffffffff)>>>0)!==e.crc)fail('APP_ZIP_CRC_MISMATCH');
  }
  return dest;
 }catch(e){await rm(dest,{recursive:true,force:true});throw e;}
}
async function walk(root,path,files,seenDirs,stats){
 const absolute=join(root,...path.split('/'));const st=await lstat(absolute);let real=absolute;
 if(st.isSymbolicLink()){real=await realpath(absolute);if(real!==root&&!real.startsWith(root+sep))fail('APP_ZIP_SYMLINK_ESCAPE');}
 const target=await stat(real);
 if(target.isDirectory()){
  if(seenDirs.has(real))fail('APP_ZIP_SYMLINK_CYCLE');seenDirs.add(real);
  for(const child of (await (await import('node:fs/promises')).readdir(real)).sort())await walk(root,path+'/'+child,files,seenDirs,stats);
  seenDirs.delete(real);return;
 }
 if(!target.isFile())fail('APP_ZIP_SPECIAL_FILE');
 safeName(path);if(++stats.count>APP_ZIP_MAX_FILES)fail('APP_ZIP_FILE_COUNT');stats.raw+=target.size;if(target.size>APP_ZIP_MAX_FILE||stats.raw>APP_ZIP_MAX_RAW)fail('APP_ZIP_RAW_LIMIT');
 files.push({name:path,source:real,size:target.size});
}
async function writeAll(f,b){await f.writeFile(b);}
function localHeader(name,method,crc,csize,usize){
 const n=Buffer.from(name,'utf8'),h=Buffer.alloc(30);h.writeUInt32LE(0x04034b50,0);h.writeUInt16LE(20,4);h.writeUInt16LE(0x800,6);h.writeUInt16LE(method,8);h.writeUInt16LE(0,10);h.writeUInt16LE(0x21,12);h.writeUInt32LE(crc,14);h.writeUInt32LE(csize,18);h.writeUInt32LE(usize,22);h.writeUInt16LE(n.length,26);h.writeUInt16LE(0,28);return Buffer.concat([h,n]);
}
function centralHeader(name,method,crc,csize,usize,offset){
 const n=Buffer.from(name,'utf8'),h=Buffer.alloc(46);h.writeUInt32LE(0x02014b50,0);h.writeUInt16LE(0x0314,4);h.writeUInt16LE(20,6);h.writeUInt16LE(0x800,8);h.writeUInt16LE(method,10);h.writeUInt16LE(0,12);h.writeUInt16LE(0x21,14);h.writeUInt32LE(crc,16);h.writeUInt32LE(csize,20);h.writeUInt32LE(usize,24);h.writeUInt16LE(n.length,28);h.writeUInt16LE(0,30);h.writeUInt16LE(0,32);h.writeUInt16LE(0,34);h.writeUInt32LE((0o100644<<16)>>>0,38);h.writeUInt32LE(offset,42);return Buffer.concat([h,n]);
}
export async function buildAppZip({stage,manifest,out}){
 manifestCheck(manifest);const root=await realpath(resolve(stage)),rootStat=await lstat(root);if(!rootStat.isDirectory()||rootStat.isSymbolicLink())fail('APP_ZIP_STAGE_INVALID');
 const output=resolve(out);if(output===root||output.startsWith(root+sep))fail('APP_ZIP_OUTPUT_INVALID');
 const files=[],stats={count:0,raw:0};for(const dir of ['payload','licenses']){const p=join(root,dir);const st=await lstat(p);if(!st.isDirectory()||st.isSymbolicLink())fail('APP_ZIP_STAGE_INVALID');for(const child of (await (await import('node:fs/promises')).readdir(p)).sort())await walk(root,dir+'/'+child,files,new Set(),stats);}
 const sbom=join(root,'sbom.spdx.json');const sb=JSON.parse(await readFile(sbom,'utf8'));if(!/^SPDX-2\.[23]$/.test(sb.spdxVersion||'')||!Array.isArray(sb.packages)||!sb.packages.length)fail('APP_ZIP_SPDX_INVALID');
 const notice=files.some(x=>x.name.startsWith('licenses/'));if(!notice)fail('APP_ZIP_COMPLIANCE_FILES_REQUIRED');
 const sbomStat=await lstat(sbom);if(!sbomStat.isFile()||sbomStat.isSymbolicLink()||await realpath(sbom)!==sbom||sbomStat.size>32*1024**2)fail('APP_ZIP_SPDX_INVALID');
 const manifestBytes=Buffer.from(JSON.stringify(manifest,null,2)+'\n');
 if(stats.raw+sbomStat.size+manifestBytes.length>APP_ZIP_MAX_RAW)fail('APP_ZIP_RAW_LIMIT');
 const sources=[{name:'manifest.json',buffer:manifestBytes},...files.map(x=>({name:x.name,source:x.source,size:x.size})),{name:'sbom.spdx.json',source:sbom,size:(await stat(sbom)).size}].sort((a,b)=>a.name==='manifest.json'?-1:b.name==='manifest.json'?1:a.name.localeCompare(b.name));
 if(sources.length>APP_ZIP_MAX_FILES)fail('APP_ZIP_FILE_COUNT');
 const parent=dirname(output);const {mkdir:mk}=await import('node:fs/promises');await mk(parent,{recursive:true});const f=await open(output,'wx',0o600);let offset=0,central=[];
 try{
  for(const item of sources){
   const data=item.buffer??await readFile(item.source);if(data.length>APP_ZIP_MAX_FILE)fail('APP_ZIP_RAW_LIMIT');
   const method=item.name==='manifest.json'?0:8,compressed=method===0?data:deflateRawSync(data,{level:6}),crc=crc32(data),header=localHeader(item.name,method,crc,compressed.length,data.length);
   await writeAll(f,header);await writeAll(f,compressed);central.push(centralHeader(item.name,method,crc,compressed.length,data.length,offset));offset+=header.length+compressed.length;
   if(offset>APP_ZIP_MAX_PACKAGE)fail('APP_ZIP_SIZE');
  }
  const cdOffset=offset,cdSize=central.reduce((n,b)=>n+b.length,0);for(const h of central){await writeAll(f,h);offset+=h.length;}
  if(central.length>0xffff||cdOffset>0xffffffff||cdSize>0xffffffff||offset+22>APP_ZIP_MAX_PACKAGE)fail('APP_ZIP_ZIP64_REQUIRED');
  const end=Buffer.alloc(22);end.writeUInt32LE(0x06054b50,0);end.writeUInt16LE(0,4);end.writeUInt16LE(0,6);end.writeUInt16LE(central.length,8);end.writeUInt16LE(central.length,10);end.writeUInt32LE(cdSize,12);end.writeUInt32LE(cdOffset,16);end.writeUInt16LE(0,20);await writeAll(f,end);await f.sync();
 }catch(e){await rm(output,{force:true});throw e;}finally{await f.close();}
 const info=await inspectAppZip(output);return {appId:manifest.id,version:manifest.version,size:(await stat(output)).size,sha256:await hashFile(output),manifestDigest:info.manifestDigest,output};
}
