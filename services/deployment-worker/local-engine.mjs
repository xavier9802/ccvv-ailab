import { randomUUID, createHash } from 'node:crypto';
import { fileStore } from '../../packages/providers/local-mock.mjs';
import { operations, desiredFor, terminal } from '../../packages/contracts/state.mjs';
const hash = x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const clock = ()=>new Date().toISOString();
// Intentionally only single-process and LocalMockProvider. No cloud mutations.
export class LocalEngine {
  constructor(path, provider) {
    if(provider.mode!=='LOCAL_MOCK') throw new Error('POC_MOCK_ONLY');
    this.store=fileStore(path,{instances:{},jobs:{},keys:{},audit:[]}); this.provider=provider;
  }
  snapshot(){return this.store.read();}
  submit({instanceId,operation,key}) {
    if(typeof instanceId!=='string'||!/^[a-z0-9-]{1,64}$/.test(instanceId)||!operations.includes(operation)||typeof key!=='string'||!/^[a-zA-Z0-9-]{1,128}$/.test(key)||['constructor','prototype','__proto__'].includes(instanceId)||['constructor','prototype','__proto__'].includes(key)) throw new Error('INVALID_REQUEST');
    const s=this.snapshot(), digest=hash({instanceId,operation});
    if(Object.hasOwn(s.keys,key)){const j=s.jobs[s.keys[key]]; if(j.requestHash!==digest) throw new Error('IDEMPOTENCY_CONFLICT'); return j;}
    if(Object.values(s.jobs).some(j=>j.instanceId===instanceId&&j.status==='NEEDS_ATTENTION')) throw new Error('RECONCILIATION_REQUIRED');
    if(Object.values(s.jobs).some(j=>j.instanceId===instanceId&&!terminal.has(j.status))) throw new Error('INSTANCE_BUSY');
    const i=s.instances[instanceId];
    if(operation==='install' && i && i.observed!=='ABSENT') throw new Error('ALREADY_INSTALLED');
    if(operation!=='install'&&(!i||i.observed==='ABSENT')) throw new Error('NOT_INSTALLED');
    const j={id:randomUUID(),instanceId,operation,requestHash:digest,status:'QUEUED',step:'INTENT',attempt:0,createdAt:clock()};
    s.instances[instanceId]={...(i??{id:instanceId,observed:'UNKNOWN',dataset:null}),desired:desiredFor[operation]};
    s.jobs[j.id]=j;s.keys[key]=j.id;s.audit.push({jobId:j.id,event:'SUBMITTED',at:clock()});this.store.write(s);return j;
  }
  tick(jobId,{crashAfterEffect=false}={}) {
    const s=this.snapshot(),j=s.jobs[jobId]; if(!j)throw new Error('JOB_NOT_FOUND'); if(terminal.has(j.status))return j;
    const i=s.instances[j.instanceId];
    if(j.step==='INTENT') {j.status='RUNNING';j.step='RECONCILE';j.attempt++;this.store.write(s);return j;}
    // Query actual provider state before effect; provider persists separately.
    const current=this.provider.inspect(i.id);
    const satisfied = j.operation==='uninstall' ? !current?.exists : current?.exists&&current.access===(j.operation!=='disable');
    let result;
    try { result=satisfied?current:this.provider.ensure(i.id,j.operation); } catch(e) { j.status='NEEDS_ATTENTION';j.error='MOCK_PROVIDER_ERROR';i.observed='UNKNOWN';s.audit.push({jobId,event:'NEEDS_ATTENTION',at:clock()});this.store.write(s);return j; }
    if(crashAfterEffect) throw new Error('SIMULATED_PROCESS_INTERRUPTION');
    i.dataset=result?.dataset??i.dataset;i.serviceRef=result?.ref??i.serviceRef??null;i.observed=!result?.exists?'ABSENT':result.access?'READY':'DISABLED';i.observedAt=clock();
    j.status='SUCCEEDED';j.step='DONE';s.audit.push({jobId,event:'SUCCEEDED',at:clock()});this.store.write(s);return j;
  }
  run(id){let j=this.tick(id);while(!terminal.has(j.status))j=this.tick(id);return j;}
}
