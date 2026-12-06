import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

const compose=await readFile(new URL('../../compose.yaml',import.meta.url),'utf8');
const dockerfile=await readFile(new URL('../../Dockerfile.release-signer',import.meta.url),'utf8');
const route=await readFile(new URL('../../infra/release-signer/traefik.example.yml',import.meta.url),'utf8');
const installer=await readFile(new URL('../../scripts/install-release-system.sh',import.meta.url),'utf8');

function service(name,next){
 const start=compose.indexOf('  '+name+':');
 assert.notEqual(start,-1,'missing compose service '+name);
 const end=compose.indexOf('\n  '+next+':',start);
 return compose.slice(start,end<0?compose.length:end);
}

test('release signer is isolated from Core, database and Docker socket',()=>{
 const signer=service('release-signer','migrator');
 assert.match(signer,/profiles:\s*\[release-signer\]/);
 assert.match(signer,/networks:\s*\[ingress\]/);
 assert.match(signer,/read_only:\s*true/);
 assert.match(signer,/cap_drop:\s*\[ALL\]/);
 assert.match(signer,/user:\s*'10001:10001'/);
 assert.match(signer,/mem_limit:\s*256m/);
 assert.match(signer,/runtime\/release-signer:\/run\/release-signer:ro/);
 assert.match(signer,/RELEASE_SIGNER_REPLAY_DIR/);
 assert.match(signer,/release-signer-state/);
 assert.doesNotMatch(signer,/docker\.sock|DATABASE_URL|NP_SESSION_SECRET|GITHUB_APP_PRIVATE_KEY/);
});

test('Core receives only the scoped GitHub App key and signer metadata',()=>{
 const core=service('core','gateway');
 assert.match(core,/NP_RELEASE_GITHUB_APP_ID/);
 assert.match(core,/NP_RELEASE_GITHUB_INSTALLATION_ID/);
 assert.match(core,/NP_RELEASE_GITHUB_PRIVATE_KEY_FILE: \/run\/release-app\/app\.pem/);
 assert.match(core,/NP_RELEASE_SIGNER_URL/);
 assert.match(core,/NP_RELEASE_KEY_ID/);
 assert.match(core,/runtime\/release-app:\/run\/release-app:ro/);
});

test('signer image runs non-root and Traefik publishes only the HTTPS path',()=>{
 assert.match(dockerfile,/USER 10001:10001/);
 assert.match(dockerfile,/EXPOSE 8080/);
 assert.match(route,/Host\(/);
 assert.match(route,/PathPrefix\(/);
 assert.match(route,/stripPrefix/);
 assert.match(route,/http:\/\/release-signer:8080/);
});

test('one-time installer preserves key trust and protects runtime files',()=>{
 assert.match(installer,/umask 077/);
 assert.match(installer,/cmp -s/);
 assert.match(installer,/refusing silent key rotation/i);
 assert.match(installer,/release-private\.pem/);
 assert.match(installer,/app\.pem/);
 assert.match(installer,/docker compose --profile release-signer up/);
 assert.match(installer,/release-signer-state/);
 assert.doesNotMatch(installer,/echo .*PRIVATE_KEY_SOURCE/);
});
