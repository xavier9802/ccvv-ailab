import { readFileSync, writeFileSync, renameSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { randomUUID } from 'node:crypto';
// Single process PoC persistence, NOT a production transactional store.
export function fileStore(path, initial) {
  function read() { try { return JSON.parse(readFileSync(path,'utf8')); } catch(e) { if(e.code==='ENOENT') return structuredClone(initial); throw e; } }
  function write(value) { mkdirSync(dirname(path),{recursive:true}); const tmp=path+'.'+randomUUID()+'.tmp'; writeFileSync(tmp,JSON.stringify(value,null,2),{mode:0o600}); renameSync(tmp,path); }
  return { read, write };
}
export class LocalMockProvider {
  constructor(path) { this.store=fileStore(path,{resources:{},effects:[]}); this.mode='LOCAL_MOCK'; }
  inspect(id) { return this.store.read().resources[id] ?? null; }
  ensure(id, operation) {
    const s=this.store.read(); const current=s.resources[id];
    if (operation==='install') {
      if(current?.exists && current.access) return current;
      s.resources[id]={ exists:true, access:true, dataset:current?.dataset??randomUUID(), ref:current?.ref??`mock-${id}` };
    } else if(operation==='uninstall') {
      if(!current?.exists) return current??null;
      s.resources[id]={...current,exists:false,access:false};
    } else {
      if(!current?.exists) throw new Error('RESOURCE_ABSENT');
      const access=operation==='enable'; if(current.access===access) return current;
      s.resources[id]={...current,access};
    }
    s.effects.push({id,operation}); this.store.write(s); return s.resources[id];
  }
}
