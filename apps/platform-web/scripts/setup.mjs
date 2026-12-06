import {randomBytes} from 'node:crypto';
import {initial,passwordHash} from '../lib/catalog.mjs';
const action=process.argv[2];
if(action==='credentials'){
 const p=process.env.NP_BOOTSTRAP_PASSWORD;if(!p)throw Error('Set NP_BOOTSTRAP_PASSWORD privately; minimum 12 characters.');
 console.log('NP_ADMIN_PASSWORD_HASH='+passwordHash(p));console.log('NP_SESSION_SECRET='+randomBytes(48).toString('hex'));
}else if(action==='seed-json'){
 console.log(JSON.stringify({_id:'platform',catalog:initial()},null,2));
}else if(action==='init-cloudbase'){
 const env=process.env.CLOUDBASE_ENV_ID;if(!env||process.env.NP_CONFIRM_INIT!==env)throw Error('Set CLOUDBASE_ENV_ID and NP_CONFIRM_INIT to the same approved environment ID.');
 const mod=await import('@cloudbase/node-sdk');const sdk=mod.default??mod;
 const db=sdk.init({env}).database();
 // Never overwrite an existing catalogue. The transaction reads the fixed document ID.
 // Some SDK versions throw instead of returning empty data on missing docs; fail closed in that case.
 const result=await db.runTransaction(async tx=>{const r=await tx.collection('np_catalog_v1').doc('platform').get();const old=Array.isArray(r?.data)?r.data[0]:r?.data;if(old&&Object.keys(old).length){if(!old.catalog)throw Error('EXISTING_DOCUMENT_UNRECOGNIZED');return 'ALREADY_INITIALIZED';}await tx.collection('np_catalog_v1').doc('platform').set({_id:'platform',catalog:initial()});return 'INITIALIZED';});console.log(result?.result??result);
}else throw Error('Usage: setup.mjs credentials | seed-json | init-cloudbase');
