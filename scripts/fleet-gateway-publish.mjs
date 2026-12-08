// Operator-only command in the controller's isolated pilot worker.
// No browser-supplied upstream origins or unverified runtime specs.
import {open} from 'node:fs/promises';
import {constants} from 'node:fs';
import {join} from 'node:path';
import {inspectPackage} from '../packages/contracts/npkg2.mjs';
import {reviewFleetArtifact} from '../apps/platform-web/lib/fleet-admission.mjs';
import {connectPostgres,postgresStore} from '../apps/platform-web/lib/postgres-store.mjs';
import {platformMaintenance} from '../apps/platform-web/lib/maintenance.mjs';
import {specFrom} from '../services/selfhost-worker/installer-engine.mjs';
import {coordinateFleetRoute} from '../services/selfhost-worker/fleet-gateway-coordinator.mjs';
const fail=c=>{throw Error(c)};
async function config(path){
 const f=await open(path,constants.O_RDONLY|constants.O_NOFOLLOW);
 try{const s=await f.stat();if(!s.isFile()||s.size>65536||(s.mode&0o022))fail('FLEET_POLICY_FILE');return JSON.parse(await f.readFile('utf8'))}finally{await f.close()}
}
const [appId,...extra]=process.argv.slice(2);
if(extra.length||!appId||appId.length>100||!/^[a-z][a-z0-9-]*(\.[a-z][a-z0-9-]*){2,}$/.test(appId))fail('FLEET_APP_ID');
if(process.env.NP_FLEET_PILOT_ENABLED!=='true'||process.env.NP_STORAGE!=='postgres')fail('FLEET_PILOT_DISABLED');
const policy=await config('/fleet-policy/installer-trust.json'),nodeOrigins=await config('/fleet-policy/node-origins.json');
const sql=await connectPostgres();
try{
 const store=postgresStore(sql),state=await store.read(),a=state.dispatch?.assignments?.find(x=>x.appId===appId);
 if(!a)fail('FLEET_ASSIGNMENT_REQUIRED');
 const input={appId,nodeId:a.nodeId,operation:'install',version:a.version,stateless:true,packageDigest:a.packageDigest,artifactDigest:a.artifactDigest,baselineDigest:null,resources:a.resources};
 await reviewFleetArtifact({state,input,policy});
 const info=await inspectPackage(join('/fleet-artifacts',a.artifactDigest+'.npkg'),policy);
 if(info.packageDigest!==a.packageDigest)fail('FLEET_PACKAGE_MISMATCH');
 const verifiedSpec=specFrom(info,policy);
 const result=await coordinateFleetRoute({store,input:{appId,verifiedSpec,publicOrigin:process.env.NP_PUBLIC_ORIGIN,nodeOrigins},maintenance:()=>platformMaintenance({method:'POST'})});
 console.log(JSON.stringify(result));
}finally{await sql.end({timeout:5})}
