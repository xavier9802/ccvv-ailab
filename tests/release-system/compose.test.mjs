import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

const compose=await readFile(new URL('../../compose.yaml',import.meta.url),'utf8');
const installer=await readFile(new URL('../../scripts/install-release-system.sh',import.meta.url),'utf8');
const buildWorkflow=await readFile(new URL('../../.github/workflows/release-v2.yml',import.meta.url),'utf8');
const publishWorkflow=await readFile(new URL('../../.github/workflows/publish-signed-release.yml',import.meta.url),'utf8');

function service(name,next){
 const start=compose.indexOf('  '+name+':');
 assert.notEqual(start,-1,'missing compose service '+name);
 const end=compose.indexOf('\n  '+next+':',start);
 return compose.slice(start,end<0?compose.length:end);
}

test('Core receives the trusted public key and separate GitHub App credential only',()=>{
 const core=service('core','gateway');
 assert.match(core,/NP_RELEASE_GITHUB_APP_ID/);
 assert.match(core,/NP_RELEASE_GITHUB_INSTALLATION_ID/);
 assert.match(core,/NP_RELEASE_GITHUB_PRIVATE_KEY_FILE: \/run\/release-app\/app\.pem/);
 assert.match(core,/NP_RELEASE_PUBLIC_KEY_FILE/);
 assert.match(core,/NP_RELEASE_KEY_ID/);
 assert.match(core,/runtime\/release-app:\/run\/release-app:ro/);
 assert.doesNotMatch(core,/RELEASE_SIGNER|release-private\.pem/);
});

test('Production Compose does not deploy a server-side Ed25519 signer',()=>{
 assert.doesNotMatch(compose,/^  release-signer:/m);
 assert.doesNotMatch(compose,/RELEASE_SIGNER_PRIVATE_KEY_FILE|release-signer-state/);
});

test('Build workflow creates a private offline signing package without signing',()=>{
 assert.match(buildWorkflow,/offline-signing-bundle:/);
 assert.match(buildWorkflow,/sign-offline\.sh/);
 assert.match(buildWorkflow,/The Ed25519 private key remains offline/);
 assert.doesNotMatch(buildWorkflow,/RELEASE_SIGNER_URL|ACTIONS_ID_TOKEN_REQUEST_TOKEN|release-signer/);
});

test('Publish workflow is protected and pins the supplied public key to the trusted fingerprint',()=>{
 assert.match(publishWorkflow,/environment: release-publishing/);
 assert.match(publishWorkflow,/RELEASE_PUBLIC_KEY_SHA256/);
 assert.match(publishWorkflow,/TRUSTED_PUBLIC_KEY_FINGERPRINT_MISMATCH/);
 assert.match(publishWorkflow,/release\.py verify/);
 assert.match(publishWorkflow,/publish-release\.mjs/);
 assert.doesNotMatch(publishWorkflow,/RELEASE_SIGNER_PRIVATE_KEY|RELEASE_APP_PRIVATE_KEY.*public_key/);
});

test('One-time installer copies public key only and refuses server-side release private keys',()=>{
 assert.match(installer,/umask 077/);
 assert.match(installer,/RELEASE_PUBLIC_KEY_SOURCE/);
 assert.match(installer,/RELEASE_GITHUB_APP_PRIVATE_KEY_SOURCE/);
 assert.match(installer,/release-public\.pem/);
 assert.match(installer,/release private key was found/i);
 assert.doesNotMatch(installer,/RELEASE_SIGNER_PRIVATE_KEY_SOURCE|install .*release-private\.pem|docker compose --profile release-signer/);
});
