// Run only against your own local/approved test service. Does not create resources.
const raw=process.env.PROBE_BASE_URL;
if(!raw) {console.error('Set PROBE_BASE_URL to an approved test service URL');process.exit(2);}
const base=new URL(raw);
if(!['http:','https:'].includes(base.protocol)||base.username||base.password||base.search||base.hash||base.pathname!=='/')throw Error('BASE_URL_INVALID');
async function get(path){const r=await fetch(new URL(path,base),{redirect:'error',cache:'no-store',signal:AbortSignal.timeout(15000)});if(!r.ok)throw Error('HTTP_'+r.status);return r;}
const health=await get('/api/health');const body=await health.json();if(body.scope!=='liveness'||body.service!==(process.env.NP_SERVICE_NAME||'next-platform-core'))throw Error('HEALTH_MISMATCH');
const icon=await get('/mark.svg');if(!(await icon.text()).includes('<svg'))throw Error('STATIC_ASSET_MISMATCH');
const a=await (await get('/probe')).text(), b=await (await get('/probe')).text();const id=s=>s.match(/id="request-id">([0-9a-f-]{36})<\/code>/)?.[1];if(!id(a)||!id(b)||id(a)===id(b))throw Error('SSR_REQUEST_ID_MISMATCH');
console.log(JSON.stringify({status:'HTTP_CHECKS_PASSED',checks:['health','static asset','SSR dynamic request id'],note:'Server Action, custom domain, restart persistence and real cloud context require separate evidence.'},null,2));
