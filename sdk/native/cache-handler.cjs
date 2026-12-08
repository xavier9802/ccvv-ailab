// Native Runtime SDK: optional single-process Next.js incremental cache (cacheHandler).
// Not the cacheHandlers API for Cache Components. No remote/shared multi-replica cache.
const fs=require('node:fs/promises');
const path=require('node:path');
const {createHash,randomUUID}=require('node:crypto');
const {serialize,deserialize}=require('node:v8');
const MAX_ENTRY=8*1024*1024,MAX_BYTES=24*1024*1024,MAX_ENTRIES=256,MAX_TAGS=512;
const validTag=t=>typeof t==='string'&&t.length>0&&t.length<=1024;
const tagsOf=(value,ctx={})=>[...new Set([...(Array.isArray(ctx.tags)?ctx.tags:[]),...(Array.isArray(ctx.softTags)?ctx.softTags:[]),...String(value?.headers?.['x-next-cache-tags']||'').split(',').map(t=>t.trim())])].filter(validTag);
const digest=s=>createHash('sha256').update(s).digest('hex');
let queue=Promise.resolve();
const exclusive=fn=>{const p=queue.then(fn,fn);queue=p.catch(()=>{});return p;};
class NativeCacheHandler{
 constructor(options={}){
  this.root=path.resolve(process.env.AILAB_INCREMENTAL_CACHE_DIR||path.join(process.cwd(),'.next','cache','ailab-incremental'));
  this.namespace=digest(process.env.AILAB_CACHE_NAMESPACE||'build-local');
 }
 async dir(){const d=path.join(this.root,this.namespace);await fs.mkdir(d,{recursive:true,mode:0o700});return d;}
 async file(key){return path.join(await this.dir(),digest(String(key))+'.bin');}
 async journal(dir){
  try{
   const p=path.join(dir,'tags.json'),st=await fs.stat(p);if(st.size>600*1024)throw Error('TAG_JOURNAL_SIZE');
   const entries=JSON.parse(await fs.readFile(p,'utf8'));
   if(!Number.isSafeInteger(entries?.revision)||entries.revision<0||!Array.isArray(entries.tags)||entries.tags.length>MAX_TAGS||entries.tags.some(e=>!Array.isArray(e)||e.length!==2||!validTag(e[0])||!Number.isSafeInteger(e[1])||e[1]<1||e[1]>entries.revision))throw Error('TAG_JOURNAL_INVALID');
   return {revision:entries.revision,tags:new Map(entries.tags)};
  }catch(e){if(e.code==='ENOENT')return {revision:0,tags:new Map()};throw e;}
 }
 async clearEntries(dir){
  for(const name of await fs.readdir(dir))if(/^[a-f0-9]{64}\.bin$/.test(name))await fs.rm(path.join(dir,name),{force:true});
 }
 async get(key,ctx={}){
  return exclusive(async()=>{
   try{
    const f=await this.file(key),s=await fs.stat(f);if(s.size>MAX_ENTRY)return null;
    const item=deserialize(await fs.readFile(f));
    if(item?.version!==1||typeof item.lastModified!=='number'||!Array.isArray(item.tags))return null;
    const journal=await this.journal(path.dirname(f));
    if([...item.tags,...tagsOf(item.value,ctx)].some(t=>(journal.tags.get(t)||0)>(item.revision||0))){await fs.rm(f,{force:true});return null;}
    return {value:item.value,lastModified:item.lastModified,tags:item.tags};
   }catch{return null;}
  });
 }
 async set(key,value,ctx={}){
  return exclusive(async()=>{
   let tmp;
   try{
    const dir=await this.dir(),f=path.join(dir,digest(String(key))+'.bin');
    if(value===null||value===undefined){await fs.rm(f,{force:true});return;}
    const tags=tagsOf(value,ctx);if(tags.length>256){await fs.rm(f,{force:true});return;}
    const journal=await this.journal(dir);
    const encoded=serialize({version:1,value,lastModified:Date.now(),tags,revision:journal.revision});if(encoded.length>MAX_ENTRY){await fs.rm(f,{force:true});return;}
    const files=[];
    for(const name of await fs.readdir(dir)){if(!/^[a-f0-9]{64}\.bin$/.test(name))continue;const p=path.join(dir,name);if(p===f)continue;const s=await fs.stat(p);files.push({p,size:s.size,time:s.mtimeMs});}
    files.sort((a,b)=>a.time-b.time);
    let size=files.reduce((n,x)=>n+x.size,encoded.length);
    while(files.length>=MAX_ENTRIES||size>MAX_BYTES){const old=files.shift();if(!old)break;await fs.rm(old.p,{force:true});size-=old.size;}
    tmp=path.join(dir,'.tmp-'+randomUUID());await fs.writeFile(tmp,encoded,{flag:'wx',mode:0o600});await fs.rename(tmp,f);tmp=undefined;
   }catch{if(tmp)await fs.rm(tmp,{force:true}).catch(()=>{});}
  });
 }
 // The legacy incremental-cache contract uses eager invalidation. A bounded
 // journal also covers soft/path tags known only at lookup and survives restarts.
 async revalidateTag(tags){
  const wanted=[...new Set(Array.isArray(tags)?tags:[tags])].filter(validTag);
  if(!wanted.length)return;
  return exclusive(async()=>{
   const dir=await this.dir(),target=path.join(dir,'tags.json');let tmp;
   try{
    let journal;
    try{journal=await this.journal(dir);}catch{await this.clearEntries(dir);journal={revision:0,tags:new Map()};}
    if(wanted.length>MAX_TAGS){await this.clearEntries(dir);await fs.rm(target,{force:true});return;}
    const revision=journal.revision+1;if(!Number.isSafeInteger(revision)){await this.clearEntries(dir);await fs.rm(target,{force:true});return;}for(const t of wanted)journal.tags.set(t,revision);
    if(journal.tags.size>MAX_TAGS){await this.clearEntries(dir);journal.tags=new Map(wanted.map(t=>[t,revision]));}
    const encoded=JSON.stringify({revision,tags:[...journal.tags]});if(Buffer.byteLength(encoded)>600*1024){await this.clearEntries(dir);await fs.rm(target,{force:true});return;}
    tmp=path.join(dir,'.tmp-'+randomUUID());await fs.writeFile(tmp,encoded,{flag:'wx',mode:0o600});await fs.rename(tmp,target);tmp=undefined;
    const set=new Set(wanted);
    for(const name of await fs.readdir(dir)){
     if(!/^[a-f0-9]{64}\.bin$/.test(name))continue;
     const f=path.join(dir,name);
     try{const st=await fs.stat(f);if(st.size>MAX_ENTRY){await fs.rm(f,{force:true});continue;}const entry=deserialize(await fs.readFile(f));if([...entry.tags,...tagsOf(entry.value)].some(t=>set.has(t)))await fs.rm(f,{force:true});}catch{await fs.rm(f,{force:true}).catch(()=>{});}
    }
   }catch(e){if(tmp)await fs.rm(tmp,{force:true}).catch(()=>{});await this.clearEntries(dir);throw e;}
  });
 }
 resetRequestCache(){}
}
module.exports=NativeCacheHandler;
