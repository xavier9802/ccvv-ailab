'use client';
import {useCallback,useEffect,useState,type FormEvent} from 'react';

type Run={id:number;runNumber:number;status:string;conclusion:string|null;createdAt:string;updatedAt:string;url:string;actor?:string;headSha:string};
type ReleaseEntry={channel:string;version:string;sequence:number;fromSequence:number;issuedAt:number;expiresAt:number;keyId:string;payloadSha256:string;archivePath:string;notes:string;components:Record<string,string>};
type FeedChannel={latest:ReleaseEntry|null;releaseCount:number};
type State={configured:boolean;appConfigured?:boolean;signerConfigured?:boolean;signerHealthy?:boolean;keyId?:string|null;workflowUrl?:string;runs:Run[];feedHealthy?:boolean;feedUrl?:string;feedUpdatedAt?:number|null;feedChannels?:Record<string,FeedChannel>;feedReleases?:ReleaseEntry[]};
const feedLink=(base:string,path:string)=>/^(?:[a-z0-9_-]+\\/)*[a-z0-9_-]+\\.[a-z0-9]+$/i.test(path)&&!path.split('/').includes('..')?base+path:undefined;
const statusLabel:Record<string,string>={queued:'排队中',in_progress:'执行中',completed:'已结束',success:'成功',failure:'失败',cancelled:'已取消',skipped:'已跳过',action_required:'等待审批',timed_out:'超时'};
const date=(v:string)=>new Date(v).toLocaleString('zh-CN',{hour12:false});

