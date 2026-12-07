import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readUpdateResponse} from '../../apps/platform-web/lib/update-response.mjs';

test('plain gateway errors never reach JSON parser or leak body',async()=>{
 for(const code of [502,503,504]){
  await assert.rejects(()=>readUpdateResponse(new Response('Bad Gateway',{status:code})),new RegExp('^Error: UPDATE_HTTP_'+code+'$'));
 }
});
test('invalid gateway HTML and malformed JSON are typed errors',async()=>{
 await assert.rejects(()=>readUpdateResponse(new Response('<html>login</html>')),/UPDATE_RESPONSE_INVALID/);
 await assert.rejects(()=>readUpdateResponse(new Response('broken',{headers:{'content-type':'application/json'}})),/UPDATE_RESPONSE_INVALID/);
});
test('normal absence of a source-specific update is not a failed upgrade',async()=>{
 assert.deepEqual(await readUpdateResponse(Response.json({error:'NO_RELEASE_FOR_SOURCE'},{status:409})),{noUpdate:true});
 await assert.rejects(()=>readUpdateResponse(Response.json({error:'RELEASE_SEQUENCE'},{status:409})),/RELEASE_SEQUENCE/);
});
test('signed release plans and current version are preserved',async()=>{
 const state={version:'0.4.0-alpha.3',sequence:4};
 assert.deepEqual(await readUpdateResponse(Response.json(state)),state);
 const plan={digest:'a'.repeat(64),release:{version:'0.4.0-alpha.4',sequence:5}};
 assert.deepEqual(await readUpdateResponse(Response.json(plan)),plan);
});
test('structured service failures are retained without leaking untrusted strings',async()=>{
 await assert.rejects(()=>readUpdateResponse(Response.json({error:'UPDATER_TIMEOUT'},{status:504})),/UPDATER_TIMEOUT/);
 await assert.rejects(()=>readUpdateResponse(Response.json({error:'private internal text'},{status:500})),/UPDATE_HTTP_500/);
});
