import {test} from 'node:test';import assert from 'node:assert/strict';
import {rotateRuntimeConfiguration} from '../../services/selfhost-worker/app-config-rotation.mjs';
const s={configuration:[{name:'APP_MODE',required:true,secret:false}]};
test('config rotation restarts and commits only after health',async()=>{
 const events=[];const r=await rotateRuntimeConfiguration(s,{APP_MODE:'new'},'RUNNING',{ctx:{},verify:async()=>events.push('verify'),execute:async(_,op)=>events.push(op),rotate:async()=>{events.push('rotate');return {commit:async()=>events.push('commit'),rollback:async()=>events.push('rollback')}}});
 assert.equal(r.restored,false);assert.deepEqual(events,['verify','stop','rotate','start','commit']);
});
test('failed configuration health rolls back before restarting',async()=>{
 const events=[];let starts=0;
 const r=await rotateRuntimeConfiguration(s,{APP_MODE:'new'},'RUNNING',{ctx:{},verify:async()=>{},execute:async(_,op)=>{events.push(op);if(op==='start'&&starts++===0)throw Error('HEALTH_FAIL');},rotate:async()=>({commit:async()=>events.push('commit'),rollback:async()=>events.push('rollback')})});
 assert.equal(r.restored,true);assert.deepEqual(events,['stop','start','stop','rollback','start']);
});
