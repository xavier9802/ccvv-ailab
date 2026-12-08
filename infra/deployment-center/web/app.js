'use strict';
const $=id=>document.getElementById(id);
let plan=null,busy=false,serverState=null,refreshing=false;
function message(s){$('message').textContent=s}
function controls(){
 const j=serverState?.job;
 const blocked=!serverState||j?.status==='RUNNING'||j?.status==='NEEDS_ATTENTION';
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
 if(refreshing)return;refreshing=true;
 try{const s=await api('/api/status');serverState=s;$('version').textContent=s.version||'—';$('sequence').textContent=s.sequence??'—';$('state').textContent=s.job?.status||'IDLE';$('history').textContent=JSON.stringify({mode:s.deploymentMode||'ota',commit:s.directCommit||null,job:s.job||null,history:s.history||[]},null,2)}
 catch(e){serverState=null;$('state').textContent='连接失败';message(e.message)}
 finally{refreshing=false;controls()}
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
$('apply').onclick=()=>perform(async()=>{if(!plan)return;if(!confirm(plan.mode==='adopt'?'确认同步当前运行版本的 OTA 序号？不会重启服务。':'确认部署 '+plan.release.version+'？服务可能短暂中断。'))return;await api('/api/apply',{digest:plan.digest});plan=null;$('plan').textContent='部署任务已提交，正在执行。';message('由独立 Updater 执行备份、镜像切换及健康检查。')});
$('rollback').onclick=()=>perform(async()=>{if(!confirm('确认回滚上一版本？仅程序回滚，不回退业务数据库。'))return;await api('/api/rollback',{});plan=null;message('回滚任务已提交。')});
api('/api/access').then(r=>{$('logout').hidden=r.error!=='PUBLIC_PASSWORD_SESSION_V1'}).catch(()=>{});$('logout').onclick=()=>perform(async()=>{await api('/api/logout',{});location.replace('/')});$('refresh').onclick=refresh;controls();refresh();setInterval(refresh,5000);
