// Signed app-scoped web manifest and worker entrypoints.
const fail=c=>{throw Error(c)};
export function pwaProfile(input,basePath){
 if(typeof basePath!=='string'||!/^\/apps\/[a-z][a-z0-9-]{1,39}$/.test(basePath)||!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).sort().join(',')!=='manifest,serviceWorker'||input.manifest!==basePath+'/manifest.webmanifest'||input.serviceWorker!==basePath+'/sw.js')fail('APP_PWA_PROFILE_INVALID');
 return {manifest:input.manifest,serviceWorker:input.serviceWorker};
}
export function validateWebManifest(m,basePath,origin){
 if(!m||typeof m!=='object'||typeof m.name!=='string'||!m.name.trim()||m.name.length>120||!['standalone','minimal-ui','fullscreen'].includes(m.display)||!Array.isArray(m.icons)||!m.icons.length||m.icons.length>16)fail('APP_PWA_MANIFEST_INVALID');
 const manifestUrl=new URL(basePath+'/manifest.webmanifest',origin),scope=basePath+'/';
 function local(v){if(typeof v!=='string'||!v.length||v.length>512)fail('APP_PWA_MANIFEST_INVALID');const url=new URL(v,manifestUrl);if(url.origin!==manifestUrl.origin||!url.pathname.startsWith(scope)||url.username||url.password||url.hash)fail('APP_PWA_SCOPE_INVALID');return url;}
 if(local(m.scope).pathname!==scope||local(m.id).pathname!==scope)fail('APP_PWA_SCOPE_INVALID');
 local(m.start_url);
 const sizes=new Set();
 for(const i of m.icons){if(!i||typeof i.sizes!=='string'||i.sizes.length>100)fail('APP_PWA_MANIFEST_INVALID');local(i.src);for(const v of i.sizes.split(/\s+/))sizes.add(v);}
 if(!sizes.has('any')&&(!sizes.has('192x192')||!sizes.has('512x512')))fail('APP_PWA_ICONS_REQUIRED');
 return true;
}
