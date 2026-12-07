// Signed additive PostgreSQL schema operations. No package-supplied SQL.
const ident=/^[a-z][a-z0-9_]{0,47}$/;
const types=new Set(['text','integer','bigint','boolean','timestamptz','jsonb','uuid','bytea','numeric']);
const fail=()=>{throw Error('APP_DB_SCHEMA_INVALID')};
function name(x){if(typeof x!=='string'||!ident.test(x)||x.startsWith('ailab_')||x.startsWith('pg_'))fail();return x;}
function exact(x,keys){if(!x||typeof x!=='object'||Array.isArray(x)||Object.keys(x).sort().join(',')!==keys)fail();}
function column(x){exact(x,'name,nullable,type');if(!types.has(x.type)||typeof x.nullable!=='boolean')fail();return {name:name(x.name),type:x.type,nullable:x.nullable};}
export function databaseSchema(input){
 if(!input||typeof input!=='object'||Array.isArray(input)||!['migrations','dataVersion,migrations'].includes(Object.keys(input).sort().join(','))||(Object.hasOwn(input,'dataVersion')&&(typeof input.dataVersion!=='string'||!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,47}$/.test(input.dataVersion))))fail();
 if(!Array.isArray(input.migrations)||!input.migrations.length||input.migrations.length>64)fail();
 let operations=0;
 return {...(input.dataVersion===undefined?{}:{dataVersion:input.dataVersion}),migrations:input.migrations.map((m,i)=>{
  exact(m,'operations,revision');if(m.revision!==i+1||!Array.isArray(m.operations)||!m.operations.length||m.operations.length>32)fail();
  operations+=m.operations.length;if(operations>256)fail();
  return {revision:m.revision,operations:m.operations.map(o=>{
   if(o?.kind==='createTable'){
    exact(o,'columns,kind,primaryKey,table');const table=name(o.table);
    if(!Array.isArray(o.columns)||!o.columns.length||o.columns.length>32)fail();
    const columns=o.columns.map(column);const keys=new Set(columns.map(c=>c.name));
    if(keys.size!==columns.length||typeof o.primaryKey!=='string'||!columns.some(c=>c.name===o.primaryKey&&!c.nullable))fail();
    return {kind:o.kind,table,columns,primaryKey:o.primaryKey};
   }
   if(o?.kind==='addColumn'){
    exact(o,'column,kind,table');const c=column(o.column);if(!c.nullable)fail();
    return {kind:o.kind,table:name(o.table),column:c};
   }
   fail();
  })};
 })};
}
export function migrationStatements(m){
 const {migrations}=databaseSchema({migrations:[{...m,revision:1}]});
 const q=x=>'"'+x+'"',t=x=>'public.'+q(x),c=x=>q(x.name)+' '+x.type+(x.nullable?'':' NOT NULL');
 return migrations[0].operations.map(o=>o.kind==='createTable'?
  'CREATE TABLE '+t(o.table)+' ('+o.columns.map(c).join(', ')+', PRIMARY KEY ('+q(o.primaryKey)+'))':
  'ALTER TABLE '+t(o.table)+' ADD COLUMN '+c(o.column));
}
