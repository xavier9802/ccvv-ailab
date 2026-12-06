import test from 'node:test';
import assert from 'node:assert/strict';
import {safeAppUrl,readPublicDirectory} from '../../apps/platform-web/lib/public-directory.mjs';
const app={id:'com.demo.notes',name:'Notes',description:'Notes demo',category:'办公效率',version:'1.0.0',url:'/apps/notes/'};
test('public catalog preserves routed deep links and absolute HTTPS',()=>{assert.equal(safeAppUrl('/apps/notes/reader?q=a#b'),'/apps/notes/reader?q=a#b');assert.equal(safeAppUrl('https://example.com/tool'),'https://example.com/tool');});
test('public links reject arbitrary schemes, protocol-relative and root escape',()=>{for(const v of ['javascript:alert(1)','http://example.com','//example.com','/apps/../admin','/apps/%2e%2e/admin','/apps/notes/../../admin','/apps/notes\\foo','https://a:b@example.com','https://example.com/\n','/admin',null])assert.equal(safeAppUrl(v),null,String(v));});
test('admin homepage uses only publicApps even if admin listing has unpublished apps',()=>{assert.deepEqual(readPublicDirectory({user:{role:'admin'},apps:[app],publicApps:[]}),[]);assert.deepEqual(readPublicDirectory({user:{role:'admin'},apps:[app]}),[]);assert.deepEqual(readPublicDirectory({user:{role:'admin'},apps:[{...app,id:'secret'}],publicApps:[app]}),[app]);});
test('only public projection fields survive and invalid rows are discarded',()=>{assert.deepEqual(readPublicDirectory({apps:[null,{...app,config:{secret:'s'}},{...app,url:'javascript:1'},{}]}),[app]);assert.throws(()=>readPublicDirectory({apps:null}),/catalog/);});
