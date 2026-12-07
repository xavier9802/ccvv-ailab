// Copy this module into an application and use only on its server side.
import {readFileSync} from 'node:fs';
import {isAbsolute} from 'node:path';
export function runtimeIdentity(){
 const appId=process.env.AILAB_APP_ID,version=process.env.AILAB_APP_VERSION,basePath=process.env.AILAB_BASE_PATH;
 if(!appId||!version||!basePath||!/^\/apps\/[a-z][a-z0-9-]{1,39}$/.test(basePath))throw Error('AILAB_RUNTIME_IDENTITY_MISSING');
 return {appId,version,basePath};
}
export function healthResponse(scope='liveness'){
 return Response.json({status:'ok',...runtimeIdentity(),scope},{headers:{'Cache-Control':'no-store'}});
}
export function databaseUrl(){
 const file=process.env.DATABASE_URL_FILE;
 if(!file||file!=='/run/ailab-db-url')throw Error('AILAB_DATABASE_NOT_CONFIGURED');
 const url=readFileSync(file,'utf8').trim();
 if(!/^postgresql:\/\/ailab_u_[a-f0-9]{32}:[a-f0-9]{64}@db:5432\/ailab_d_[a-f0-9]{32}$/.test(url))throw Error('AILAB_DATABASE_URL_INVALID');
 return url;
}
export function dataDirectory(){
 if(process.env.APP_DATA_DIR!=='/data'||!isAbsolute(process.env.APP_DATA_DIR))throw Error('AILAB_STORAGE_NOT_CONFIGURED');
 return '/data';
}
