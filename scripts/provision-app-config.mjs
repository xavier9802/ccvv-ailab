// Operator-only. Read values via stdin (no argument, no echo in output).
import {readFile} from 'node:fs/promises';
import {inspectPackage} from '../packages/contracts/npkg2.mjs';
import {specFrom} from '../services/selfhost-worker/installer-engine.mjs';
import {provisionConfiguration} from '../services/selfhost-worker/app-config-manager.mjs';
async function main(){
 if(process.getuid?.()!==0)throw Error('APP_CONFIG_ROOT_REQUIRED');
 const [pkg,policy,root,...extra]=process.argv.slice(2);
 if(!pkg||!policy||!root||extra.length)throw Error('APP_CONFIG_USAGE');
 const info=await inspectPackage(pkg,JSON.parse(await readFile(policy,'utf8')));
 const spec=specFrom(info,JSON.parse(await readFile(policy,'utf8')));
 if(info.index.format!==3||!spec.configuration)throw Error('NPKG3_PROFILE_REQUIRED');
 let size=0;const chunks=[];
 for await(const c of process.stdin){size+=c.length;if(size>512*1024)throw Error('APP_CONFIG_VALUES_INVALID');chunks.push(c);}
 await provisionConfiguration(spec,JSON.parse(Buffer.concat(chunks).toString('utf8')),root);
 console.log('APP_CONFIG_PROVISIONED '+spec.appId+' '+spec.manifestDigest);
}
main().catch(e=>{console.error(/^[A-Z_]{3,80}$/.test(e.message)?e.message:'APP_CONFIG_PROVISION_FAILED');process.exitCode=1;});
