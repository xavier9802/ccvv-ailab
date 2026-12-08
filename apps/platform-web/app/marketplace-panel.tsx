'use client';
import {useEffect,useRef,useState} from 'react';
import {encryptApplicationConfiguration} from '../lib/config-envelope-browser.mjs';
type Declaration={name:string;required:boolean;secret:boolean};
type Release={format:number;appId:string;name:string;description:string;version:string;kind:string;repository:string;tag:string;asset:string;size:number;sha256:string;manifestDigest:string;keyId:string;configuration:Declaration[]};
type Row={id:string;enabled:boolean;release:Release;publishedAt:string;plan:{operation:'install'|'upgrade'|null;baselineVersion?:string;reason?:string}};
type Job={id:string;status:string;operation:string;marketId?:string;marketRelease?:Release;step?:string;error?:string;expiresAt?:string};
type Data={enabled:boolean;releases:Row[];job:Job|null;configKey:{id:string;spki:string}|null};
const status:Record<string,string>={AWAITING_CONFIG:'待确认配置',QUEUED:'等待安装',RUNNING:'执行中',FAILED:'失败',SUCCEEDED:'已完成',CANCELLED:'已取消',NEEDS_ATTENTION:'需运维核对',UPLOADING:'上传中'};
const reason:Record<string,string>={MARKET_NOT_NEWER:'已安装同版或更高版本',MARKET_BASELINE_UNSUPPORTED:'当前安装基线不兼容，需要先完成应用安装中心的基线准备'};
const mib=(v:number)=>(v/1048576).toFixed(2)+' MiB';
export default function MarketplacePanel(){
 const [data,setData]=useState<Data|null>(null),[repository,setRepository]=useState(''),[draft,setDraft]=useState<Release|null>(null),[raw,setRaw]=useState(''),[importMode,setImportMode]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState(''),[query,setQuery]=useState(''),[values,setValues]=useState<Record<string,string>>({}),[existing,setExisting]=useState(false);
 const lockedRef=useRef(false);
 async function request(input?:Record<string,unknown>){const r=await fetch('/api/marketplace',input?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(input)}:{cache:'no-store'});const j=await r.json();if(!r.ok)throw Error(j.error||'应用市场暂不可用');return j}
 async function refresh(){setData(await request())}
 useEffect(()=>{void refresh().catch(e=>setError(e.message));const t=setInterval(()=>{if(!lockedRef.current)void refresh().catch(()=>{})},3500);return()=>clearInterval(t)},[]);
 async function run(fn:()=>Promise<void>){if(lockedRef.current)return;lockedRef.current=true;setBusy(true);setError('');try{await fn();await refresh()}catch(e){setError(e instanceof Error?e.message:'操作失败');await refresh().catch(()=>{})}finally{lockedRef.current=false;setBusy(false)}}
 const job=data?.job,active=!!job&&['UPLOADING','AWAITING_CONFIG','QUEUED','RUNNING','NEEDS_ATTENTION'].includes(job.status);
 const configJob=job?.marketId&&job.status==='AWAITING_CONFIG'?job:null;
 async function discover(repo:string){setDraft(null);const r=await request({action:'discover',repository:repo.trim()});setDraft(r.release)}
 async function begin(row:Row){if(!confirm((row.plan.operation==='upgrade'?'更新':'安装')+' '+row.release.name+' V'+row.release.version+'？将验证签名、容量和运行健康，更新期间可能短暂停机。'))return;
  setValues({});setExisting(false);
  await run(async()=>{const j=await request({action:'begin',id:row.id,confirmed:true});if(!row.release.configuration.length)await request({action:'submit',id:j.id,confirmed:true})});
 }
 async function submit(){if(!configJob||!configJob.marketRelease)return;const j=configJob,d=j.marketRelease;
  await run(async()=>{try{const envelope=d.configuration.length&&!existing?await encryptApplicationConfiguration(values,j.id,d.manifestDigest,data?.configKey):undefined;await request({action:'submit',id:j.id,confirmed:true,useExistingConfig:existing,...(envelope?{configEnvelope:envelope}:{})});}finally{setValues({});setExisting(false)}});
 }
 const rows=(data?.releases??[]).filter(r=>(r.release.name+' '+r.release.appId+' '+r.release.repository).toLowerCase().includes(query.toLowerCase())).sort((a,b)=>b.publishedAt.localeCompare(a.publishedAt));
 return <section className="panel section"><div className="sectionhead"><div><h2>应用市场</h2><p>发现、审核并安装独立发行的应用。平台版本和应用版本分别管理。</p></div><button className="secondary" disabled={busy} onClick={()=>void run(async()=>{})}>刷新</button></div>
 {error&&<div className="alert error" role="alert">{error}</div>}{data&&!data.enabled&&<div className="alert warning">应用安装引擎尚未启用，暂可管理发行目录，不能执行在线安装。</div>}
 <div className="release-block"><h3>发现应用发行</h3><p>读取公开 GitHub 仓库的最新稳定 Release。发行者必须附带 ailab-release.json 和签名 NPKG。发现不等于信任，须人工审核后加入目录。</p>
 <form onSubmit={e=>{e.preventDefault();void run(()=>discover(repository))}}><label>GitHub 仓库<input placeholder="owner/repository" value={repository} onChange={e=>setRepository(e.target.value)} required maxLength={140}/></label><button className="primary" disabled={busy}>检查最新发行</button></form>
 <button className="secondary" disabled={busy} onClick={()=>setImportMode(v=>!v)}>{importMode?'收起手动导入':'手动导入发行描述'}</button>
 {importMode&&<form onSubmit={e=>{e.preventDefault();void run(async()=>{const d=JSON.parse(raw);if(!d||typeof d!=='object'||!Array.isArray(d.configuration)||typeof d.name!=='string'||typeof d.appId!=='string'||typeof d.version!=='string'||typeof d.repository!=='string'||typeof d.sha256!=='string'||typeof d.manifestDigest!=='string'||typeof d.keyId!=='string'||typeof d.asset!=='string'||typeof d.description!=='string'||!Number.isFinite(d.size))throw Error('发行描述格式无效');setDraft(d)})}}><label>ailab-release.json<textarea value={raw} onChange={e=>setRaw(e.target.value)} maxLength={16384} required rows={5}/></label><button className="secondary" disabled={busy}>预览描述</button></form>}
 {draft&&<div className="alert warning"><h3>待审核 · {draft.name} V{draft.version}</h3><p>{draft.description}</p><p>应用 ID：{draft.appId} · {draft.kind} · {mib(draft.size)}</p><p>仓库：{draft.repository} · 发行密钥：{draft.keyId}</p><small style={{overflowWrap:'anywhere'}}>安装包 SHA-256：{draft.sha256}</small><br/><small style={{overflowWrap:'anywhere'}}>签名索引 SHA-256：{draft.manifestDigest}</small><p>确认来源、发行者和授权范围。在线安装时将重新验证实际签名包，审核不自动添加信任密钥。</p><button className="primary" disabled={busy} onClick={()=>{if(confirm('已审核应用发行来源与描述，加入应用市场？'))void run(async()=>{await request({action:'publish',release:draft,confirmed:true});setDraft(null);setRaw('')})}}>审核通过并上架</button> <button className="secondary" onClick={()=>setDraft(null)}>取消</button></div>}
 </div>
 {job&&<div className="release-block"><h3>当前安装任务</h3><p>{job.marketRelease?.name||job.operation} · {status[job.status]||job.status} · {job.step||'等待'}</p>{job.error&&<p role="alert">{job.error}</p>}
 {configJob&&configJob.marketRelease&&<form onSubmit={e=>{e.preventDefault();void submit()}}><p>确认 {configJob.marketRelease.name} 的运行配置。配置仅以加密信封提交。</p>{configJob.marketRelease.configuration.length>0&&<><label><input type="checkbox" checked={existing} onChange={e=>{setExisting(e.target.checked);setValues({})}}/>使用已预配置的该版本运行密钥</label>{!existing&&configJob.marketRelease.configuration.map(c=><label key={c.name}>{c.name}{c.required?'（必填）':''}<input type={c.secret?'password':'text'} autoComplete="off" spellCheck={false} required={c.required} maxLength={8192} disabled={busy} value={values[c.name]||''} onChange={e=>setValues(v=>({...v,[c.name]:e.target.value}))}/></label>)}</>}<button className="primary" disabled={busy||!data?.enabled||(!existing&&configJob.marketRelease.configuration.length>0&&!data?.configKey)}>确认下载并部署</button> <button type="button" className="secondary" disabled={busy} onClick={()=>void run(async()=>{await request({action:'cancel',id:configJob.id});setValues({});setExisting(false)})}>取消任务</button>{configJob.expiresAt&&<p>提交有效期至 {new Date(configJob.expiresAt).toLocaleString()}；过期后请取消并重新开始。</p>}</form>}
 </div>}
 <div className="sectionhead"><h3>已审核发行目录</h3><input aria-label="搜索应用" placeholder="搜索名称、应用 ID 或仓库" value={query} onChange={e=>setQuery(e.target.value)}/></div>
 {!rows.length&&<p className="muted">暂无符合条件的发行。请先发现并审核一个应用。</p>}
 {rows.map(row=><div className="release-block" key={row.id}><div className="sectionhead"><div><h3>{row.release.name} <span className="pill">V{row.release.version}</span></h3><p>{row.release.description}</p></div><span className="pill">{row.enabled?(row.plan.operation==='upgrade'?'可更新':row.plan.operation==='install'?'可安装':'已登记'):'已撤回'}</span></div><small>{row.release.appId} · {row.release.kind} · {mib(row.release.size)} · {row.release.repository}</small><p>{row.plan.baselineVersion?'当前 '+row.plan.baselineVersion:reason[row.plan.reason||'']||''}</p><button className="primary" disabled={busy||active||!data?.enabled||!row.enabled||!row.plan.operation} onClick={()=>void begin(row)}>{row.plan.operation==='upgrade'?'在线更新':'在线安装'}</button> <button className="secondary" disabled={busy} onClick={()=>void run(()=>discover(row.release.repository))}>检查新版本</button> <button className="ghost danger" disabled={busy||!row.enabled||(active&&job?.marketId===row.id)} onClick={()=>{if(confirm('撤回此发行？不会删除已安装应用。'))void run(async()=>{await request({action:'withdraw',id:row.id})})}}>撤回</button></div>)}
 <p className="muted">应用市场只管理审核后的发行目录。安装任务、签名校验、健康检查、备份与版本回滚仍由独立应用安装中心执行。</p></section>
}
