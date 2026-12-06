import {readFile,stat} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {connectPostgres} from '../../apps/platform-web/lib/postgres-store.mjs';
import {prepareMigration} from './migration-data.mjs';
import {digest} from '../../packages/contracts/selfhost.mjs';
const [mode,file,confirmation]=process.argv.slice(2);
if(!['dry-run','import'].includes(mode)||!file){console.log('Usage: migrate.mjs dry-run /migration/export.json | import /migration/export.json SHA256_FROM_DRY_RUN');process.exit(mode==='--help'?0:1);}
if(!(await stat(file)).isFile()||(await stat(file)).size>20*1024*1024)throw Error('EXPORT_FILE_LIMIT');const doc=JSON.parse(await readFile(file,'utf8')),prepared=prepareMigration(doc),sha=digest(doc);console.log(JSON.stringify({...prepared.summary,sha256:sha}));if(mode==='dry-run')process.exit(0);if(confirmation!==sha)throw Error('IMPORT_DIGEST_CONFIRMATION_REQUIRED');
const sql=await connectPostgres();try{await sql.begin(async tx=>{const [row]=await tx`SELECT catalog FROM np_catalog WHERE id=1 FOR UPDATE`;const [existing]=await tx`SELECT count(*)::int AS n FROM np_catalog_audit`;const c=row?.catalog;if(!c||c.apps.length||c.users.length||Object.keys(c.attempts??{}).length||(c.jobs??[]).length||existing.n)throw Error('DESTINATION_NOT_EMPTY');await tx`UPDATE np_catalog SET catalog=${tx.json(prepared.state)},updated_at=now() WHERE id=1`;const events=[...prepared.audit,{id:randomUUID(),actor:'migration-operator',action:'cloudbase-import',target:'platform',createdAt:new Date().toISOString()}];for(const e of events)await tx`INSERT INTO np_catalog_audit (id,created_at,event) VALUES (${e.id},${e.createdAt},${tx.json(e)})`;});console.log('IMPORT_COMMITTED');}finally{await sql.end({timeout:5});}
