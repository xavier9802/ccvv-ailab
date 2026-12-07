'use client';
import {useCallback,useEffect,useState} from 'react';

type Run={id:number;runNumber:number;status:string;conclusion:string|null;createdAt:string;updatedAt:string;url:string;actor?:string;headSha:string;workflow?:'ota'};
type State={configured:boolean;appConfigured?:boolean;publicKeyConfigured?:boolean;keyId?:string|null;releaseMode?:string;deploymentMode?:string;repairMode?:string;buildWorkflowUrl?:string;publishWorkflowUrl?:string;runs:Run[]};
const statusLabel:Record<string,string>={queued:'排队中',in_progress:'执行中',completed:'已结束',success:'成功',failure:'失败',cancelled:'已取消',skipped:'已跳过',action_required:'等待审批',timed_out:'超时'};
const date=(v:string)=>new Date(v).toLocaleString('zh-CN',{hour12:false});

export default function ReleaseCenterPanel(){
 const [state,setState]=useState<State|null>(null);
 const [error,setError]=useState('');
 const [loading,setLoading]=useState(false);
 const load=useCallback(async()=>{
  setLoading(true);
  try{
   const r=await fetch('/api/releases',{cache:'no-store'}),j=await r.json();
   if(!r.ok)throw Error(j.error||'RELEASE_CONTROL_UNAVAILABLE');
   setState(j);setError('');
  }catch(e){setError((e as Error).message);}
  finally{setLoading(false);}
 },[]);
 useEffect(()=>{void load();const timer=setInterval(()=>void load(),30000);return()=>clearInterval(timer);},[load]);
 return <section style={{display:'grid',gap:18}}>
  <div className="panel section">
   <div className="sectionhead">
    <div><span className="eyebrow">OTA ENGINE 3.0 / AUTONOMOUS RELEASE</span><h2>自动发行中心</h2></div>
    <span className="pill">{state?.configured?'自动发行链路':'待配置'}</span>
   </div>
   <p>GPT 完成开发并将代码与发行版本信息合并到私有主分支后，系统自动构建、测试、生成镜像 SBOM、验证七项发行门禁、可信签名并发布更新源。这里不再需要人工下载候选包、离线签名或上传发行文件。</p>
   {error&&<div className="alert error" role="alert">{error}</div>}
   {state&&!state.configured&&<div className="alert warning">{!state.appConfigured?'尚未配置用于读取私有构建记录的 GitHub App。':!state.publicKeyConfigured?'尚未配置与服务器 Update Agent 信任链一致的 Ed25519 公钥。':'自动发行记录读取未就绪，请检查 GitHub App 与公钥配置。'}</div>}
   <div className="grid">
    <div><b>发行模式</b><small>自动构建 · 自动门禁 · 自动签名 · 自动发布</small></div>
    <div><b>生产部署</b><small>自动发现更新，管理员点击一次开始 OTA</small></div>
    <div><b>失败处理</b><small>保留私有诊断证据，交由 GPT 定位、修复并重新提交</small></div>
    <div><b>安全边界</b><small>签名私钥只存在于受保护的独立发行 Environment</small></div>
   </div>
   <div className="row-actions">
    <a className="button secondary" href={state?.buildWorkflowUrl||'https://github.com/xavier9802/ccvv-ailab/actions/workflows/ota-release.yml'} target="_blank" rel="noopener noreferrer">查看私有构建</a>
    <a className="button secondary" href={state?.publishWorkflowUrl||'https://github.com/xavier9802/ccvv-ailab-ota-control/actions/workflows/control-release.yml'} target="_blank" rel="noopener noreferrer">查看自动签名与发布</a>
    <button className="secondary" type="button" onClick={()=>void load()} disabled={loading}>{loading?'正在刷新…':'刷新记录'}</button>
   </div>
  </div>
  <div className="panel section">
   <div className="sectionhead"><h2>自动发行流程</h2><span className="muted">无需人工推包</span></div>
   <div className="stepgrid">
    {['GPT 开发并合并版本变更','私有仓自动构建 Core / Worker','自动测试及七项证据门禁','独立控制仓自动签名和发布','AILAB 后台发现更新并一键部署'].map((step,i)=><div key={step}><span>{i+1}</span>{step}</div>)}
   </div>
   <p className="muted">每次发行只需在同一代码变更中更新根目录版本号及 release/ota-request.json 的版本和更新说明。普通代码提交不触发正式发行；未通过门禁的候选版本不会进入公开更新源。</p>
  </div>
  <div className="panel section">
   <div className="sectionhead"><h2>发行安全规则</h2><span className="muted">Fail Closed</span></div>
   <ul>
    <li>候选包、源码提交、镜像摘要、SBOM 与证据文件逐项绑定。</li>
    <li>未知镜像许可证、依赖漏洞、签名异常或兼容性测试失败时自动阻断。</li>
    <li>不允许通过风险豁免将失败的正式发行门禁改为通过。</li>
    <li>生产服务器不持有发行私钥，更新前自动备份，健康检查失败自动恢复。</li>
   </ul>
   <p className="muted">无人值守的 GPT 自动修改代码需要单独的模型运行时和安全沙箱；当前采用 GPT 开发会话修复失败并重新提交，不会在 CI 中伪装成后台 GPT 进程。</p>
  </div>
  <div className="panel section">
   <div className="sectionhead"><h2>最近构建任务</h2><span className="muted">最近 10 次</span></div>
   {state?.runs?.length?<div className="table-scroll"><table><thead><tr><th>运行</th><th>状态</th><th>发起人</th><th>时间</th><th>记录</th></tr></thead><tbody>{state.runs.map(run=><tr key={run.id}><td>#{run.runNumber}<small>{run.headSha.slice(0,10)}</small></td><td><b>{statusLabel[run.status]||run.status}</b>{run.conclusion&&<small>{statusLabel[run.conclusion]||run.conclusion}</small>}</td><td>{run.actor||'—'}</td><td>{date(run.createdAt)}</td><td><a href={run.url} target="_blank" rel="noopener noreferrer">查看详情</a></td></tr>)}</tbody></table></div>:<div className="empty"><h3>暂无发行任务</h3><p>完成一次正式版本变更并合并后，自动构建任务会显示在这里。</p></div>}
  </div>
 </section>;
}
