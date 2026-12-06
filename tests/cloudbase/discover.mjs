import {discoverEnvironment} from '../../packages/providers/cloudbase-discovery.mjs';
const r=discoverEnvironment({envId:process.env.CLOUDBASE_ENV_ID,profile:process.env.TCCLI_PROFILE});
console.log(JSON.stringify({timestamp:new Date().toISOString(),...r},null,2));
if(r.status!=='DISCOVERED')process.exitCode=2;
