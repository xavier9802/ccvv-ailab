/** Canonical public hrefs; preserve same-domain paths from publicEntry. */
export function safeAppUrl(value) {
  if(typeof value!=='string'||/[\x00-\x20\\]/.test(value))return null;
  try {
    if(value.startsWith('/apps/')){
      const u=new URL(value,'https://platform.invalid');
      return u.origin==='https://platform.invalid'&&u.pathname.startsWith('/apps/')?u.pathname+u.search+u.hash:null;
    }
    const u=new URL(value);
    return u.protocol==='https:'&&!u.username&&!u.password?u.href:null;
  } catch {return null;}
}
/** Only consume the public projection, never admin app objects. */
export function readPublicDirectory(data) {
  if(!data||typeof data!=='object')throw Error('catalog');
  const list=data.publicApps??(data.user?.role==='admin'?[]:data.apps);
  if(!Array.isArray(list))throw Error('catalog');
  return list.flatMap(a=>{
    if(!a||typeof a!=='object'||!['id','name','category','description','version'].every(k=>typeof a[k]==='string'))return [];
    const url=safeAppUrl(a.url);
    return url?[{id:a.id,name:a.name,category:a.category,description:a.description,version:a.version,url}]:[];
  });
}
