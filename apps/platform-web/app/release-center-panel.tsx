'use client';
import {useCallback,useEffect,useState,type FormEvent} from 'react';

type Run={id:number;runNumber:number;status:string;conclusion:string|null;createdAt:string;updatedAt:string;url:string;actor?:string;headSha:string;workflow?:'build'|'publish'};
type State={configured:boolean;appConfigured?:boolean;publicKeyConfigured?:boolean;keyId?:string|null;buildWorkflowUrl?:string;publishWorkflowUrl?:string;runs:Run[]};
const statusLabel:Record<string,string>={queued:'排队中',in_progress:'执行中',completed:'已结束',success:'成功',failure:'失败',cancelled:'已取消',skipped:'已跳过',action_required:'等待审批',timed_out:'超时'};
const date=(v:string)=>new Date(v).toLocaleString('zh-CN',{hour12:false});

export default function ReleaseCenterPanel(){
 const [state,setState]=useState<State|null>(null);
 const [version,setVersion]=useState('0.4.0-alpha.3');
 const [channel,setChannel]=useState('stable');
 const [releaseStage,setReleaseStage]=useState('alpha');
 const [sourceSequence,setSourceSequence]=useState('3');
 const [notes,setNotes]=useState('完善应用管理能力与发行流程，生成离线签名包。');
 const [worker,setWorker]=useState(true);
 const [rollbackCompatible,setRollbackCompatible]=useState(false);
 const [busy,setBusy]=useState(false);
 const [publishing,setPublishing]=useState(false);
 const [signedFile,setSignedFile]=useState<File|null>(null);
 const [error,setError]=useState('');
 const [notice,setNotice]=useState('');

 const load=useCallback(async()=>{
  try{
   const r=await fetch('/api/releases',{cache:'no-store'}),j=await r.json();
   if(!r.ok)throw Error(j.error||'RELEASE_CONTROL_UNAVAILABLE');
   setState(j);
  }catch(e){setError((e as Error).message);}
 },[]);
 useEffect(()=>{void load();const timer=setInterval(()=>void load(),15000);return()=>clearInterval(timer);},[load]);

 async function submit(e:FormEvent){
  e.preventDefault();setBusy(true);setError('');setNotice('');
  try{
   const r=await fetch('/api/releases',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({version,channel,releaseStage,sourceSequence:Number(sourceSequence),notes,worker,rollbackCompatible})});
   const j=await r.json();if(!r.ok)throw Error(j.error||'RELEASE_DISPATCH_FAILED');
   setNotice('构建任务已提交。完成后请从 GitHub Actions 下载离线签名包，在保管私钥的工作站签名，再上传 signed.json。');
   await load();
  }catch(e){setError((e as Error).message);}
  finally{setBusy(false);}
 }
 async function publish(e:FormEvent){
  e.preventDefault();if(!signedFile)return;
  setPublishing(true);setError('');setNotice('');
  try{
   if(signedFile.size>64*1024)throw Error('签名文件不能超过 64 KB。');
   const form=new FormData();form.append('signed',signedFile);
   const r=await fetch('/api/releases/publish',{method:'POST',body:form});
   const j=await r.json();if(!r.ok)throw Error(j.error||'RELEASE_PUBLISH_DISPATCH_FAILED');
   setNotice('签名已在管理后台通过公钥验证，发布任务已提交。请在发布工作流中完成 release-publishing 环境审批。');
   setSignedFile(null);await load();
  }catch(e){setError((e as Error).message);}
  finally{setPublishing(false);}
 }
 const validVersion=/^[0-9]+\.[0-9]+\.[0-9]+(?:-[0-9A-Za-z.-]{1,40})?$/.test(version);
 return <section style={{display:'grid',gap:18}}>
  <div className="panel section">
   <div className="sectionhead"><div><span className="eyebrow">RELEASE SYSTEM / V2.0</span><h2>平台发行中心</h2></div><span className="pill">{state?.configured?'离线签名模式':'待配置'}</span></div>
   <p>自动构建、测试、生成镜像摘要与 SBOM。Ed25519 私钥始终保留在离线工作站；CI 不接触私钥，服务器只保存用于验签的公钥。</p>
   {error&&<div className="alert error" role="alert">{error}</div>}
   {notice&&<div className="alert success" role="status">{notice}</div>}
   {state&&!state.configured&&<div className="alert warning">{!state.appConfigured?'尚未配置 GitHub App 授权。':!state.publicKeyConfigured?'尚未配置与 Update Agent 信任链一致的 Ed25519 公钥。':'发行配置未就绪，请检查 GitHub App 安装范围、Actions 权限和公钥文件。'}</div>}
   <form onSubmit={submit}>
    <div className="grid">
     <label>目标版本<input required value={version} onChange={e=>setVersion(e.target.value)} placeholder="例如 0.4.0-alpha.3"/></label>
     <label>更新通道<select value={channel} onChange={e=>setChannel(e.target.value)}><option value="stable">Stable 更新源</option><option value="beta">Beta 更新源</option><option value="nightly">Nightly 更新源</option></select><small>决定客户端从哪个更新源获取版本。现有安装默认使用 stable。</small></label>
     <label>发行阶段<select value={releaseStage} onChange={e=>setReleaseStage(e.target.value)}><option value="alpha">Alpha 内测</option><option value="beta">Beta 公测</option><option value="stable">Stable 正式</option></select><small>Alpha 可明确记录未执行门禁为 WAIVED；Beta / Stable 必须全部通过。</small></label>
     <label>适用来源序号<input required type="number" min="0" max="2147483647" value={sourceSequence} onChange={e=>setSourceSequence(e.target.value)}/><small>当前 Stable 现有来源序号为 3；请以安装实例实际状态为准。</small></label>
     <label>构建组件<select value={worker?'core-worker':'core'} onChange={e=>setWorker(e.target.value==='core-worker')}><option value="core-worker">Core + Worker</option><option value="core">仅 Core</option></select></label>
    </div>
    <label>更新说明<textarea required minLength={8} maxLength={8000} rows={4} value={notes} onChange={e=>setNotes(e.target.value)}/></label>
    <label style={{display:'flex',alignItems:'flex-start',gap:9}}><input type="checkbox" checked={rollbackCompatible} onChange={e=>setRollbackCompatible(e.target.checked)}/><span>我确认本次程序版本与现有数据结构兼容，具备程序回滚兼容性。<small>这是发行负责人声明，不代表系统已完成真实回滚测试。</small></span></label>
    <div className="row-actions"><button className="primary" disabled={!state?.configured||busy||!validVersion||!Number.isInteger(Number(sourceSequence))||notes.trim().length<8||!rollbackCompatible}>{busy?'正在提交…':'发起构建并生成离线签名包'}</button>{state?.buildWorkflowUrl&&<a className="button secondary" href={state.buildWorkflowUrl} target="_blank" rel="noopener noreferrer">查看构建工作流</a>}<button type="button" className="secondary" disabled={busy||publishing} onClick={()=>void load()}>刷新记录</button></div>
   </form>
  </div>
  <div className="panel section">
   <div className="sectionhead"><h2>离线签名与发行</h2><span className="pill">Private Key Offline</span></div>
   <ol className="steps">
    <li>在上方发起构建，等待工作流完成。</li>
    <li>进入构建任务，下载 offline-signing-bundle 工件。</li>
    <li>在离线签名工作站运行包内 sign-offline.sh，生成 signed.json。</li>
    <li>在此上传 signed.json；管理后台先用受信公钥验签，再触发公开发行。</li>
    <li>在 GitHub 的 release-publishing 环境完成审批，工作流发布并核对公开 Feed。</li>
   </ol>
   <form onSubmit={publish}>
    <label>上传离线签名文件（仅 signed.json）<input type="file" accept=".json,application/json" onChange={e=>setSignedFile(e.target.files?.[0]||null)}/><small>最大 64 KB。请勿上传私钥、密钥备份或签名工作站目录。</small></label>
    <div className="row-actions"><button className="primary" disabled={!state?.configured||!signedFile||publishing||busy}>{publishing?'正在验证并提交…':'验证签名并发起发行'}</button>{state?.publishWorkflowUrl&&<a className="button secondary" href={state.publishWorkflowUrl} target="_blank" rel="noopener noreferrer">查看发布工作流</a>}</div>
   </form>
  </div>
  <div className="panel section">
   <div className="sectionhead"><h2>发行安全边界</h2><span className="muted">V2.0</span></div>
   <p>私钥不进入 GitHub Secrets、Actions Runner、生产服务器或公开发行仓库。生产服务器只保存 Ed25519 公钥和单独的 GitHub App RSA 凭据。发布工作流重新验签、核对序号与历史归档后，才会创建发行仓库 PR。</p>
  </div>
  <div className="panel section">
   <div className="sectionhead"><h2>最近发行任务</h2><span className="muted">最近 10 次</span></div>
   {state?.runs?.length?<div className="table-scroll"><table><thead><tr><th>类型</th><th>运行</th><th>状态</th><th>发起人</th><th>时间</th><th>记录</th></tr></thead><tbody>{state.runs.map(run=><tr key={run.id}><td>{run.workflow==='publish'?'签名发布':'构建签名包'}</td><td>#{run.runNumber}<small>{run.headSha.slice(0,10)}</small></td><td><b>{statusLabel[run.status]||run.status}</b>{run.conclusion&&<small>{statusLabel[run.conclusion]||run.conclusion}</small>}</td><td>{run.actor||'—'}</td><td>{date(run.createdAt)}</td><td><a href={run.url} target="_blank" rel="noopener noreferrer">查看详情</a></td></tr>)}</tbody></table></div>:<div className="empty"><h3>暂无发行任务</h3><p>发起首次构建后，这里会显示构建、签名与发布状态。</p></div>}
  </div>
 </section>;
}
