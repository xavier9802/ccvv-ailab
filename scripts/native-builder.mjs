// CCVV AILAB Native Builder 3.0. External, trusted checkout only.
// No dependency install, source execution or signing in the AILAB server.
import {lstat,realpath,readFile,writeFile,mkdir,mkdtemp,rm,link} from 'node:fs/promises';
import {resolve,join,dirname,relative,isAbsolute,sep,basename} from 'node:path';
import {pathToFileURL} from 'node:url';
import {tmpdir} from 'node:os';
import {createHash,createPrivateKey,createPublicKey} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {prepareNative} from './build-native.mjs';
import {inspectStage,buildPackage,inspectPackage,extractPackage,validateIndex,shaFile,MAX_RAW} from '../packages/contracts/npkg2.mjs';
import {nativeLayout} from '../packages/contracts/native-layout.mjs';
import {validateWebManifest} from '../packages/contracts/app-pwa.mjs';
const fail=c=>{throw Error(c)};
const hash=b=>createHash('sha256').update(b).digest('hex');
const hex=/^[a-f0-9]{64}$/;
const inside=(a,b)=>{const r=relative(a,b);return r===''||!isAbsolute(r)&&r!=='..'&&!r.startsWith('..'+sep)};
const exists=async p=>{try{await lstat(p);return true}catch(e){if(e.code==='ENOENT')return false;throw e}};
const json=async(p,max=4*1024*1024)=>{const st=await lstat(p);if(!st.isFile()||st.isSymbolicLink()||st.size>max)fail('BUILDER_INPUT_FILE_INVALID');return JSON.parse(await readFile(p,'utf8'))};
async function regular(p,max){const st=await lstat(p);if(!st.isFile()||st.isSymbolicLink()||st.size>max||await realpath(p)!==p)fail('BUILDER_INPUT_FILE_INVALID');return st;}
function manifestCheck(m){
 // Reuse the exact package admission contract. Dummy file hashes only validate
 // the declarations; actual index comes from the reviewed staged bytes.
 const entry=nativeLayout(m.entrypoint).entrypoint;
 if(m.kind!=='native'||m.platform!=='0.5.x')fail('BUILDER_NATIVE_V3_REQUIRED');
 validateIndex({format:3,manifest:m,files:['payload/'+entry,'licenses/NOTICE','sbom.spdx.json'].map(path=>({path,size:0,sha256:'0'.repeat(64)}))});
}
const lockTypes=[['npm','package-lock.json'],['pnpm','pnpm-lock.yaml'],['yarn','yarn.lock'],['bun','bun.lock'],['bun','bun.lockb']];
export async function doctor({workspace,project,manifest}){
 const root=await realpath(resolve(workspace)),app=await realpath(resolve(root,project));
 if(!inside(root,app))fail('BUILDER_PROJECT_OUTSIDE_WORKSPACE');
 manifestCheck(manifest);
 const pkg=await json(join(app,'package.json'));const next=pkg.dependencies?.next||pkg.devDependencies?.next;
 if(typeof next!=='string'||!next.trim()||typeof pkg.scripts?.build!=='string'||!pkg.scripts.build.trim())fail('BUILDER_NEXT_BUILD_SCRIPT_REQUIRED');
 // One explicit workspace root. Never search its ancestors for a lock.
 const rootPkg=await json(join(root,'package.json'));const locks=[];
 for(const [manager,name] of lockTypes)if(await exists(join(root,name))){await regular(join(root,name),32*1024*1024);locks.push({manager,name});}
 if(locks.length!==1)fail('BUILDER_EXACTLY_ONE_LOCKFILE_REQUIRED');
 const {manager,name}=locks[0];
 if(!['npm','pnpm'].includes(manager))fail('BUILDER_PACKAGE_MANAGER_UNSUPPORTED');
 const declared=rootPkg.packageManager;
 if(declared!==undefined&&(typeof declared!=='string'||!new RegExp('^'+manager+'@\\d+\\.\\d+\\.\\d+(?:\\+[A-Za-z0-9.]+)?$').test(declared)))fail('BUILDER_PACKAGE_MANAGER_PIN_MISMATCH');
 if(manager==='pnpm'&&!declared)fail('BUILDER_PNPM_EXACT_VERSION_REQUIRED');
 if(app!==root){
  if(await exists(join(app,'package-lock.json'))||await exists(join(app,'pnpm-lock.yaml'))||await exists(join(app,'yarn.lock')))fail('BUILDER_NESTED_LOCKFILE');
  if(manager==='pnpm'){await regular(join(root,'pnpm-workspace.yaml'),1024*1024);}
  if(manager==='npm'&&!(Array.isArray(rootPkg.workspaces)||Array.isArray(rootPkg.workspaces?.packages)))fail('BUILDER_WORKSPACE_DECLARATION_REQUIRED');
  if(pkg.packageManager&&pkg.packageManager!==declared)fail('BUILDER_PACKAGE_MANAGER_PIN_MISMATCH');
 }
 if(manager==='npm'){const lock=await json(join(root,name),32*1024*1024);if(![2,3].includes(lock.lockfileVersion)||!lock.packages||!Object.hasOwn(lock.packages,''))fail('BUILDER_NPM_LOCKFILE_INVALID');}
 const configs=[];for(const n of ['next.config.js','next.config.mjs','next.config.ts'])if(await exists(join(app,n))){await regular(join(app,n),1024*1024);configs.push(n)}
 if(configs.length!==1)fail('BUILDER_NEXT_CONFIG_REQUIRED');
 const missing=[];for(const n of ['public/manifest.webmanifest','public/sw.js','licenses'])if(!await exists(join(app,n)))missing.push(n);
 // Don't execute next.config or rewrite project source. The actual build will
 // prove output:'standalone', basePath, traced entry and PWA.
 return {root,app,manager,managerPin:declared||null,lockfile:name,lockSha256:await shaFile(join(root,name)),packageSha256:await shaFile(join(app,'package.json')),config:configs[0],next,basePath:manifest.basePath,ready:missing.length===0,missing};
}
function host(){if(process.platform!=='linux'||process.arch!=='x64'||!/^v22\./.test(process.version)||process.getuid?.()===0)fail('BUILDER_NONROOT_LINUX_AMD64_NODE22_REQUIRED')}
function execute(cmd,args,cwd,env,timeout=600000){
 const r=spawnSync(cmd,args,{cwd,env,stdio:'inherit',timeout});if(r.status!==0)fail('BUILDER_COMMAND_FAILED');
}
async function validatePwaStage(stage,m){
 const publicDir=join(stage,'payload',nativeLayout(m.entrypoint).root,'public');
 const mf=join(publicDir,'manifest.webmanifest'),sw=join(publicDir,'sw.js');
 await regular(mf,65536);const web=await json(mf,65536);const origin='https://ailab.invalid';
 validateWebManifest(web,m.basePath,origin);
 await regular(sw,1024*1024);if(!(await readFile(sw,'utf8')).trim())fail('BUILDER_PWA_WORKER_EMPTY');
 for(const icon of web.icons){
  const u=new URL(icon.src,origin+m.pwa.manifest);
  if(u.search)fail('BUILDER_PWA_ICON_QUERY_UNSUPPORTED');
  const rel=decodeURIComponent(u.pathname.slice(m.basePath.length+1));
  const path=resolve(publicDir,rel);if(!inside(publicDir,path)||path===publicDir)fail('BUILDER_PWA_ICON_PATH');
  const st=await regular(path,8*1024*1024);if(!st.size)fail('BUILDER_PWA_ICON_EMPTY');
 }
}
export async function prepare({workspace,project,manifest,sbom,out,build=false,install=false}){
 host();if(install&&!build)fail('BUILDER_INSTALL_REQUIRES_BUILD');
 const plan=await doctor({workspace,project,manifest});if(!plan.ready)fail('BUILDER_REQUIRED_FILES_MISSING');
 const evidence=await realpath(resolve(sbom));await regular(evidence,32*1024*1024);const evidenceDigest=await shaFile(evidence);
 const reviewed=await json(evidence,32*1024*1024);if(!/^SPDX-2\.[23]$/.test(reviewed.spdxVersion||'')||!Array.isArray(reviewed.packages)||!reviewed.packages.length)fail('BUILDER_NONEMPTY_REVIEWED_SBOM_REQUIRED');
 const output=resolve(out),parent=await realpath(dirname(output));
 if(inside(plan.root,join(parent,basename(output))))fail('BUILDER_OUTPUT_INSIDE_WORKSPACE');
 await mkdir(output,{mode:0o700});
 try{
  if(build){
   // The caller must use a disposable runner for trusted source. This is not a
   // sandbox; no signing key or production credentials may be accessible there.
   if(await exists(join(plan.app,'.next')))fail('BUILDER_FRESH_BUILD_REQUIRED');
   const home=join(output,'build-home');await mkdir(home,{mode:0o700});
   const env={PATH:process.env.PATH||'/usr/bin:/bin',HOME:home,TMPDIR:tmpdir(),CI:'true',NEXT_TELEMETRY_DISABLED:'1',APP_BASE_PATH:manifest.basePath,COREPACK_HOME:join(home,'corepack')};
   // Validate installed tool version. No silent manager fallback.
   const v=spawnSync(plan.manager,['--version'],{cwd:plan.root,env,encoding:'utf8',timeout:90000});
   if(v.status!==0||!/^\d+\.\d+\.\d+$/.test(v.stdout.trim()))fail('BUILDER_PACKAGE_MANAGER_UNAVAILABLE');
   if(plan.managerPin&&v.stdout.trim()!==plan.managerPin.split('@')[1].split('+')[0])fail('BUILDER_PACKAGE_MANAGER_VERSION_MISMATCH');
   if(install)execute(plan.manager,plan.manager==='npm'?['ci','--no-audit','--no-fund']:['install','--frozen-lockfile'],plan.root,env);
   execute(plan.manager,['run','build'],plan.app,env);
   await rm(home,{recursive:true,force:true});
  }
  if(await shaFile(join(plan.root,plan.lockfile))!==plan.lockSha256||await shaFile(join(plan.app,'package.json'))!==plan.packageSha256)fail('BUILDER_BUILD_INPUT_CHANGED');
  if(await shaFile(evidence)!==evidenceDigest)fail('BUILDER_SBOM_INPUT_CHANGED');
  const config=await json(join(plan.app,'.next/required-server-files.json'),8*1024*1024);
  const tracing=await realpath(resolve(plan.app,config.config.outputFileTracingRoot||plan.app));if(!inside(plan.root,tracing))fail('BUILDER_TRACING_OUTSIDE_WORKSPACE');
  const stage=join(output,'stage'),normalized=join(output,'manifest.json');
  const result=await prepareNative({project:plan.app,manifest,stage,sbom:evidence,outputManifest:normalized});
  if(await shaFile(evidence)!==evidenceDigest)fail('BUILDER_SBOM_INPUT_CHANGED');
  await validatePwaStage(stage,result.manifest);
  const index=await inspectStage(stage,result.manifest,3);
  const report={format:1,builder:'native-builder-3',appId:result.manifest.id,version:result.manifest.version,entrypoint:result.layout.entrypoint,manager:plan.manager,lockSha256:plan.lockSha256,packageSha256:plan.packageSha256,mode:build?(install?'locked-install-build':'build'):'existing-build',indexSha256:hash(JSON.stringify(index)),manifestSha256:await shaFile(normalized),sbomSha256:await shaFile(join(stage,'sbom.spdx.json')),fileCount:index.files.length,rawBytes:index.files.reduce((n,f)=>n+(f.size||0),0)};
  if(report.rawBytes>MAX_RAW)fail('BUILDER_RAW_LIMIT');
  await writeFile(join(output,'review.json'),JSON.stringify(report,null,2)+'\n',{flag:'wx',mode:0o600});
  return {...report,reviewSha256:await shaFile(join(output,'review.json'))};
 }catch(e){await rm(output,{recursive:true,force:true});throw e;}
}
export async function seal({prepared,reviewSha256,policyFile,keyId,keyFile,out}){
 host();if(!hex.test(reviewSha256)||!/^[A-Za-z0-9_-]{1,64}$/.test(keyId))fail('BUILDER_REVIEW_OR_KEY_ID_INVALID');
 const root=await realpath(resolve(prepared)),reportFile=join(root,'review.json'),stage=join(root,'stage'),manifestFile=join(root,'manifest.json');
 await regular(reportFile,65536);if(await shaFile(reportFile)!==reviewSha256)fail('BUILDER_REVIEW_DIGEST_MISMATCH');
 await regular(manifestFile,65536);const stageStat=await lstat(stage);if(!stageStat.isDirectory()||stageStat.isSymbolicLink()||await realpath(stage)!==stage)fail('BUILDER_STAGE_DIRECTORY_INVALID');
 const report=await json(reportFile,65536),manifest=await json(manifestFile,65536);
 if(report.format!==1||report.builder!=='native-builder-3'||report.appId!==manifest.id||report.version!==manifest.version||report.entrypoint!==manifest.entrypoint||report.manifestSha256!==await shaFile(manifestFile))fail('BUILDER_REVIEW_BINDING');
 manifestCheck(manifest);await validatePwaStage(stage,manifest);
 const index=await inspectStage(stage,manifest,3);
 if(hash(JSON.stringify(index))!==report.indexSha256||await shaFile(join(stage,'sbom.spdx.json'))!==report.sbomSha256)fail('BUILDER_STAGE_CHANGED');
 const key=resolve(keyFile);if(inside(root,key))fail('BUILDER_KEY_INSIDE_STAGE');
 const ks=await regular(key,65536);if(ks.mode&0o077)fail('BUILDER_PRIVATE_KEY_PERMISSIONS');
 const policy=await json(resolve(policyFile)),matching=(policy.keys||[]).filter(k=>k.id===keyId);
 if(matching.length!==1||!Array.isArray(matching[0].appIds)||!matching[0].appIds.includes(manifest.id))fail('BUILDER_EXACT_APP_APPROVAL_REQUIRED');
 const publisher=matching[0];
 if(manifest.configuration&&publisher.allowConfiguration!==true||manifest.storage&&publisher.allowStorage!==true||manifest.database==='postgresql'&&publisher.allowDatabase!==true||manifest.dbSchema&&publisher.allowDbSchema!==true||(manifest.storage?.dataVersion||manifest.dbSchema?.dataVersion)&&publisher.allowStatefulUpgrade!==true)fail('BUILDER_PUBLISHER_CAPABILITY_REQUIRED');
 const ref=policy.runtimes?.[manifest.runtime];
 if(typeof ref!=='string'||!ref.endsWith('@sha256:'+manifest.runtimeDigest)||!/^[-a-z0-9.]+(?::[0-9]+)?\/[a-z0-9._/-]+@sha256:[a-f0-9]{64}$/.test(ref))fail('BUILDER_RUNTIME_NOT_APPROVED');
 const output=resolve(out),parent=await realpath(dirname(output));if(inside(root,join(parent,basename(output)))||await exists(output))fail('BUILDER_OUTPUT_INVALID');
 const tmp=await mkdtemp(join(parent,'.ailab-seal-'));let privateKey;
 try{
  privateKey=await readFile(key);
  if(createPrivateKey(privateKey).asymmetricKeyType!=='ed25519'||!createPublicKey(privateKey).export({type:'spki',format:'der'}).equals(createPublicKey(publisher.publicKey).export({type:'spki',format:'der'})))fail('BUILDER_SIGNING_KEY_MISMATCH');
  const candidate=join(tmp,'candidate.npkg');await buildPackage({root:stage,manifest,keyId,privateKey,out:candidate,format:3});
  const info=await inspectPackage(candidate,policy);
  if(info.packageDigest!==report.indexSha256)fail('BUILDER_SIGNED_INDEX_MISMATCH');
  // Verify every payload byte and internal link before publishing, never
  // overwrite a prior output. This does not grant production admission.
  await extractPackage(candidate,info,join(tmp,'verified'));
  const sha256=await shaFile(candidate);await link(candidate,output);
  return {format:3,appId:manifest.id,version:manifest.version,keyId,sha256,packageDigest:info.packageDigest,output};
 }finally{privateKey?.fill(0);await rm(tmp,{recursive:true,force:true});}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 const [op,...a]=process.argv.slice(2);
 let result;
 if(op==='doctor'&&a.length===3)result=await doctor({workspace:a[0],project:a[1],manifest:await json(resolve(a[2]),65536)});
 else if(op==='prepare'&&a.length>=5&&a.length<=7&&a.slice(5).every(x=>['--build','--install'].includes(x))&&new Set(a.slice(5)).size===a.length-5)result=await prepare({workspace:a[0],project:a[1],manifest:await json(resolve(a[2]),65536),sbom:a[3],out:a[4],build:a.includes('--build'),install:a.includes('--install')});
 else if(op==='seal'&&a.length===6)result=await seal({prepared:a[0],reviewSha256:a[1],policyFile:a[2],keyId:a[3],keyFile:a[4],out:a[5]});
 else fail('USAGE: doctor WORKSPACE PROJECT MANIFEST | prepare WORKSPACE PROJECT MANIFEST REVIEWED_SBOM NEW_OUTPUT [--build] [--install] | seal PREPARED REVIEW_SHA TRUST_POLICY KEY_ID PRIVATE_KEY NEW_NPKG');
 console.log(JSON.stringify(result,null,2));
}
