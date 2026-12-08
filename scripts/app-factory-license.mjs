// Conservative automated evidence gate. It is not legal clearance or a code audit.
import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {resolve} from 'node:path';
const allowed=new Set(['MIT','ISC','BSD-2-Clause','BSD-3-Clause','Apache-2.0','0BSD','CC0-1.0','Unlicense','Python-2.0']);
export function checkSbom(doc){
 if(!/^SPDX-2\.[23]$/.test(doc?.spdxVersion??'')||!Array.isArray(doc.packages)||!doc.packages.length||doc.packages.length>12000)throw Error('FACTORY_SBOM_INVALID');
 const roots=new Set([...(doc.documentDescribes??[]),...(doc.relationships??[]).filter(r=>r.relationshipType==='DESCRIBES'&&r.spdxElementId==='SPDXRef-DOCUMENT').map(r=>r.relatedSpdxElement)]);
 if(roots.size!==1||!doc.packages.some(p=>roots.has(p.SPDXID)))throw Error('FACTORY_SBOM_ROOT_REQUIRED');
 const seen=new Set();
 for(const p of doc.packages){
  if(typeof p.SPDXID!=='string'||seen.has(p.SPDXID)||!p.name||!p.versionInfo)throw Error('FACTORY_SBOM_PACKAGE_INVALID');seen.add(p.SPDXID);
  if(roots.has(p.SPDXID))continue; // private app ownership handled by explicit repository grant
  if(!allowed.has(p.licenseDeclared))throw Error('FACTORY_LICENSE_REVIEW_REQUIRED:'+p.name);
 }
 return {status:'PASS_ALLOWLIST_ONLY',packages:doc.packages.length};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){console.log(JSON.stringify(checkSbom(JSON.parse(await readFile(process.argv[2],'utf8')))))}
