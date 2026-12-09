import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {healthPayload} from '../../apps/platform-web/app/health.mjs';
const read=p=>readFileSync(new URL('../../'+p,import.meta.url),'utf8');
test('health version uses immutable release build metadata, falls back to package version',()=>{
 assert.equal(healthPayload({NP_BUILD_VERSION:'0.4.0-alpha.17'}).version,'0.4.0-alpha.17');
 const expected=JSON.parse(read('apps/platform-web/package.json')).version;
 for(const version of [undefined,'','invalid'])assert.equal(healthPayload({NP_BUILD_VERSION:version}).version,expected);
});
test('release image builder injects the requested version into Core image',()=>{
 assert.match(read('infra/release-toolkit/build-images.py'),/NP_BUILD_VERSION='\+a\.version/);
 assert.match(read('Dockerfile.selfhost'),/ENV NP_BUILD_VERSION=\$NP_BUILD_VERSION/);
});
test('login native form is POST-only and fields are disabled until hydration',()=>{
 const src=read('apps/platform-web/app/console.tsx');
 const login=src.split(/const login\s*=\s*\(?/)[1].split('</form>')[0].trim();
 assert.match(login,/^<form[\s\S]*?method="post"/);
 assert.match(login,/name="name"[^>]+disabled=\{!hydrated\}/);
 assert.match(login,/name="password"[^>]+disabled=\{!hydrated\}/);
 assert.match(login,/type="submit"\s+disabled=\{!hydrated\s*\|\|\s*busy\}/);
});
test('update controls include queued states and recovery gating',()=>{
 const src=read('apps/platform-web/app/update-panel.tsx');
 assert.match(src,/const locked\s*=\s*busy\s*\|\|\s*recovering/);
 assert.match(src,/'UPLOADING',\s*'QUEUED',\s*'RUNNING',\s*'NEEDS_ATTENTION'/);
 assert.match(src,/epoch\s*!==\s*generation\.current/);
});
