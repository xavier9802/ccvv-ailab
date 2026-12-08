// Real first-party acceptance application. No secrets, remote writes or signing.
// A business function and negative-input tests replace the empty scaffold.
// The operator still resolves a real lock and independently reviews notices.
import {mkdir,readFile,writeFile,rm,lstat} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createNativeStarter} from './app-factory-starter.mjs';
export const acceptanceIdentity={id:'com.ccvv.factoryacceptance',slug:'factoryacceptance',name:'工时预算工具',description:'AILAB 自动发行验收：工时与费用计算',version:'1.0.0'};
export async function createAcceptanceApp(destination,policy){
 const r=await createNativeStarter({destination,...acceptanceIdentity,policy,memoryMiB:256,cpu:.3}),root=r.destination,base=r.manifest.basePath;
 try{
  const put=(p,c)=>writeFile(join(root,p),c);
  await mkdir(join(root,'app/api/estimate'),{recursive:true});await mkdir(join(root,'tests'));
  await put('lib/estimate.mjs',"export function estimate(hours,rate){if(!Number.isFinite(hours)||!Number.isFinite(rate)||hours<0||hours>10000||rate<0||rate>100000)throw Error('invalid input');return Math.round(hours*rate*100)/100}\n");
  await put('app/api/estimate/route.js',"import {estimate} from '../../../lib/estimate.mjs';export async function POST(req){try{const {hours,rate}=await req.json();return Response.json({total:estimate(hours,rate)})}catch{return Response.json({error:'invalid input'},{status:400})}}\n");
  await put('app/page.tsx',`'use client';import {useState} from 'react';export default function Page(){const [hours,H]=useState('2'),[rate,R]=useState('100'),[result,S]=useState(''),[pending,P]=useState(false);async function calc(){if(!hours.trim()||!rate.trim()){S('请输入工时和时薪');return}P(true);try{const r=await fetch(${JSON.stringify(base+'/api/estimate')},{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({hours:Number(hours),rate:Number(rate)})});const j=await r.json();S(r.ok?'¥ '+Number(j.total).toFixed(2):'请输入有效的非负数值')}catch{S('网络错误，请重试')}finally{P(false)}}return <main><span>AILAB · 工时预算</span><h1>工时预算工具</h1><p>计算预计工时的服务费用。</p><label>预计工时<input min="0" max="10000" type="number" value={hours} onChange={e=>H(e.target.value)}/></label><label>每小时费用（元）<input min="0" max="100000" type="number" value={rate} onChange={e=>R(e.target.value)}/></label><button disabled={pending} onClick={calc}>{pending?'计算中':'计算预算'}</button><output aria-live="polite">{result}</output></main>}\n`);
  await put('app/style.css','*{box-sizing:border-box}body{margin:0;font:16px system-ui,sans-serif;background:#f4f7fb;color:#172033}main{max-width:540px;margin:8vh auto;padding:32px;background:white;border-radius:24px;box-shadow:0 12px 40px #1720330d}h1{font-size:clamp(26px,5vw,38px);margin:12px 0}span{color:#2563eb;font-size:13px;font-weight:600}label{display:block;margin:20px 0}input{display:block;width:100%;padding:12px;margin-top:8px;border:1px solid #cbd5e1;border-radius:10px;font:inherit}button{width:100%;padding:14px;background:#2563eb;color:white;border:0;border-radius:10px;font:inherit}button:disabled{opacity:.6}output{display:block;margin-top:20px;font-size:24px;font-weight:600}@media(max-width:580px){main{margin:16px;padding:24px}}\n');
  await put('tests/estimate.test.mjs',"import test from 'node:test';import assert from 'node:assert/strict';import {estimate} from '../lib/estimate.mjs';test('business total',()=>{assert.equal(estimate(2.5,120),300);assert.equal(estimate(0,120),0);assert.equal(estimate(1.25,12.34),15.43)});test('invalid input',()=>{for(const [a,b] of [[-1,120],[10001,1],[1,100001],['2',120],[NaN,1]])assert.throws(()=>estimate(a,b))});\n");
  const pkg=JSON.parse(await readFile(join(root,'package.json'),'utf8'));pkg.scripts.test='node --test tests/estimate.test.mjs';await put('package.json',JSON.stringify(pkg,null,2)+'\n');
  await put('README.md','# 工时预算工具\n真实无状态 Next.js 业务验收应用。请生成并提交实际 npm lockfile，运行 npm ci、npm run typecheck、npm test，审核依赖许可证、真实 SPDX 和 NOTICE，再提交授权的一方私有仓库。示例不含真实业务数据或凭证。不可将初始化占位 NOTICE 用作发行审核。\n');
  return {...r,status:'ACCEPTANCE_SOURCE_CREATED_NOT_RELEASED',next:['lock','test','review-license','commit-private-source','enroll-publisher','release','install-acceptance']};
 }catch(e){await rm(root,{recursive:true,force:true});throw e}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 const [destination,policyFile,...extra]=process.argv.slice(2);if(!policyFile||extra.length)throw Error('USAGE: app-factory-acceptance NEW_SOURCE EXPORTED_TRUST');
 const st=await lstat(policyFile);if(!st.isFile()||st.isSymbolicLink()||st.size>1024*1024)throw Error('FACTORY_ACCEPTANCE_POLICY');
 console.log(JSON.stringify(await createAcceptanceApp(destination,JSON.parse(await readFile(policyFile,'utf8'))),null,2));
}
