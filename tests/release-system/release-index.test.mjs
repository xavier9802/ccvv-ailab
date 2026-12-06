import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {buildReleaseIndex} from '../../infra/release-toolkit/release-index.mjs';

const envelopeFor=(manifest)=>{
 const payload=Buffer.from(JSON.stringify(manifest));
 return {keyId:'ccvv-release-1',payload:payload.toString('base64'),signature:Buffer.alloc(64,7).toString('base64')};
};
const digestFor=e=>createHash('sha256').update(Buffer.from(e.payload,'base64')).digest('hex');
async function fixture(){
 const root=await mkdtemp(join(tmpdir(),'ccvv-release-index-'));
 await writeFile(join(root,'.ccvv-release-site'),'CCVV release site\n');
 const manifest={format:1,product:'ccvv-ailab',version:'0.4.0-alpha.4',sequence:4,fromSequence:3,channel:'stable',issuedAt:1796533831,expiresAt:1797743431,components:{core:'ghcr.io/xavier9802/ccvv-ailab-core@sha256:'+'a'.repeat(64)},migrations:[],notes:'Release index test fixture.',rollbackCompatible:true};
 const envelope=envelopeFor(manifest),raw=JSON.stringify(envelope)+'\n',digest=digestFor(envelope);
 await mkdir(join(root,'releases/stable/4'),{recursive:true});
 await mkdir(join(root,'stable'),{recursive:true});
 await writeFile(join(root,'stable.json'),raw);
 await writeFile(join(root,'stable/from-3.json'),raw);
 await writeFile(join(root,'releases/stable/4',digest+'.json'),raw);
 return {root,envelope,manifest,digest};
}
test('release index lists only archived, digest-addressed signed manifests and validates latest route',async()=>{
 const f=await fixture();
 try{
  const index=await buildReleaseIndex(f.root,{now:1796534000});
  assert.equal(index.format,1);
  assert.equal(index.product,'ccvv-ailab');
  assert.equal(index.generatedAt,1796534000);
  assert.equal(index.channels.stable.releaseCount,1);
  assert.equal(index.channels.stable.latest.version,'0.4.0-alpha.4');
  assert.equal(index.channels.stable.latest.routePath,'stable/from-3.json');
  assert.equal(index.releases[0].payloadSha256,f.digest);
  assert.equal(index.releases[0].archivePath,'releases/stable/4/'+f.digest+'.json');
  assert.equal(index.channels.beta.latest,null);
 }finally{await rm(f.root,{recursive:true,force:true});}
});
test('release index rejects an archive whose filename digest does not match its payload',async()=>{
 const f=await fixture();
 try{
  const path=join(f.root,'releases/stable/4',f.digest+'.json');
  await writeFile(path,JSON.stringify(envelopeFor({...f.manifest,notes:'tampered'}))+'\n');
  await assert.rejects(()=>buildReleaseIndex(f.root),/RELEASE_ARCHIVE_DIGEST_MISMATCH/);
 }finally{await rm(f.root,{recursive:true,force:true});}
});
test('release index refuses to publish a latest pointer without its immutable archive',async()=>{
 const f=await fixture();
 try{
  await rm(join(f.root,'releases/stable/4',f.digest+'.json'));
  await assert.rejects(()=>buildReleaseIndex(f.root),/RELEASE_LATEST_ARCHIVE_MISSING/);
 }finally{await rm(f.root,{recursive:true,force:true});}
});
