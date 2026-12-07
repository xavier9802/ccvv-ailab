// V3 signed, bounded persistent storage profile; does not authorize arbitrary mounts.
export function storageSchema(x){
 if(!x||typeof x!=='object'||Array.isArray(x)||Object.keys(x).sort().join(',')!=='cache,quotaMiB'||!Number.isSafeInteger(x.quotaMiB)||x.quotaMiB<64||x.quotaMiB>1024||typeof x.cache!=='boolean')throw Error('APP_STORAGE_SCHEMA_INVALID');
 return {quotaMiB:x.quotaMiB,cache:x.cache};
}
