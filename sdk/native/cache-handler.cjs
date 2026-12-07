// Native Runtime SDK: optional single-process Next.js incremental cache (cacheHandler).
// Not the cacheHandlers API for Cache Components. No remote/shared multi-replica cache.
const fs=require('node:fs/promises');
const path=require('node:path');
const {createHash,randomUUID}=require('node:crypto');
const {serialize,deserialize}=require('node:v8');
const MAX_ENTRY=8*1024*1024,MAX_BYTES=24*1024*1024,MAX_ENTRIES=256;
const digest=s=>createHash('sha256').update(s).digest('hex');
let queue=Promise.resolve();
const exclusive=fn=>{const p=queue.then(fn,fn);queue=p.catch(()=>{});return p;};
class NativeCacheHandler{
 constructor(options={}){
  this.root=path.resolve(process.env.AILAB_INCREMENTAL_CACHE_DIR||path.join(options.serverDistDir||process.cwd(),'.ailab-cache'));
  this.namespace=digest(process.env.AILAB_CACHE_NAMESPACE||'build-local');
 }
 async dir(){const d=path.join(this.root,this.namespace);await fs.mkdir(d,{recursive:true,mode:0o700});return d;}
 async file(key){return path.join(await this.dir(),digest(String(key))+'.bin');}
 async get(key,ctx={}){
  return exclusive(async()=>{
   try{
    const f=await this.file(key),s=await fs.stat(f);if(s.size>MAX_ENTRY)return null;
    const item=deserialize(await fs.readFile(f));
    if(item?.version!==1||typeof item.lastModified!=='number'||!Array.isArray(item.tags))return null;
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
    const tags=[...new Set([...(Array.isArray(ctx.tags)?ctx.tags:[]),...(Array.isArray(ctx.softTags)?ctx.softTags:[])])].filter(x=>typeof x==='string'&&x.length<=1024).slice(0,256);
    const encoded=serialize({version:1,value,lastModified:Date.now(),tags});if(encoded.length>MAX_ENTRY)return;
    const files=[];
    for(const name of await fs.readdir(dir)){if(!/^[a-f0-9]{64}\.bin$/.test(name))continue;const p=path.join(dir,name);if(p===f)continue;const s=await fs.stat(p);files.push({p,size:s.size,time:s.mtimeMs});}
    files.sort((a,b)=>a.time-b.time);
    let size=files.reduce((n,x)=>n+x.size,encoded.length);
    while(files.length>=MAX_ENTRIES||size>MAX_BYTES){const old=files.shift();if(!old)break;await fs.rm(old.p,{force:true});size-=old.size;}
    tmp=path.join(dir,'.tmp-'+randomUUID());await fs.writeFile(tmp,encoded,{flag:'wx',mode:0o600});await fs.rename(tmp,f);tmp=undefined;
   }catch{if(tmp)await fs.rm(tmp,{force:true}).catch(()=>{});}
  });
 }
 async revalidateTag(tags){
  const wanted=new Set(Array.isArray(tags)?tags:[tags]);
  return exclusive(async()=>{
   const dir=await this.dir();
   for(const name of await fs.readdir(dir)){
    if(!/^[a-f0-9]{64}\.bin$/.test(name))continue;
    const f=path.join(dir,name);
    try{const st=await fs.stat(f);if(st.size>MAX_ENTRY){await fs.rm(f,{force:true});continue;}const entry=deserialize(await fs.readFile(f));if(entry.tags?.some(t=>wanted.has(t)))await fs.rm(f,{force:true});}catch{await fs.rm(f,{force:true}).catch(()=>{});}
   }
  });
 }
 resetRequestCache(){}
}
module.exports=NativeCacheHandler;
