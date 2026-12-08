// Auto-sign policy: trusted control repo, not business repository configuration.
// This authorizes first-party repositories, not arbitrary uploaded source.
import {validateFactoryManifest,approvedRuntime} from './app-factory.mjs';
const fail=c=>{throw Error(c)};
const repo=/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const sha=/^[a-f0-9]{40}$/;
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const semver=/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const id=/^[a-z][a-z0-9-]*(\.[a-z][a-z0-9-]*){2,}$/;
const slug=/^[a-z][a-z0-9-]{1,39}$/;
const key=/^[A-Za-z0-9_-]{1,64}$/;
const exact=(o,fields)=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).sort().join(',')===fields;
const bools=['allowConfiguration','allowDatabase','allowDbSchema','allowStatefulUpgrade','allowStorage'];
export function releaseRequest(r){
 if(!exact(r,'appId,commit,requestId,repository,version')||!repo.test(r.repository??'')||!sha.test(r.commit??'')||!uuid.test(r.requestId??'')||!id.test(r.appId??'')||r.appId.length>100||!semver.test(r.version??'')||r.version.length>32)fail('FACTORY_RELEASE_REQUEST_INVALID');
 return r;
}
export function autoGrant(policy,request){
 const r=releaseRequest(request);
 if(!exact(policy,'format,grants')||policy.format!==1||!Array.isArray(policy.grants)||policy.grants.length>60)fail('FACTORY_AUTO_POLICY_INVALID');
 const ids=new Set(),slugs=new Set();
 for(const g of policy.grants){
  if(!exact(g,'appId,capabilities,keyId,repository,repositoryId,slug')||!id.test(g.appId??'')||g.appId.length>100||!repo.test(g.repository??'')||!Number.isSafeInteger(g.repositoryId)||g.repositoryId<1||!slug.test(g.slug??'')||!key.test(g.keyId??'')||!exact(g.capabilities,bools.join(','))||bools.some(k=>typeof g.capabilities[k]!=='boolean')||ids.has(g.appId)||slugs.has(g.slug))fail('FACTORY_AUTO_POLICY_INVALID');
  ids.add(g.appId);slugs.add(g.slug);
 }
 const g=policy.grants.find(g=>g.appId===r.appId&&g.repository===r.repository);
 if(!g)fail('FACTORY_AUTO_NOT_AUTHORIZED');
 return g;
}
export function bindSource(request,grant,source){
 if(source?.id!==grant.repositoryId||source?.full_name!==grant.repository||source?.default_branch!=='main'||source?.commit!==request.commit)fail('FACTORY_SOURCE_IDENTITY');
}
export function bindManifest(request,grant,manifest,trust){
 validateFactoryManifest(manifest);
 if(manifest.kind!=='native'||manifest.id!==request.appId||manifest.version!==request.version||manifest.slug!==grant.slug||manifest.runtimeDigest!==approvedRuntime(trust))fail('FACTORY_AUTO_MANIFEST_BINDING');
 const p=(trust.keys??[]).filter(k=>k.id===grant.keyId);
 if(p.length!==1||!p[0].appIds?.includes(manifest.id))fail('FACTORY_AUTO_PUBLISHER');
 const needs={allowConfiguration:!!manifest.configuration,allowDatabase:!!manifest.database,allowDbSchema:!!manifest.dbSchema,allowStatefulUpgrade:!!(manifest.storage?.dataVersion||manifest.dbSchema?.dataVersion),allowStorage:!!manifest.storage};
 for(const k of bools)if(needs[k]&&(!grant.capabilities[k]||p[0][k]!==true))fail('FACTORY_AUTO_CAPABILITY_DENIED');
 return {tag:'app-'+grant.slug+'-v'+request.version,keyId:grant.keyId};
}
