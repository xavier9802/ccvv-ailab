// V3 signed, bounded persistent storage profile; does not authorize arbitrary mounts.
export function storageSchema(x){
 if(!x||typeof x!=='object'||Array.isArray(x)||!['cache,quotaMiB','cache,dataVersion,quotaMiB'].includes(Object.keys(x).sort().join(','))||!Number.isSafeInteger(x.quotaMiB)||x.quotaMiB<64||x.quotaMiB>1024||typeof x.cache!=='boolean'||(Object.hasOwn(x,'dataVersion')&&(typeof x.dataVersion!=='string'||!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,47}$/.test(x.dataVersion))))throw Error('APP_STORAGE_SCHEMA_INVALID');
 return {quotaMiB:x.quotaMiB,cache:x.cache,...(x.dataVersion===undefined?{}:{dataVersion:x.dataVersion})};
}
