export function healthPayload() {return {status:'ok',service:process.env.NP_SERVICE_NAME||'next-platform-core',version:'0.4.0-alpha.1',stage:'M1',scope:'liveness',managedDeployment:process.env.NP_MANAGED_ENABLED==='true'&&process.env.NP_STORAGE==='postgres'};}
export function healthResponse(){return Response.json(healthPayload(),{headers:{'Cache-Control':'no-store'}});}
