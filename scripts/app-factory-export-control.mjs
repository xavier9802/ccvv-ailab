// Export reviewed control files only; never creates secrets or changes GitHub.
import {mkdir,cp,writeFile,rm} from 'node:fs/promises';
import {join,resolve,dirname} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
const root=resolve(dirname(fileURLToPath(import.meta.url)),'..');
const paths=['scripts/app-factory.mjs','scripts/app-factory-starter.mjs','scripts/app-factory-sign.mjs','scripts/app-factory-auto-sign.mjs','scripts/app-factory-request.mjs','scripts/app-factory-license.mjs','scripts/app-factory-release-client.mjs','scripts/native-builder.mjs','scripts/build-native.mjs','scripts/stage-native.mjs','scripts/app-release.mjs','packages/contracts','sdk/native','infra/app-factory/unpack-prepared.py','infra/app-factory/README.md','docs/QUALITY_STANDARD.md','LICENSE','NOTICE','THIRD_PARTY_LICENSES.md'];
export async function exportControl(destination){
 const out=resolve(destination);await mkdir(out,{mode:0o700});
 try{
  for(const p of paths){await mkdir(dirname(join(out,p)),{recursive:true});await cp(join(root,p),join(out,p),{recursive:true,errorOnExist:true,force:false})}
  await mkdir(join(out,'.github/workflows'),{recursive:true});
  await cp(join(root,'infra/app-factory/app-sign.yml'),join(out,'.github/workflows/app-sign.yml'),{errorOnExist:true,force:false});
  await mkdir(join(out,'policy'));
  await writeFile(join(out,'policy/auto-sign.json'),JSON.stringify({format:1,grants:[]},null,2)+'\n',{flag:'wx'});
  await writeFile(join(out,'policy/installer-trust.json'),JSON.stringify({keys:[],runtimes:{}},null,2)+'\n',{flag:'wx'});
  await writeFile(join(out,'policy/license-reviews.json'),'[]\n',{flag:'wx'});
  await writeFile(join(out,'README.md'),'# AILAB private signing control\nRead infra/app-factory/README.md before enabling. Empty grants reject every request. Never commit private keys.\n',{flag:'wx'});
  return {status:'CONTROL_EXPORTED_NOT_PROVISIONED',output:out};
 }catch(e){await rm(out,{recursive:true,force:true});throw e}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){if(process.argv.length!==3)throw Error('USAGE: app-factory-export-control NEW_DIRECTORY');console.log(JSON.stringify(await exportControl(process.argv[2]),null,2))}
