// Dependency-free CDP smoke; browser is the standard GitHub hosted Linux runner's Chrome.
import assert from 'node:assert/strict';
import {spawn,spawnSync} from 'node:child_process';
import {readFile,mkdir,rm} from 'node:fs/promises';
import {join} from 'node:path';
const pause=ms=>new Promise(r=>setTimeout(r,ms));
async function poll(fn,label,attempts=100){
 for(let i=0;i<attempts;i++){try{const value=await fn();if(value)return value;}catch{}await pause(200);}
 throw Error('BROWSER_TIMEOUT: '+label);
}
export async function browserSmoke(origin,work){
 const executable=['google-chrome','google-chrome-stable','chromium'].find(x=>spawnSync('which',[x]).status===0);
 if(!executable)throw Error('CHROME_REQUIRED');
 const profile=join(work,'chrome');await mkdir(profile,{recursive:true});
 const child=spawn(executable,['--headless=new','--no-sandbox','--disable-dev-shm-usage','--no-first-run','--remote-debugging-port=0','--user-data-dir='+profile,'about:blank'],{stdio:['ignore','ignore','ignore']});
 let ws;const pending=new Map();
 try{
  const port=await poll(async()=>Number((await readFile(join(profile,'DevToolsActivePort'),'utf8')).split('\n')[0]),'debug port');
  const page=await poll(async()=>{const a=await (await fetch('http://127.0.0.1:'+port+'/json/list')).json();return a.find(x=>x.type==='page');},'page');
  ws=new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((r,j)=>{ws.addEventListener('open',r,{once:true});ws.addEventListener('error',j,{once:true});});
  let id=0;
  ws.addEventListener('message',e=>{const m=JSON.parse(e.data);const p=pending.get(m.id);if(!p)return;pending.delete(m.id);clearTimeout(p.timer);if(m.error)p.reject(Error(m.error.message));else p.resolve(m.result);});
  const send=(method,params={})=>new Promise((resolve,reject)=>{const n=++id,timer=setTimeout(()=>{pending.delete(n);reject(Error('CDP_TIMEOUT '+method));},10000);pending.set(n,{resolve,reject,timer});ws.send(JSON.stringify({id:n,method,params}));});
  const evaluate=async expression=>{const r=await send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw Error('BROWSER_EVALUATION_FAILED');return r.result?.value;};
  await send('Page.enable');await send('Runtime.enable');await send('Network.enable');
  await send('Page.navigate',{url:origin+'/runtime-check/action'});
  await poll(()=>evaluate("document.querySelector('[data-hydrated=yes]')!==null"),'hydrated action');
  assert.equal(await evaluate("document.querySelector('link[rel=manifest]')?.getAttribute('href')"),'/apps/notes/manifest.webmanifest');
  await evaluate("document.querySelector('input[name=message]').value='browser-test';document.querySelector('#fixture-submit').click();true");
  await poll(()=>evaluate("document.querySelector('#fixture-result')?.textContent==='action:browser-test'"),'Server Action');
  await poll(()=>evaluate("!!navigator.serviceWorker.controller"),'service worker controller');
  assert.equal(await evaluate("navigator.serviceWorker.ready.then(r=>new URL(r.scope).pathname)"),'/apps/notes/');
  await send('Network.emulateNetworkConditions',{offline:true,latency:0,downloadThroughput:0,uploadThroughput:0});
  assert.match(await evaluate("fetch('/apps/notes/runtime-offline.html').then(r=>r.text())"),/offline-fixture/);
  await send('Network.emulateNetworkConditions',{offline:false,latency:0,downloadThroughput:-1,uploadThroughput:-1});
  console.log('PASS: Chrome hydration, Server Action, scoped PWA registration and offline resource.');
 }finally{
  for(const p of pending.values()){clearTimeout(p.timer);p.reject(Error('CDP_CLOSED'));}
  ws?.close();child.kill('SIGTERM');await Promise.race([new Promise(r=>child.once('exit',r)),pause(2000)]);if(child.exitCode===null)child.kill('SIGKILL');await rm(profile,{recursive:true,force:true}).catch(()=>{});
 }
}
