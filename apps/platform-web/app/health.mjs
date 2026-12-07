import packageInfo from '../package.json' with {type:'json'};
export function healthPayload(env=process.env) {
 const built=env.NP_BUILD_VERSION;
 const version=typeof built==='string'&&/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(built)&&built.length<=64?built:packageInfo.version;
 return {status:'ok',service:env.NP_SERVICE_NAME||'next-platform-core',version,stage:'M1',scope:'liveness',managedDeployment:env.NP_MANAGED_ENABLED==='true'&&env.NP_STORAGE==='postgres'};
}
export function healthResponse(){return Response.json(healthPayload(),{headers:{'Cache-Control':'no-store'}});}
