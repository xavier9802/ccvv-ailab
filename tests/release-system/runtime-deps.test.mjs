import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {getStore} from '../../apps/platform-web/lib/store.mjs';

const readJson=async path=>JSON.parse(await readFile(new URL('../../'+path,import.meta.url),'utf8'));

test('Self-Hosted Core rejects the retired CloudBase storage mode explicitly',()=>{
 assert.throws(()=>getStore({NP_STORAGE:'cloudbase',CLOUDBASE_ENV_ID:'legacy-env-123'}),/CLOUDBASE_STORAGE_DISABLED_IN_SELFHOST/);
});

test('legacy CloudBase SDK is not a production dependency of Self-Hosted components',async()=>{
 const app=await readJson('apps/platform-web/package.json');
 const providers=await readJson('packages/providers/package.json');
 const deploymentWorker=await readJson('services/deployment-worker/package.json');
 assert.equal(app.dependencies?.['@cloudbase/node-sdk'],undefined);
 assert.equal(providers.dependencies?.['@cloudbase/node-sdk'],undefined);
 assert.equal(providers.devDependencies?.['@cloudbase/node-sdk'],'4.2.1');
 assert.equal(deploymentWorker.dependencies?.['@cloudbase/node-sdk'],undefined);
 assert.equal(deploymentWorker.devDependencies?.['@cloudbase/node-sdk'],'4.2.1');
});
