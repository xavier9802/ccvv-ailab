import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {LocalMockProvider} from '../packages/providers/local-mock.mjs';
import {LocalEngine} from '../services/deployment-worker/local-engine.mjs';
const dir=mkdtempSync(join(tmpdir(),'next-platform-'));const p=new LocalMockProvider(join(dir,'provider.json'));const e=new LocalEngine(join(dir,'jobs.json'),p);
try{console.log('LOCAL MOCK ONLY — no CloudBase API calls');for(const [n,operation] of ['install','disable','enable','uninstall','install'].entries()){const j=e.submit({instanceId:'notes',operation,key:`demo-${n}`}); e.run(j.id); const i=e.snapshot().instances.notes;console.log(JSON.stringify({operation,job:e.snapshot().jobs[j.id].status,observed:i.observed,dataset:i.dataset}));}}finally{rmSync(dir,{recursive:true,force:true});}
