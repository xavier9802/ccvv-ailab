// Build-host tool; keeps traced workspace layout and adds assets beside the Next server.
import {cp,mkdir,lstat,realpath,readFile,writeFile,rm} from 'node:fs/promises';
import {resolve,join,dirname,basename,relative,isAbsolute,sep} from 'node:path';
import {pathToFileURL} from 'node:url';
import {nativeLayout} from '../packages/contracts/native-layout.mjs';
const inside=(parent,child)=>{const r=relative(parent,child);return r===''||(!isAbsolute(r)&&r!=='..'&&!r.startsWith('..'+sep));};
async function exists(p){try{await lstat(p);return true;}catch(e){if(e.code==='ENOENT')return false;throw e;}}
async function realDirectory(p){if(!(await lstat(p)).isDirectory()||await realpath(p)!==p)throw Error('STAGE_UNSAFE_DIRECTORY');}
async function ensureDirectories(root,parts){let p=root;await realDirectory(p);for(const part of parts){p=join(p,part);if(!await exists(p))await mkdir(p);await realDirectory(p);}return p;}
export async function stageNative(projectArg,stageArg,sbomArg,entrypoint='server.js'){
  const layout=nativeLayout(entrypoint);
  const project=await realpath(resolve(projectArg)),standalone=join(project,'.next','standalone');
  const requested=resolve(stageArg),stage=join(await realpath(dirname(requested)),basename(requested));
  if(inside(project,stage))throw Error('STAGE_LOCATION_INVALID');
  await realDirectory(standalone);
  const entry=join(standalone,layout.entrypoint);
  if(!(await lstat(entry)).isFile()||await realpath(entry)!==entry)throw Error('NATIVE_ENTRYPOINT_NOT_FILE');
  const sbom=JSON.parse(await readFile(sbomArg,'utf8'));
  if(!/^SPDX-2\.[23]$/.test(sbom.spdxVersion||'')||!Array.isArray(sbom.packages))throw Error('REVIEWED_SPDX_REQUIRED');
  await realDirectory(join(project,'.next','static'));
  await realDirectory(join(project,'licenses'));
  if(await exists(join(project,'public')))await realDirectory(join(project,'public'));
  await mkdir(stage);
  try{
    const payload=join(stage,'payload');
    await cp(standalone,payload,{recursive:true,verbatimSymlinks:true});
    const app=await ensureDirectories(payload,layout.root?layout.root.split('/'):[]);
    const next=await ensureDirectories(app,['.next']);
    for(const [src,dst] of [[join(project,'.next','static'),join(next,'static')],[join(project,'public'),join(app,'public')]]){
      if(await exists(src)){await rm(dst,{recursive:true,force:true});await cp(src,dst,{recursive:true,verbatimSymlinks:true});}
    }
    await cp(join(project,'licenses'),join(stage,'licenses'),{recursive:true,verbatimSymlinks:true});
    for(const name of ['LICENSE','NOTICE','THIRD_PARTY_LICENSES.md','compliance/output/THIRD_PARTY_NOTICES.txt']){
      const src=join(project,name);
      if(await exists(src)){
        if(!(await lstat(src)).isFile()||await realpath(src)!==src)throw Error('STAGE_UNSAFE_NOTICE');
        const dest=join(stage,'licenses',basename(name));await rm(dest,{recursive:true,force:true});await cp(src,dest);
      }
    }
    await writeFile(join(stage,'sbom.spdx.json'),JSON.stringify(sbom,null,2)+'\n',{flag:'wx'});
    return layout;
  }catch(e){await rm(stage,{recursive:true,force:true});throw e;}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  const [project,stage,sbom,entry='server.js',...extra]=process.argv.slice(2);
  if(!project||!stage||!sbom||extra.length)throw Error('USAGE: stage-native PROJECT NEW_STAGE REVIEWED_SBOM [ENTRYPOINT]');
  const result=await stageNative(project,stage,sbom,entry);
  console.log('Stage prepared. Native entrypoint: '+result.entrypoint+'. Review payload and license evidence before signing.');
}
