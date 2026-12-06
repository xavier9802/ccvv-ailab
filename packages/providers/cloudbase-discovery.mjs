import { spawnSync } from 'node:child_process';
// Read-only Spike adapter. Explicit allowlisted official API; no deployment methods.
export function discoverEnvironment({envId,profile}, run=spawnSync) {
  if(typeof envId!=='string'||!/^[a-zA-Z0-9][a-zA-Z0-9-]{2,127}$/.test(envId)||typeof profile!=='string'||!/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/.test(profile)) return {status:'NOT_RUN',reason:'ENV_ID_OR_PROFILE_REQUIRED'};
  const args=['tcb','DescribeEnvs','--version','2018-06-08','--endpoint','tcb.tencentcloudapi.com','--EnvId',envId,'--profile',profile,'--output','json'];
  const r=run('tccli',args,{encoding:'utf8',timeout:30000,maxBuffer:2*1024*1024,shell:false,windowsHide:true});
  if(r.error||r.status!==0) return {status:'NOT_RUN',reason:r.error?.code==='ENOENT'?'TCCLI_MISSING':'CLI_CALL_UNVERIFIED'};
  let payload;try{payload=JSON.parse(r.stdout);}catch{return {status:'NOT_RUN',reason:'UNEXPECTED_RESPONSE'};}
  const data=payload.Response??payload;
  if(!data||data.Error||!Array.isArray(data.EnvList))return {status:'NOT_RUN',reason:'UNEXPECTED_RESPONSE'};
  const target=data.EnvList.find(x=>x.EnvId===envId);
  if(!target)return {status:'NOT_RUN',reason:'TARGET_NOT_FOUND'};
  // Never output raw API response, account IDs, URLs or credential data.
  const safe=(v)=>typeof v==='string'&&/^[a-zA-Z0-9_-]{1,80}$/.test(v)?v:null;
  return {status:'DISCOVERED',scope:'READ_ONLY_ENV_METADATA',requestId:safe(data.RequestId),region:safe(target.Region),environmentStatus:safe(target.Status),pgResourceCount:Array.isArray(target.PostgreSQL)?target.PostgreSQL.length:null,packageType:safe(target.PackageType),payMode:safe(target.PayMode)};
}
