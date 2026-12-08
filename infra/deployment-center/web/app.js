'use strict';
const $=id=>document.getElementById(id);
let plan=null,busy=false,serverState=null,refreshing=false,connected=false,refreshTimer=null,revision=0,lastSync=null;
const statusNames={IDLE:'空闲',RUNNING:'执行中',SUCCEEDED:'执行成功',FAILED:'执行失败',ROLLED_BACK:'已自动恢复',NEEDS_ATTENTION:'需要人工处理'};
const steps={QUEUED:'任务排队',PREFLIGHT:'部署预检',PULL:'准备镜像',QUIESCE:'停止服务并进入维护',BACKUP:'备份当前版本',SWITCH:'切换版本',HEALTH:'启动服务与健康检查',RESTORE:'故障恢复',ADOPT_OTA:'同步 OTA 序号'};
function progressView(job){
 if(!job)return {stages:[],index:-1,complete:0,label:'暂无部署任务',indeterminate:false};
 const stages=job.mode==='adopt'?['ADOPT_OTA']:['QUEUED','PREFLIGHT',...(job.mode==='rollback'?[]:['PULL']),'QUIESCE','BACKUP','SWITCH','HEALTH'];
 const index=stages.indexOf(job.step),success=job.status==='SUCCEEDED';
 return {stages,index,complete:success?stages.length:Math.max(0,index),label:steps[job.step]||job.step||'等待阶段信息',indeterminate:job.status==='RUNNING'&&index<0};
}
function duration(job,now=Date.now()/1000){if(!job||!Number.isFinite(job.startedAt))return '—';const end=Number.isFinite(job.finishedAt)?job.finishedAt:now;const s=Math.max(0,Math.floor(end-job.startedAt));return Math.floor(s/60)+' 分 '+s%60+' 秒';}
function renderProgress(){
 const j=serverState?.job,v=progressView(j),status=j?.status||'IDLE';
 $('state').textContent=connected?(statusNames[status]||status):'状态暂不可用';
 $('connection').textContent=connected?'已连接 · '+(lastSync?lastSync.toLocaleTimeString():'—'):'状态连接异常或正在连接 · 保留最后一次状态，自动重试';
 $('connection').dataset.connected=String(connected);
 $('progress-status').textContent=statusNames[status]||status;
 $('progress-target').textContent=j?.target?(j.mode==='rollback'?'回滚至 ':j.mode==='adopt'?'同步版本 ':'目标版本 ')+j.target:'尚未提交任务';
 $('progress-step').textContent=v.label;$('elapsed').textContent=duration(j);
 const bar=$('progress-bar');bar.max=v.stages.length||1;if(v.indeterminate)bar.removeAttribute('value');else bar.value=v.complete;
 $('progress-count').textContent=j?(j.step==='RESTORE'?'故障恢复 · 不计入正常阶段进度':v.index<0&&status!=='SUCCEEDED'?'阶段待确认':v.complete+' / '+v.stages.length+' 阶段已完成'):'等待任务';
 $('progress-error').hidden=!j?.error;$('progress-error').textContent=j?.error?'执行错误：'+j.error:'';
 $('stages').replaceChildren(...v.stages.map((step,i)=>{const li=document.createElement('li');li.textContent=steps[step];li.dataset.state=j.status==='SUCCEEDED'||(v.index>=0&&i<v.index)?'done':i===v.index?(j.status==='RUNNING'?'active':'stopped'):'pending';if(li.dataset.state==='active')li.setAttribute('aria-current','step');return li}));
}
function acceptJob(j){if(!j||typeof j.id!=='string')return;revision++;serverState={...serverState,job:j};renderProgress();controls();}
function message(s){$('message').textContent=s}
function controls(){
 const j=serverState?.job;
 const blocked=!connected||!serverState||j?.status==='RUNNING'||j?.status==='NEEDS_ATTENTION';
 for(const id of ['package','repository','ota','adopt'])$(id).disabled=busy||blocked;
 $('ota').hidden=serverState?.deploymentMode==='direct';$('adopt').hidden=serverState?.deploymentMode!=='direct';
 $('apply').disabled=busy||blocked||!plan;
 $('rollback').disabled=busy||blocked||!serverState?.previous||serverState?.rolledBack===true||serverState?.previous?.runtimeChanged===true;
}
async function api(path,data){
 const options=data===undefined?{}:{method:'POST',headers:{'Content-Type':'application/json','X-AILAB-Deploy':'1'},body:typeof data==='string'?data:JSON.stringify(data)};
 const r=await fetch(path,options);if(r.status===401&&location.protocol==='https:'){location.reload();throw Error('会话已失效')}const result=await r.json();
 if(!r.ok)throw Error(result.error||'REQUEST_FAILED');return result;
}
async function refresh(){
 if(refreshing)return;refreshing=true;clearTimeout(refreshTimer);const requestedRevision=revision;
 const controller=new AbortController(),timeout=setTimeout(()=>controller.abort(),8000);
 try{const r=await fetch('/api/status',{cache:'no-store',signal:controller.signal});if(r.status===401&&location.protocol==='https:'){location.reload();throw Error('会话已失效')}if(!r.ok)throw Error('STATUS_UNAVAILABLE');const s=await r.json();if(!s||typeof s!=='object'||Array.isArray(s))throw Error('INVALID_STATUS');
 if(requestedRevision!==revision)return;
 serverState=s;connected=true;lastSync=new Date();$('version').textContent=s.version||'—';$('sequence').textContent=s.sequence??'—';$('history').textContent=JSON.stringify({mode:s.deploymentMode||'ota',commit:s.directCommit||null,job:s.job||null,history:s.history||[]},null,2)}
 catch(e){if(requestedRevision===revision)connected=false}
 finally{clearTimeout(timeout);refreshing=false;renderProgress();controls();refreshTimer=setTimeout(refresh,!connected||serverState?.job?.status==='RUNNING'||busy?2000:5000)}
}
async function perform(fn){if(busy)return;busy=true;controls();try{await fn()}catch(e){message(e.message)}finally{busy=false;await refresh();controls()}}
function resetPlan(){plan=null;$('plan').textContent='正在校验版本…';$('details').hidden=true;controls()}
async function check(path,data){
 resetPlan();let p;if(data instanceof ArrayBuffer){const r=await fetch(path,{method:'POST',headers:{'Content-Type':'application/zip','X-AILAB-Deploy':'1'},body:data});if(r.status===401&&location.protocol==='https:'){location.reload();throw Error('会话已失效')}p=await r.json();if(!r.ok)throw Error(p.error||'REQUEST_FAILED')}else{p=await api(path,data)};
 if(!p.release||typeof p.digest!=='string')throw Error('INVALID_PLAN');
 plan=p;$('plan').textContent='目标版本 '+p.release.version+' · 已通过来源认证及服务器预检';
 $('details').textContent=JSON.stringify({mode:p.mode||'ota',sourceCommit:p.sourceCommit||null,baseline:p.baseline||null,...p.release},null,2);$('details').hidden=false;message('请核对目标版本后确认部署。');
}
$('package').onclick=()=>perform(async()=>{const f=$('file').files[0];if(!f||f.size>240*1024)throw Error('请选择不超过 240 KiB 的部署 ZIP 或签名 JSON');if(f.name.toLowerCase().endsWith('.zip'))await check('/api/check/zip',await f.arrayBuffer());else await check('/api/check/package',await f.text())});
$('repository').onclick=()=>perform(()=>check('/api/check/repository',{commit:$('commit').value.trim()||'main'}));
$('ota').onclick=()=>perform(()=>check('/api/check/ota',{}));
$('adopt').onclick=()=>perform(()=>check('/api/check/adopt',{}));
$('apply').onclick=()=>perform(async()=>{if(!plan)return;if(!confirm(plan.mode==='adopt'?'确认同步当前运行版本的 OTA 序号？不会重启服务。':'确认部署 '+plan.release.version+'？服务可能短暂中断。'))return;acceptJob(await api('/api/apply',{digest:plan.digest}));plan=null;$('plan').textContent='部署任务已提交，正在执行。';message('由独立 Updater 执行备份、镜像切换及健康检查。')});
$('rollback').onclick=()=>perform(async()=>{if(!confirm('确认回滚上一版本？仅程序回滚，不回退业务数据库。'))return;acceptJob(await api('/api/rollback',{}));plan=null;message('回滚任务已提交。')});
api('/api/access').then(r=>{$('logout').hidden=r.error!=='PUBLIC_PASSWORD_SESSION_V1'}).catch(()=>{});$('logout').onclick=()=>perform(async()=>{await api('/api/logout',{});location.replace('/')});$('refresh').onclick=refresh;controls();renderProgress();refresh();
