import {test} from 'node:test';import assert from 'node:assert/strict';
import {pwaProfile,validateWebManifest} from '../../packages/contracts/app-pwa.mjs';
import {verifyPwa} from '../../services/selfhost-worker/app-pwa-check.mjs';
import {installerRoute} from '../../services/selfhost-worker/installer-engine.mjs';
const basePath='/apps/notes',origin='https://example.com',pwa={manifest:basePath+'/manifest.webmanifest',serviceWorker:basePath+'/sw.js'};
const manifest={name:'Notes',id:basePath+'/',scope:basePath+'/',start_url:basePath+'/',display:'standalone',icons:[{src:basePath+'/icon.svg',sizes:'any'}]};
test('V3 PWA scope is confined to its app prefix',async()=>{
 assert.deepEqual(pwaProfile(pwa,basePath),pwa);
 for(const v of [{...pwa,serviceWorker:'/sw.js'},{...pwa,manifest:'https://other.example/m.json'}])assert.throws(()=>pwaProfile(v,basePath),/PWA_PROFILE_INVALID/);
 assert.equal(validateWebManifest(manifest,basePath,origin),true);
 for(const v of [{...manifest,scope:'/'},{...manifest,start_url:'https://other.example/'},{...manifest,icons:[{src:'/icon.png',sizes:'any'}]}])assert.throws(()=>validateWebManifest(v,basePath,origin),/PWA_SCOPE_INVALID/);
 const s={appId:'com.test.notes',slug:'notes',basePath,kind:'native',pwa};
 const fetcher=async url=>url.endsWith('manifest.webmanifest')?Response.json(manifest):new Response('self.addEventListener("fetch",()=>{});',{headers:{'Content-Type':'application/javascript','Service-Worker-Allowed':basePath+'/'}});
 await verifyPwa(s,origin,fetcher);
 await assert.rejects(verifyPwa(s,origin,async url=>url.endsWith('manifest.webmanifest')?Response.json(manifest):new Response('worker',{headers:{'Content-Type':'application/javascript','Service-Worker-Allowed':'/'}})),/PWA_WORKER_SCOPE_INVALID/);
 assert.deepEqual(installerRoute(s,origin).http.middlewares['np-app-notes-pwa'].headers.customResponseHeaders,{'Service-Worker-Allowed':basePath+'/'});
});