export default function ReleaseCenterPanel(){
 const [state,setState]=useState<State|null>(null);
 const [version,setVersion]=useState('0.4.0-alpha.3');
 const [channel,setChannel]=useState('stable');
 const [releaseStage,setReleaseStage]=useState('alpha');
 const [sourceSequence,setSourceSequence]=useState('3');
 const [notes,setNotes]=useState('应用管理入口与永久删除能力完善；发行中心自动化升级。');
 const [worker,setWorker]=useState(true);
 const [rollbackCompatible,setRollbackCompatible]=useState(false);
 const [busy,setBusy]=useState(false);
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
   setNotice('发行任务已提交。GitHub Actions 将执行构建、审批、签名和发行清单发布。');
   await load();
  }catch(e){setError((e as Error).message);}
  finally{setBusy(false);}
 }
 const validVersion=/^[0-9]+\.[0-9]+\.[0-9]+(?:-[0-9A-Za-z.-]{1,40})?$/.test(version);
 return <section style={{display:'grid',gap:18}}>
  <div className="panel section">
   <div className="sectionhead"><div><span className="eyebrow">RELEASE SYSTEM / V2.0</span><h2>平台发行中心</h2></div><span className="pill">{state?.configured?'发行就绪':state?.signerConfigured&&!state.signerHealthy?'签名服务异常':'待配置'}</span></div>
   <p>从管理后台发起发行。构建与签名分离，签名服务只接受受保护 GitHub Actions 环境的短时 OIDC 身份；私钥不进入构建任务。{state?.keyId&&<>当前信任密钥：<code>{state.keyId}</code></>}</p>
   {error&&<div className="alert error" role="alert">{error}</div>}
   {notice&&<div className="alert success" role="status">{notice}</div>}
   {state&&!state.configured&&<div className="alert warning">{!state.appConfigured?'尚未配置 GitHub App 授权。':!state.signerConfigured?'尚未配置独立签名服务或发行密钥 ID。':'签名服务当前不可用，或其公钥 ID 与平台信任配置不一致。请检查签名服务和网关。'}</div>}
   <form onSubmit={submit}>
    <div className="grid">
     <label>目标版本<input required value={version} onChange={e=>setVersion(e.target.value)} placeholder="例如 0.4.0-alpha.3"/></label>
     <label>更新通道<select value={channel} onChange={e=>setChannel(e.target.value)}><option value="stable">Stable 更新源</option><option value="beta">Beta 更新源</option><option value="nightly">Nightly 更新源</option></select><small>决定客户端从哪个更新源获取版本。现有安装默认使用 stable。</small></label>
     <label>发行阶段<select value={releaseStage} onChange={e=>setReleaseStage(e.target.value)}><option value="alpha">Alpha 内测</option><option value="beta">Beta 公测</option><option value="stable">Stable 正式</option></select><small>决定发行审核门槛；Alpha 可记录明确的 WAIVED 项，不会伪装为 PASS。</small></label>
     <label>适用来源序号<input required type="number" min="0" max="2147483647" value={sourceSequence} onChange={e=>setSourceSequence(e.target.value)}/><small>默认 3；用于生成 from-3.json 升级路径。</small></label>
     <label>构建组件<select value={worker?'core-worker':'core'} onChange={e=>setWorker(e.target.value==='core-worker')}><option value="core-worker">Core + Worker</option><option value="core">仅 Core</option></select></label>
    </div>
    <label>更新说明<textarea required minLength={8} maxLength={8000} rows={4} value={notes} onChange={e=>setNotes(e.target.value)}/></label>
    <label style={{display:'flex',alignItems:'flex-start',gap:9}}><input type="checkbox" checked={rollbackCompatible} onChange={e=>setRollbackCompatible(e.target.checked)}/><span>我确认本次程序版本与现有数据结构兼容，具备程序回滚兼容性。<small>这是发行负责人声明，不代表系统已完成真实回滚测试。</small></span></label>
    <div className="row-actions"><button className="primary" disabled={!state?.configured||busy||!validVersion||!Number.isInteger(Number(sourceSequence))||notes.trim().length<8||!rollbackCompatible}>{busy?'正在提交…':'发起自动发行'}</button>{state?.workflowUrl&&<a className="button secondary" href={state.workflowUrl} target="_blank" rel="noopener noreferrer">查看 GitHub Actions</a>}<button type="button" className="secondary" disabled={busy} onClick={()=>void load()}>刷新记录</button></div>
   </form>
  </div>
  <div className="panel section">
   <div className="sectionhead"><h2>自动发行流程</h2><span className="pill">One-Click Release</span></div>
   <div className="stepgrid">
    {['构建与测试','镜像摘要与 SBOM','环境审批','隔离签名','发行仓库 PR','在线源验证'].map((x,i)=><div key={x}><span>{i+1}</span>{x}</div>)}
   </div>
   <p>Alpha 发行阶段允许明确记录未执行的验收项及豁免原因；Beta / Stable 发行阶段不接受未通过或未执行的发行门禁。更新通道与发行阶段彼此独立。签名服务不会代替实测，也不会把 NOT_RUN 自动改成 PASS。</p>
  </div>
  <div className="panel section">
   <div className="sectionhead"><div><h2>线上发行源</h2><small>来自公开发行中心的实时索引，不以本地缓存代替线上状态。</small></div>{state?.feedUrl&&<a href={state.feedUrl} target="_blank" rel="noopener noreferrer">打开公开发行中心 ↗</a>}</div>
   {!state?.feedHealthy?<div className="alert warning">暂时无法读取公开发行索引。请检查 GitHub Pages 部署状态及 NP_RELEASE_FEED_BASE_URL；发行任务不会在在线发行源不可用时提交。</div>:<>
    <div className="grid">
     {(['stable','beta','nightly'] as const).map(channel=>{const info=state.feedChannels?.[channel];const latest=info?.latest;return <div key={channel} className="panel section" style={{margin:0,padding:16}}>
      <div className="sectionhead"><b>{channel.toUpperCase()}</b><span className="pill">{latest?'已发布':'暂无版本'}</span></div>
      <h3 style={{margin:'12px 0 4px'}}>{latest?.version||'—'}</h3>
      <small className="muted">{latest?'发行序号 #'+latest.sequence+' · 来源 from-'+latest.fromSequence:'尚无发行记录'}</small>
      <p className="muted" style={{marginTop:8}}>历史版本：{info?.releaseCount??0}</p>
      {latest&&<a href={feedLink(state.feedUrl||'',latest.archivePath)} target="_blank" rel="noopener noreferrer">查看签名清单</a>}
     </div>;})}
    </div>
    <div className="sectionhead" style={{marginTop:22}}><b>最近公开发行</b><small className="muted">索引更新时间：{state.feedUpdatedAt?date(new Date(state.feedUpdatedAt*1000).toISOString()):'—'}</small></div>
    {state.feedReleases?.length?<div className="table-scroll"><table><thead><tr><th>版本</th><th>通道</th><th>序号</th><th>签发时间</th><th>清单</th></tr></thead><tbody>{state.feedReleases.map(item=><tr key={item.channel+'-'+item.sequence}><td><b>{item.version}</b><small>{item.notes}</small></td><td>{item.channel.toUpperCase()}</td><td>#{item.sequence}<small>from-{item.fromSequence}</small></td><td>{date(new Date(item.issuedAt*1000).toISOString())}</td><td><a href={feedLink(state.feedUrl||'',item.archivePath)} target="_blank" rel="noopener noreferrer">查看 JSON</a></td></tr>)}</tbody></table></div>:<div className="empty"><p>暂无公开发行历史。</p></div>}
   </>}
  </div>
  <div className="panel section">
   <div className="sectionhead"><h2>最近发行任务</h2><span className="muted">最近 10 次</span></div>
   {state?.runs?.length?<div className="table-scroll"><table><thead><tr><th>运行</th><th>状态</th><th>发起人</th><th>时间</th><th>记录</th></tr></thead><tbody>{state.runs.map(run=><tr key={run.id}><td>#{run.runNumber}<small>{run.headSha.slice(0,10)}</small></td><td><b>{statusLabel[run.status]||run.status}</b>{run.conclusion&&<small>{statusLabel[run.conclusion]||run.conclusion}</small>}</td><td>{run.actor||'—'}</td><td>{date(run.createdAt)}</td><td><a href={run.url} target="_blank" rel="noopener noreferrer">查看详情</a></td></tr>)}</tbody></table></div>:<div className="empty"><h3>暂无发行任务</h3><p>发起首次发行后，这里会显示构建、审批和发布状态。</p></div>}
  </div>
 </section>;
}
