// Conservative automated evidence gate. It is not legal clearance or a code audit.
// Non-default terms require a dated, exact independent review in the control repo.
import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {resolve} from 'node:path';
const allowed=new Set(['MIT','ISC','BSD-2-Clause','BSD-3-Clause','Apache-2.0','0BSD','CC0-1.0','Unlicense','Python-2.0']);
const exact=(x,k)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).sort().join(',')===k;
export function validateLicenseReviews(reviews,{fixture=false}={}){
 if(!Array.isArray(reviews)||reviews.length>500)throw Error('FACTORY_LICENSE_POLICY_INVALID');
 const reviewKeys=new Set();
 for(const r of reviews){
  if(!exact(r,'appId,evidence,expires,license,name,reason,reviewer,scope,version')||!['private-first-party',...(fixture?['fixture-only']:[])].includes(r.scope)||!['appId','evidence','license','name','reason','reviewer','version'].every(k=>typeof r[k]==='string'&&r[k].trim()&&r[k].length<=2000)||!/^\d{4}-\d{2}-\d{2}$/.test(r.expires)||!Number.isFinite(Date.parse(r.expires)))throw Error('FACTORY_LICENSE_POLICY_INVALID');
  const k=JSON.stringify([r.appId,r.name,r.version,r.license]);if(reviewKeys.has(k))throw Error('FACTORY_LICENSE_POLICY_DUPLICATE');reviewKeys.add(k);
 }
 return reviews;
}
export function checkSbom(doc,{appId='',reviews=[],now=new Date(),fixture=false}={}){
 if(!/^SPDX-2\.[23]$/.test(doc?.spdxVersion??'')||!Array.isArray(doc.packages)||!doc.packages.length||doc.packages.length>12000)throw Error('FACTORY_SBOM_INVALID');
 validateLicenseReviews(reviews,{fixture});
 const roots=new Set([...(doc.documentDescribes??[]),...(doc.relationships??[]).filter(r=>r.relationshipType==='DESCRIBES'&&r.spdxElementId==='SPDXRef-DOCUMENT').map(r=>r.relatedSpdxElement)]);
 if(roots.size!==1||!doc.packages.some(p=>roots.has(p.SPDXID)))throw Error('FACTORY_SBOM_ROOT_REQUIRED');
 const seen=new Set(),reviewed=[],blocked=[];
 for(const p of doc.packages){
  if(typeof p.SPDXID!=='string'||seen.has(p.SPDXID)||typeof p.name!=='string'||!p.name||typeof p.versionInfo!=='string'||!p.versionInfo)throw Error('FACTORY_SBOM_PACKAGE_INVALID');seen.add(p.SPDXID);
  if(roots.has(p.SPDXID))continue;
  if(allowed.has(p.licenseDeclared))continue;
  const r=reviews.find(x=>x.appId===appId&&x.name===p.name&&x.version===p.versionInfo&&x.license===p.licenseDeclared&&Date.parse(x.expires+'T23:59:59Z')>=now.getTime());
  if(r&&!['NONE','NOASSERTION','UNLICENSED'].includes(p.licenseDeclared))reviewed.push({name:p.name,version:p.versionInfo,license:p.licenseDeclared,scope:r.scope});else blocked.push(p.name+'@'+p.versionInfo+' ['+String(p.licenseDeclared)+']');
 }
 if(blocked.length)throw Error('FACTORY_LICENSE_REVIEW_REQUIRED:'+blocked.slice(0,30).join('; '));
 return {status:'PASS_DECLARED_LICENSE_POLICY_ONLY',packages:doc.packages.length,reviewed};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 const [sbom,appId,reviewFile,...rest]=process.argv.slice(2);
 if(!sbom||rest.length||!!appId!==!!reviewFile)throw Error('USAGE: app-factory-license SBOM [APP_ID TRUSTED_REVIEWS]');
 console.log(JSON.stringify(checkSbom(JSON.parse(await readFile(sbom,'utf8')),reviewFile?{appId,reviews:JSON.parse(await readFile(reviewFile,'utf8'))}:{})));
}
