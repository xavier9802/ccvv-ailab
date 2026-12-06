import schema from './manifest.schema.mjs';
import {validateRouting} from './routing.mjs';
const own=(o,k)=>Object.hasOwn(o,k);
const CORE=new Set(['np_jobs','np_instances','np_locks','np_audit_logs','np_apps','np_releases','np_configs','np_grants','np_users','np_roles','np_migrations','np_catalog_v1','np_catalog_audit_v1','np_routes']);
const fail=(code,status=400)=>{throw Object.assign(new Error(code),{status});};
const types={object:v=>v!==null&&typeof v==='object'&&!Array.isArray(v),array:Array.isArray,string:v=>typeof v==='string',number:v=>typeof v==='number'&&Number.isFinite(v),integer:Number.isInteger,boolean:v=>typeof v==='boolean'};
// Evaluates all keywords present in the inherited schema; unknown keywords are not used as authorization.
export function validateNode(s,v,path='$'){
 if(s.$ref)return validateNode(s.$ref.split('/').slice(1).reduce((a,b)=>a[b],schema),v,path);
 const err=()=>fail('MANIFEST_INVALID:'+path);
 if(s.type&&!(Array.isArray(s.type)?s.type:[s.type]).some(t=>types[t](v)))err();
 if(own(s,'const')&&v!==s.const)err();if(s.enum&&!s.enum.includes(v))err();
 if(typeof v==='string'&&(v.length<(s.minLength??0)||v.length>(s.maxLength??Infinity)||(s.pattern&&!new RegExp(s.pattern).test(v))))err();
 if(typeof v==='number'&&(v<(s.minimum??-Infinity)||v<=(s.exclusiveMinimum??-Infinity)))err();
 if(Array.isArray(v)){if(v.length<(s.minItems??0)||v.length>(s.maxItems??Infinity)||(s.uniqueItems&&new Set(v.map(x=>JSON.stringify(x))).size!==v.length))err();if(s.items)v.forEach((x,i)=>validateNode(s.items,x,`${path}[${i}]`));}
 if(types.object(v)){const keys=Object.keys(v);if(keys.length>(s.maxProperties??Infinity))err();if(s.required?.some(k=>!own(v,k)))err();for(const k of keys){if(['__proto__','constructor','prototype'].includes(k))err();if(s.propertyNames)validateNode(s.propertyNames,k,path+'.key');if(s.properties&&own(s.properties,k))validateNode(s.properties[k],v[k],path+'.'+k);else if(s.additionalProperties===false)err();else if(types.object(s.additionalProperties))validateNode(s.additionalProperties,v[k],path+'.'+k);}}
 if(s.not){let ok=true;try{validateNode(s.not,v,path);}catch{ok=false;}if(ok)err();}
 for(const x of s.allOf??[]) {let ok=true;try{validateNode(x.if,v,path);}catch{ok=false;}if(ok&&x.then)validateNode(x.then,v,path);}
}
export function manifest(v){if(JSON.stringify(v).length>48000)fail('MANIFEST_TOO_LARGE');validateNode(schema,v);const d=v.deployment.scaling;if(d.minInstances>d.maxInstances)fail('SCALING_RANGE');const db=v.database,l=v.lifecycle;if(v.capabilities.database==='required'&&!db||v.capabilities.database==='none'&&(db||l.migrationPath||l.migrationCompatibility!=='none')||Boolean(l.migrationPath)!==(l.migrationCompatibility!=='none'))fail('DATABASE_DECLARATION_INVALID');if(db?.provider==='cloudbase-nosql'){if(!db.collections.length||new Set(db.collections.map(c=>c.name)).size!==db.collections.length||db.collections.some(c=>CORE.has(c.name)||!c.name.startsWith('np_app_')||!c.indexes.length))fail('COLLECTION_DECLARATION_INVALID');}if(v.routing)validateRouting(v.routing);return v;}
