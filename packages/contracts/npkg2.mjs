// NPKG2: magic + uint32 BE header length + signed JSON index + gzip of concatenated files.
// V2 keeps materialized files; V3 additionally supports signed, relative internal payload links. No hooks or arbitrary mounts.
import {createHash,verify,sign,createPrivateKey,createPublicKey} from 'node:crypto';
import {nativeLayout} from './native-layout.mjs';
import {configurationSchema} from './app-config.mjs';
import {storageSchema} from './app-storage.mjs';
import {databaseSchema} from './app-db-schema.mjs';
import {pwaProfile} from './app-pwa.mjs';
import {open,mkdir,stat,lstat,readdir,realpath,rm,symlink} from 'node:fs/promises';
import {createReadStream,createWriteStream} from 'node:fs';
import {createGzip,createGunzip} from 'node:zlib';
import {Readable} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import {join,dirname,resolve,relative,posix} from 'node:path';
export const MAGIC=Buffer.from('NPKG2\n'), MAX_PACKAGE=200*1024**2, MAX_RAW=384*1024**2, MAX_HEADER=4*1024**2, MAX_FILES=12000;
export const MAGIC3=Buffer.from('NPKG3\n');
const bad=c=>{throw Error(c)}; const hex=/^[a-f0-9]{64}$/; const id=/^[a-z][a-z0-9-]*(\.[a-z][a-z0-9-]*){2,}$/; const slug=/^[a-z][a-z0-9-]{1,39}$/; const version=/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const hash=()=>createHash('sha256');
export const shaFile=async p=>{const h=hash();for await(const b of createReadStream(p))h.update(b);return h.digest('hex')};
const portable=/^(payload|licenses)\/[A-Za-z0-9@_.+()\[\]~$ -]+(?:\/[A-Za-z0-9@_.+()\[\]~$ -]+)*$/;
const linkText=/^[A-Za-z0-9@_.+()\[\]~$ -]+(?:\/[A-Za-z0-9@_.+()\[\]~$ -]+)*$/;
const forbidden=p=>p.split('/').some(s=>s==='.'||s==='..'||/^\.env(?:\.|$)/.test(s));
const internal=(root,path)=>path.startsWith(root+'/');
export function validateLink(f){
 if(Object.keys(f).sort().join(',')!=='path,target'||!f.path.startsWith('payload/')||typeof f.target!=='string'||f.target.length>512||!linkText.test(f.target)||f.target.split('/').some(s=>/^\.env(?:\.|$)/.test(s)))bad('NPKG_LINK_INVALID');
 const normalized=posix.normalize(posix.join(posix.dirname(f.path),f.target));
 if(!normalized.startsWith('payload/')||normalized===f.path||f.path.startsWith(normalized+'/')||forbidden(normalized))bad('NPKG_LINK_ESCAPE');
 return normalized;
}
export function validateIndex(x){
 const m=x?.manifest;
 if(![2,3].includes(x?.format)||!m||typeof m.id!=='string'||typeof m.slug!=='string'||typeof m.version!=='string'||!id.test(m.id)||m.id.length>100||!slug.test(m.slug)||!version.test(m.version)||m.version.length>32||typeof m.name!=='string'||!m.name.trim()||m.name.length>80||typeof m.description!=='string'||m.description.length>500||!['static','native'].includes(m.kind)||m.basePath!==('/apps/'+m.slug)||(x.format===2?m.platform!=='0.4.x':!['0.4.x','0.5.x'].includes(m.platform))||!Array.isArray(x.files)||x.files.length<3||x.files.length>MAX_FILES)bad('INVALID_NPKG_INDEX');
 if(m.kind==='native'&&(Object.keys(m).some(k=>!['id','slug','version','name','description','kind','basePath','platform','runtime','runtimeDigest','arch','memoryMiB','cpu','stateless','database','entrypoint',...(x.format===3?['configuration','storage','dbSchema','pwa']:[])].includes(k))||m.runtime!=='ailab-node22-v1'||m.arch!=='linux/amd64'||typeof m.runtimeDigest!=='string'||!hex.test(m.runtimeDigest)||/^0{64}$/.test(m.runtimeDigest)||!Number.isInteger(m.memoryMiB)||m.memoryMiB<128||m.memoryMiB>320||typeof m.cpu!=='number'||!Number.isFinite(m.cpu)||m.cpu<0.1||m.cpu>0.5||!(m.stateless===true&&m.database===undefined||m.stateless===false&&m.database==='postgresql')))bad('RUNTIME_PROFILE_INVALID');
 if(m.kind==='static'&&Object.keys(m).some(k=>!['id','slug','version','name','description','kind','basePath','platform',...(x.format===3?['pwa']:[])].includes(k)))bad('STATIC_RUNTIME_INVALID');
 if(x.format===3){
  if(m.kind!=='native'&&m.platform!=='0.5.x')bad('NPKG3_PROFILE_INVALID');
  if(m.platform==='0.5.x'||m.pwa!==undefined)pwaProfile(m.pwa,m.basePath);
  if(m.configuration!==undefined&&!configurationSchema(m.configuration).length)bad('NPKG3_PROFILE_INVALID');
  if(m.storage!==undefined)storageSchema(m.storage);
  if(m.dbSchema!==undefined){if(m.database!=='postgresql')bad('APP_DB_SCHEMA_INVALID');databaseSchema(m.dbSchema);}
 }
 const names=new Set(),regular=new Set();let total=0;
 for(const f of x.files){
  if(!f||typeof f.path!=='string'||f.path==='payload/ailab-health.json'||f.path.length>512||(!portable.test(f.path)&&f.path!=='sbom.spdx.json')||forbidden(f.path)||names.has(f.path))bad('INVALID_NPKG_FILE');
  names.add(f.path);
  if(Object.hasOwn(f,'target')){if(x.format!==3)bad('NPKG_LINK_INVALID');validateLink(f);continue;}
  if(!Number.isSafeInteger(f.size)||f.size<0||f.size>96*1024**2||typeof f.sha256!=='string'||!hex.test(f.sha256))bad('INVALID_NPKG_FILE');
  if(x.format===3&&Object.keys(f).sort().join(',')!=='path,sha256,size')bad('INVALID_NPKG_FILE');
  regular.add(f.path);total+=f.size;if(total>MAX_RAW)bad('NPKG_RAW_LIMIT');
 }
 for(const n of names){let p=n;while(p.includes('/')){p=p.slice(0,p.lastIndexOf('/'));if(names.has(p))bad('NPKG_PATH_COLLISION');}}
 if(x.format===3&&m.kind==='static'&&(!regular.has('payload/manifest.webmanifest')||!regular.has('payload/sw.js')))bad('APP_PWA_REQUIRED_FILES');
 if(!regular.has('sbom.spdx.json')||![...regular].some(n=>n.startsWith('licenses/'))||!regular.has(m.kind==='native'?'payload/'+nativeLayout(m.entrypoint).entrypoint:'payload/index.html'))bad('NPKG_REQUIRED_FILES');
 return x;
}
async function exact(f,b,offset){let n=0;while(n<b.length){const r=await f.read(b,n,b.length-n,offset+n);if(!r.bytesRead)bad('NPKG_TRUNCATED');n+=r.bytesRead;}}
export async function inspectPackage(path,policy){const f=await open(path,'r');try{const st=await f.stat();if(!st.isFile()||st.size>MAX_PACKAGE)bad('NPKG_SIZE');const p=Buffer.alloc(MAGIC.length+4);await exact(f,p,0);const magic=p.subarray(0,MAGIC.length);const format=magic.equals(MAGIC)?2:magic.equals(MAGIC3)?3:0;if(!format)bad('NPKG_MAGIC');const n=p.readUInt32BE(MAGIC.length);if(!n||n>MAX_HEADER||n+p.length>=st.size)bad('NPKG_HEADER_SIZE');const b=Buffer.alloc(n);await exact(f,b,p.length);const h=JSON.parse(b.toString('utf8'));if(typeof h.index!=='string'||typeof h.signature!=='string'||typeof h.keyId!=='string')bad('NPKG_SIGNATURE');const raw=Buffer.from(h.index,'base64');const x=validateIndex(JSON.parse(raw.toString('utf8')));if(x.format!==format)bad('NPKG_FORMAT_MISMATCH');const matching=policy?.keys?.filter(k=>k.id===h.keyId)??[];if(matching.length!==1)bad('NPKG_UNTRUSTED');const k=matching.find(k=>k.id===h.keyId&&((Array.isArray(k.appIds)&&k.appIds.includes(x.manifest.id))||(Array.isArray(k.idPrefixes)&&k.idPrefixes.some(p=>typeof p==='string'&&/^[a-z][a-z0-9-]*(\.[a-z][a-z0-9-]*)+\.$/.test(p)&&x.manifest.id.startsWith(p)))));if(!k||createPublicKey(k.publicKey).asymmetricKeyType!=='ed25519'||!verify(null,raw,k.publicKey,Buffer.from(h.signature,'base64')))bad('NPKG_UNTRUSTED');if(format===3&&x.manifest.configuration&&k.allowConfiguration!==true)bad('APP_CONFIG_PUBLISHER_NOT_APPROVED');if(format===3&&x.manifest.storage&&k.allowStorage!==true)bad('APP_STORAGE_PUBLISHER_NOT_APPROVED');if(format===3&&x.manifest.storage?.dataVersion&&k.allowStatefulUpgrade!==true)bad('APP_STATEFUL_UPGRADE_PUBLISHER_NOT_APPROVED');if(format===3&&x.manifest.dbSchema&&(k.allowDatabase!==true||k.allowDbSchema!==true))bad('APP_DB_SCHEMA_PUBLISHER_NOT_APPROVED');if(format===3&&x.manifest.dbSchema?.dataVersion&&k.allowStatefulUpgrade!==true)bad('APP_STATEFUL_UPGRADE_PUBLISHER_NOT_APPROVED');return {index:x,offset:p.length+n,packageDigest:hash().update(raw).digest('hex'),keyId:h.keyId};}finally{await f.close()}}
export async function extractPackage(path,info,dest){validateIndex(info.index);await mkdir(dest,{mode:0o755});const source=createReadStream(path,{start:info.offset}),gun=createGunzip();const iter=gun[Symbol.asyncIterator]();gun.on('error',()=>{});const pumping=pipeline(source,gun);pumping.catch(()=>{});let buf=Buffer.alloc(0);try{for(const f of info.index.files){if(Object.hasOwn(f,'target'))continue;const target=join(dest,f.path);await mkdir(dirname(target),{recursive:true,mode:0o755});const out=await open(target,'wx',0o644);const h=hash();let left=f.size;try{while(left){if(!buf.length){const r=await iter.next();if(r.done)bad('NPKG_TRUNCATED');buf=r.value;}const chunk=buf.subarray(0,left);buf=buf.subarray(chunk.length);let written=0;while(written<chunk.length){const r=await out.write(chunk,written,chunk.length-written);written+=r.bytesWritten;}h.update(chunk);left-=chunk.length;}if(h.digest('hex')!==f.sha256)bad('NPKG_FILE_DIGEST');}finally{await out.close();}}if(buf.length||!(await iter.next()).done)bad('NPKG_EXTRA_DATA');await pumping;const links=info.index.files.filter(f=>Object.hasOwn(f,'target'));for(const f of links){const target=join(dest,f.path);await mkdir(dirname(target),{recursive:true,mode:0o755});await symlink(f.target,target);}if(links.length){const root=await realpath(join(dest,'payload'));for(const f of links){const p=join(dest,f.path),resolved=await realpath(p);if(!internal(root,resolved)||p.startsWith(resolved+'/'))bad('NPKG_LINK_ESCAPE');}}}catch(e){await rm(dest,{recursive:true,force:true});throw e;}finally{source.destroy();gun.destroy();await pumping.catch(()=>{});}}
// The developer owns this directory. Materialize symlinks only when their target remains within it.
async function scanStage(root,manifest,format){root=await realpath(root);const files=[];let rawBytes=0,visited=0;async function walk(p,name,ancestors=[]){if(++visited>MAX_FILES*4||name.length>512)bad('BUILD_TREE_LIMIT');const r=await realpath(p);if(r!==root&&!r.startsWith(root+'/'))bad('BUILD_SYMLINK_ESCAPE');const original=await lstat(p);if(format===3&&original.isSymbolicLink()){const target=relative(dirname(p),r).split('\\').join('/');const record={path:name,target};validateLink(record);files.push(record);if(files.length>MAX_FILES)bad('BUILD_FILE_COUNT');return;}const s=await stat(r);if(s.isDirectory()){if(ancestors.includes(r))bad('BUILD_SYMLINK_CYCLE');for(const child of (await readdir(r)).sort())await walk(join(r,child),name?name+'/'+child:child,[...ancestors,r]);}else if(s.isFile()){rawBytes+=s.size;if(s.size>96*1024**2||rawBytes>MAX_RAW)bad('NPKG_RAW_LIMIT');files.push({path:name,size:s.size,sha256:await shaFile(r),source:r});if(files.length>MAX_FILES)bad('NPKG_FILE_COUNT');}else bad('BUILD_SPECIAL_FILE');}await walk(root,'');const index=validateIndex({format,manifest,files:files.map(({source,...f})=>f)});return {index,files};}
export async function inspectStage(root,manifest,format=3){return (await scanStage(root,manifest,format)).index;}
export async function buildPackage({root,manifest,keyId,privateKey,out,format=2}){root=await realpath(root);out=resolve(out);if(out===root||out.startsWith(root+'/'))bad('OUTPUT_INSIDE_STAGE');const {index,files}=await scanStage(root,manifest,format);const raw=Buffer.from(JSON.stringify(index));if(createPrivateKey(privateKey).asymmetricKeyType!=='ed25519')bad('KEY_TYPE');const header=Buffer.from(JSON.stringify({keyId,index:raw.toString('base64'),signature:sign(null,raw,privateKey).toString('base64')}));if(header.length>MAX_HEADER)bad('NPKG_HEADER_SIZE');const prefix=Buffer.alloc(MAGIC.length+4);(format===3?MAGIC3:MAGIC).copy(prefix);prefix.writeUInt32BE(header.length,MAGIC.length);const file=await open(out,'wx',0o600);try{await file.writeFile(Buffer.concat([prefix,header]));await file.close();async function* content(){for(const f of files)if(f.source)yield* createReadStream(f.source)}await pipeline(Readable.from(content()),createGzip({level:6}),createWriteStream(out,{flags:'a'}));if((await stat(out)).size>MAX_PACKAGE)bad('NPKG_SIZE');}catch(e){await file.close().catch(()=>{});await rm(out,{force:true});throw e;}return index;}
