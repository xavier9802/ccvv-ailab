'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
function setup(){
 const nodes=new Map(),element=()=>({dataset:{},replaceChildren(){},removeAttribute(){},setAttribute(){}});
 const context=vm.createContext({document:{getElementById(id){if(!nodes.has(id))nodes.set(id,element());return nodes.get(id)},createElement:element},fetch:()=>new Promise(()=>{}),AbortController,Date,setTimeout:()=>0,clearTimeout(){},location:{protocol:'http:'}});
 vm.runInContext(fs.readFileSync(path.join(__dirname,'app.js'),'utf8'),context);return context;
}
test('running stages are server-derived, never complete before health succeeds',()=>{const c=setup();assert.equal(vm.runInContext("progressView({status:'RUNNING',step:'HEALTH'}).complete",c),6);assert.equal(vm.runInContext("progressView({status:'SUCCEEDED',step:'HEALTH'}).complete",c),7)});
test('rollback skips pulls; adoption is a separate stage',()=>{const c=setup();assert.equal(vm.runInContext("progressView({mode:'rollback',step:'BACKUP',status:'RUNNING'}).stages.includes('PULL')",c),false);assert.equal(vm.runInContext("progressView({mode:'adopt',step:'ADOPT_OTA',status:'SUCCEEDED'}).complete",c),1)});
test('restore does not report success; unknown active step is indeterminate',()=>{const c=setup();assert.equal(vm.runInContext("progressView({step:'RESTORE',status:'RUNNING'}).indeterminate",c),true);assert.equal(vm.runInContext("progressView({step:'RESTORE',status:'ROLLED_BACK'}).complete",c),0)});
test('elapsed uses durable finished time and clamps skew',()=>{const c=setup();assert.equal(vm.runInContext("duration({startedAt:10,finishedAt:80},1000)",c),'1 分 10 秒');assert.equal(vm.runInContext("duration({startedAt:100},90)",c),'0 分 0 秒')});
test('stale connection disables deployment actions without clearing the snapshot',()=>{const c=setup();assert.equal(vm.runInContext("serverState={job:{status:'SUCCEEDED'},previous:{}};plan={};connected=false;controls();$('apply').disabled && $('rollback').disabled && serverState.job.status==='SUCCEEDED'",c),true)});
