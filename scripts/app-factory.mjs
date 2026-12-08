// Agent-facing CLI. No private key input, shell execution or production mutations.
import {readFile,lstat,writeFile,mkdtemp,rm} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {tmpdir} from 'node:os';
import {pathToFileURL} from 'node:url';
import {createNativeStarter} from './app-factory-starter.mjs';
import {validateFactoryManifest,assertUpgrade} from '../packages/contracts/app-factory.mjs';
import {doctor,prepare} from './native-builder.mjs';
import {describeRelease} from './app-release.mjs';
import {inspectPackage,extractPackage,shaFile} from '../packages/contracts/npkg2.mjs';
import {releaseFromFiles,resumeFromFiles} from './app-factory-release-client.mjs';
const fail=c=>{throw Error(c)};
async function json(path,max=1024*1024){const s=await lstat(path);if(!s.isFile()||s.isSymbolicLink()||s.size>max)fail('FACTORY_INPUT_FILE');return JSON.parse(await readFile(path,'utf8'))}
export async function runFactory([op,...a]){
 if(op==='release'&&a.length===7)return releaseFromFiles(a);
 if(op==='release-resume'&&a.length===2)return resumeFromFiles(a[0],a[1]);
 if(op==='create'&&a.length===5)return createNativeStarter({destination:a[0],id:a[1],slug:a[2],name:a[3],policy:await json(a[4])});
 if(op==='validate'&&a.length===1)return {status:'VALID_DECLARATIONS',manifest:validateFactoryManifest(await json(a[0]))};
 if(op==='doctor'&&a.length===3)return doctor({workspace:a[0],project:a[1],manifest:await json(a[2])});
 if(op==='build'&&a.length===5){
  const plan=await doctor({workspace:a[0],project:a[1],manifest:await json(a[2])});
  const notices=await readFile(join(plan.app,'licenses','NOTICE'),'utf8');
  if(!notices.trim()||notices.includes('STARTER PLACEHOLDER'))fail('FACTORY_LICENSE_REVIEW_REQUIRED');
  return {status:'PREPARED_NOT_SIGNED',...await prepare({workspace:a[0],project:a[1],manifest:await json(a[2]),sbom:a[3],out:a[4],build:true,install:true})};
 }
 if(op==='upgrade-check'&&a.length===2)return assertUpgrade(await json(a[0]),await json(a[1]));
 if(op==='inspect'&&a.length===2){
  const policy=await json(a[1]),before=await shaFile(a[0]),info=await inspectPackage(a[0],policy),d=await mkdtemp(join(tmpdir(),'factory-inspect-'));
  try{await extractPackage(a[0],info,join(d,'verified'));if(await shaFile(a[0])!==before)fail('FACTORY_PACKAGE_CHANGED');return {status:'VERIFIED_PACKAGE_NOT_DEPLOYED',manifest:info.index.manifest,keyId:info.keyId,packageDigest:info.packageDigest,sha256:before}}
  finally{await rm(d,{recursive:true,force:true})}
 }
 if(op==='describe'&&a.length===4){const d=await describeRelease({packageFile:a[0],repository:a[1],policy:await json(a[2])});await writeFile(a[3],JSON.stringify(d,null,2)+'\n',{flag:'wx'});return {status:'DESCRIBED_NOT_PUBLISHED',descriptor:d};}
 fail('USAGE: release CONTROL_CONFIG SOURCE_REPO COMMIT APP_ID VERSION TRUST_POLICY NEW_OUTPUT | release-resume OUTPUT TRUST_POLICY | create DEST ID SLUG NAME TRUST_POLICY | validate MANIFEST | doctor WORKSPACE PROJECT MANIFEST | build WORKSPACE PROJECT MANIFEST REVIEWED_SBOM NEW_OUTPUT | upgrade-check OLD NEW | inspect PACKAGE TRUST_POLICY | describe PACKAGE OWNER/REPO TRUST_POLICY NEW_DESCRIPTOR');
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){try{console.log(JSON.stringify(await runFactory(process.argv.slice(2)),null,2))}catch(e){console.error(e.message);process.exitCode=1}}
