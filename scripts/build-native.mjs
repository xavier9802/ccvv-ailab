// External build host only. Prepare an inspectable stage and normalized V3 manifest; signing is separate.
import {readFile,writeFile,lstat,realpath} from 'node:fs/promises';
import {join,resolve,relative,isAbsolute,sep,dirname} from 'node:path';
import {pathToFileURL} from 'node:url';
import {spawnSync} from 'node:child_process';
import {nativeLayout} from '../packages/contracts/native-layout.mjs';
import {pwaProfile} from '../packages/contracts/app-pwa.mjs';
import {stageNative} from './stage-native.mjs';
const fail=c=>{throw Error(c)};
export async function detectNativeProject(projectArg,manifest){
 const project=await realpath(resolve(projectArg)),pkg=JSON.parse(await readFile(join(project,'package.json'),'utf8'));
 if(!pkg.dependencies?.next&&!pkg.devDependencies?.next)fail('BUILDER_NEXT_PROJECT_REQUIRED');
 if(manifest.kind!=='native'||manifest.platform!=='0.5.x'||manifest.basePath!=='/apps/'+manifest.slug)fail('BUILDER_MANIFEST_INVALID');
 const pwa=pwaProfile(manifest.pwa,manifest.basePath);
 const required=JSON.parse(await readFile(join(project,'.next','required-server-files.json'),'utf8')),config=required.config;
 if(config?.output!=='standalone'||config.basePath!==manifest.basePath)fail('BUILDER_NEXT_CONFIG_MISMATCH');
 const tracingRoot=await realpath(resolve(project,config.outputFileTracingRoot||project)),rel=relative(tracingRoot,project);
 if(isAbsolute(rel)||rel==='..'||rel.startsWith('..'+sep))fail('BUILDER_TRACING_ROOT_INVALID');
 const layout=nativeLayout((rel?rel.split(sep).join('/')+'/':'')+'server.js');
 if(manifest.entrypoint!==undefined&&manifest.entrypoint!==layout.entrypoint)fail('BUILDER_ENTRYPOINT_MISMATCH');
 const standalone=join(project,'.next','standalone',layout.entrypoint);
 if(!(await lstat(standalone)).isFile()||await realpath(standalone)!==standalone)fail('BUILDER_ENTRYPOINT_MISSING');
 return {project,manifest:{...manifest,entrypoint:layout.entrypoint,pwa},layout};
}
async function packageManager(project){
 let dir=project;
 while(true){
  let pkg;
  try{pkg=JSON.parse(await readFile(join(dir,'package.json'),'utf8'));}catch(e){if(e.code!=='ENOENT')throw e;}
  if(pkg?.packageManager){const m=String(pkg.packageManager).match(/^(npm|pnpm|yarn)@\d/);if(!m)fail('BUILDER_PACKAGE_MANAGER_UNSUPPORTED');return m[1];}
  const locks=[];
  for(const [file,manager] of [['pnpm-lock.yaml','pnpm'],['package-lock.json','npm'],['yarn.lock','yarn']])try{if((await lstat(join(dir,file))).isFile())locks.push(manager);}catch(e){if(e.code!=='ENOENT')throw e;}
  if(locks.length>1)fail('BUILDER_AMBIGUOUS_LOCKFILE');if(locks.length)return locks[0];
  const parent=dirname(dir);if(parent===dir)fail('BUILDER_LOCKFILE_REQUIRED');dir=parent;
 }
}
export async function prepareNative({project,manifest,stage,sbom,outputManifest,build=false}){
 project=await realpath(resolve(project));
 if(process.platform!=='linux'||process.arch!=='x64'||!process.version.startsWith('v22.'))fail('BUILDER_LINUX_AMD64_NODE22_REQUIRED');
 if(manifest.kind!=='native'||manifest.platform!=='0.5.x'||manifest.basePath!=='/apps/'+manifest.slug)fail('BUILDER_MANIFEST_INVALID');
 pwaProfile(manifest.pwa,manifest.basePath);
 if(build){const manager=await packageManager(project),r=spawnSync(manager,['run','build'],{cwd:project,env:{...process.env,APP_BASE_PATH:manifest.basePath,NEXT_TELEMETRY_DISABLED:'1'},stdio:'inherit',timeout:600000});if(r.status!==0)fail('BUILDER_NEXT_BUILD_FAILED');}
 const detected=await detectNativeProject(project,manifest);
 await stageNative(project,stage,sbom,detected.layout.entrypoint);
 await writeFile(outputManifest,JSON.stringify(detected.manifest,null,2)+'\n',{flag:'wx',mode:0o600});
 return detected;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 const [project,manifestFile,stage,sbom,outputManifest,flag,...extra]=process.argv.slice(2);
 if(!project||!manifestFile||!stage||!sbom||!outputManifest||extra.length||flag&&flag!=='--build')fail('USAGE: build-native PROJECT MANIFEST NEW_STAGE REVIEWED_SBOM NEW_MANIFEST [--build]');
 const m=JSON.parse(await readFile(manifestFile,'utf8'));const result=await prepareNative({project,manifest:m,stage,sbom,outputManifest,build:flag==='--build'});
 console.log('Prepared '+result.manifest.id+' entry '+result.layout.entrypoint+'. Inspect staged bytes and compliance evidence before pack3.');
}
