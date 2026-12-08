// Real generated Next.js project, locked npm build, fixture signing and health.
// No production keys or release publication. Test-only SBOM is not release evidence.
import assert from 'node:assert/strict';
import {mkdtemp,readFile,writeFile,rm,realpath} from 'node:fs/promises';
import {join,dirname} from 'node:path';
import {tmpdir} from 'node:os';
import {spawnSync,spawn} from 'node:child_process';
import {createServer} from 'node:net';
import {generateKeyPairSync} from 'node:crypto';
import {createNativeStarter} from '../../scripts/app-factory-starter.mjs';
import {runFactory} from '../../scripts/app-factory.mjs';
import {autoSign} from '../../scripts/app-factory-auto-sign.mjs';
import {inspectPackage,extractPackage} from '../../packages/contracts/npkg2.mjs';
const root=await mkdtemp(join(await realpath(tmpdir()),'ailab-factory-smoke-'));
let child;
const pause=ms=>new Promise(r=>setTimeout(r,ms));
try{
 const app=join(root,'source'),id='com.test.factorysmoke',slug='factorysmoke';
 const {privateKey,publicKey}=generateKeyPairSync('ed25519');
 const policy={keys:[{id:'fixture',publicKey:publicKey.export({type:'spki',format:'pem'}),appIds:[id]}],runtimes:{'ailab-node22-v1':'registry.example/runtime@sha256:'+'a'.repeat(64)}};
 const {manifest:m}=await createNativeStarter({destination:app,id,slug,name:'Factory Smoke',policy});
 const lock=spawnSync('npm',['install','--package-lock-only','--ignore-scripts','--no-audit','--no-fund'],{cwd:app,stdio:'inherit',timeout:180000});assert.equal(lock.status,0);
 // Fixture only: test the actual pipeline without claiming distribution rights.
 await writeFile(join(app,'licenses/NOTICE'),'TEST FIXTURE ONLY; NOT FOR DISTRIBUTION');
 const sbom=join(root,'sbom.json');await writeFile(sbom,JSON.stringify({spdxVersion:'SPDX-2.3',packages:[{name:'synthetic-fixture',licenseDeclared:'MIT'}]}));
 const prepared=join(root,'prepared'),review=await runFactory(['build',app,'.',join(app,'manifest.json'),sbom,prepared]);assert.equal(review.status,'PREPARED_NOT_SIGNED');
 // The test simulates a trusted reviewer and separate signer. Production must
 // physically isolate this process and never reuse this synthetic evidence.
 const policyFile=join(root,'policy.json'),keyFile=join(root,'test.pem'),out=join(root,'test.npkg');
 await writeFile(policyFile,JSON.stringify(policy));await writeFile(keyFile,privateKey.export({type:'pkcs8',format:'pem'}),{mode:0o600});
 const request={appId:id,version:m.version,repository:'fixture/factory',commit:'b'.repeat(40),requestId:'00000000-0000-4000-8000-000000000001'};
 const source={id:123,full_name:request.repository,default_branch:'main',commit:request.commit};
 const autoPolicy={format:1,grants:[{appId:id,repository:request.repository,repositoryId:123,slug,keyId:'fixture',capabilities:{allowConfiguration:false,allowDatabase:false,allowDbSchema:false,allowStatefulUpgrade:false,allowStorage:false}}]};
 const signed=await autoSign({request,source,autoPolicy,trustPolicy:policy,trustPolicyFile:policyFile,prepared,keyFile,out,committedManifest:m});assert.equal(signed.status,'SIGNED_NOT_DEPLOYED');
 assert.equal((await runFactory(['inspect',out,policyFile])).sha256,signed.sha256);
 const descriptor=await runFactory(['describe',out,'fixture/factory',policyFile,join(root,'ailab-release.json')]);assert.equal(descriptor.descriptor.appId,id);
 const info=await inspectPackage(out,policy),dest=join(root,'extracted');await extractPackage(out,info,dest);
 const server=createServer();await new Promise((r,j)=>{server.once('error',j);server.listen(0,'127.0.0.1',r)});const port=server.address().port;await new Promise(r=>server.close(r));
 const entry=join(dest,'payload',info.index.manifest.entrypoint),base=m.basePath;
 child=spawn(process.execPath,[entry],{cwd:dirname(entry),env:{PATH:process.env.PATH,PORT:String(port),HOSTNAME:'127.0.0.1',NODE_ENV:'production',AILAB_APP_ID:id,AILAB_APP_VERSION:m.version,AILAB_BASE_PATH:base},stdio:'inherit'});
 const origin='http://127.0.0.1:'+port;
 let health;for(let i=0;i<60;i++){try{const r=await fetch(origin+base+'/api/health',{signal:AbortSignal.timeout(1000)});if(r.ok){health=await r.json();break}}catch{}await pause(250)}
 assert.equal(health?.appId,id);assert.equal(health?.version,m.version);assert.equal(health?.basePath,base);
 const page=await fetch(origin+base);assert.equal(page.status,200);assert.match(await page.text(),/Factory Smoke/);
 const web=await (await fetch(origin+m.pwa.manifest)).json();assert.equal(web.scope,base+'/');
 const sw=await fetch(origin+m.pwa.serviceWorker);assert.equal(sw.status,200);assert.match(await sw.text(),/ailab:com.test.factorysmoke/);
 assert.equal((await fetch(origin+base+'/offline.html')).status,200);
 console.log('PASS: generated Next TypeScript starter, actual locked build, fixture reviewed signing, NPKG3 full extraction, application identity and scoped PWA HTTP.');
}finally{if(child){child.kill('SIGTERM');await Promise.race([new Promise(r=>child.once('exit',r)),pause(2000)]);if(child.exitCode===null)child.kill('SIGKILL')}await rm(root,{recursive:true,force:true})}
