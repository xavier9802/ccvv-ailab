// Run against the OLD authorized CloudBase environment, with writes paused.
import {writeFile} from 'node:fs/promises';
import {digest} from '../../../packages/contracts/selfhost.mjs';
const env=process.env.CLOUDBASE_ENV_ID,file=process.argv[2];
if(!env||process.env.NP_CONFIRM_EXPORT!==env||!file)throw Error('Usage: CLOUDBASE_ENV_ID=... NP_CONFIRM_EXPORT=... node apps/platform-web/scripts/export-cloudbase.mjs private-export.json');
const mod=await import('@cloudbase/node-sdk');const sdk=mod.default??mod,db=sdk.init({env}).database();
const get=async()=>{const r=await db.collection('np_catalog_v1').doc('platform').get();const d=Array.isArray(r.data)?r.data[0]:r.data;if(!d?.catalog)throw Error('CATALOG_NOT_FOUND');return d.catalog;};
const catalog=await get(),audit=[];let last=null;
for(;;){let q=db.collection('np_catalog_audit_v1');if(last!==null)q=q.where({_id:db.command.gt(last)});const r=await q.orderBy('_id','asc').limit(100).get();const rows=r.data??[];if(!rows.length)break;for(const x of rows){const { _id, ...record }=x; if(typeof _id!=='string')throw Error('AUDIT_CURSOR_MISSING');audit.push({...record,id:record.id||_id});}if(audit.length>10000)throw Error('AUDIT_LIMIT_EXCEEDED: use supervised export');const next=rows.at(-1)._id;if(next===last)throw Error('AUDIT_CURSOR_STALLED');last=next;if(rows.length<100)break;}
if(digest(catalog)!==digest(await get()))throw Error('CATALOG_CHANGED_DURING_EXPORT');
const payload={format:'next-platform-cloudbase-catalog-v1',exportedAt:new Date().toISOString(),catalog,audit};await writeFile(file,JSON.stringify(payload),{flag:'wx',mode:0o600});console.log(JSON.stringify({apps:catalog.apps.length,users:catalog.users.length,audit:audit.length,sha256:digest(payload)}));
