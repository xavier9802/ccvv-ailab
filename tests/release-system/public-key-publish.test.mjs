import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync} from 'node:crypto';
import {validatePublicKey} from '../../infra/release-toolkit/publish-public-key.mjs';

test('public verification key publisher accepts Ed25519 SPKI keys',()=>{
 const pair=generateKeyPairSync('ed25519');
 const pem=pair.publicKey.export({format:'pem',type:'spki'}).toString();
 assert.equal(validatePublicKey('ccvv-release-1',pem).asymmetricKeyType,'ed25519');
});
test('public verification key publisher rejects key id collisions and non-Ed25519 keys',()=>{
 const ed=generateKeyPairSync('ed25519').publicKey.export({format:'pem',type:'spki'}).toString();
 const rsa=generateKeyPairSync('rsa',{modulusLength:2048}).publicKey.export({format:'pem',type:'spki'}).toString();
 assert.throws(()=>validatePublicKey('../release',ed),/RELEASE_KEY_ID_INVALID/);
 assert.throws(()=>validatePublicKey('ccvv-release-1',rsa),/RELEASE_PUBLIC_KEY_NOT_ED25519/);
});
