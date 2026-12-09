import {test} from 'node:test';import assert from 'node:assert/strict';import {mkdtemp,writeFile,rm,stat} from 'node:fs/promises';import {tmpdir} from 'node:os';import {join} from 'node:path';import {spawn} from 'node:child_process';import {randomBytes} from 'node:crypto';import {agentCall} from '../../apps/platform-web/lib/updates.mjs';
test('real Python Unix socket authenticates Node HMAC client and rejects wrong key',async t=>{
 const dir=await mkdtemp(join(process.platform==='darwin'?'/tmp':tmpdir(),'ailab-upd-'));const socket=join(dir,'agent.sock'),token=join(dir,'token');await writeFile(token,randomBytes(32));
 const code=`import sys,threading\nfrom pathlib import Path\nsys.path.insert(0,'infra/updater')\nfrom agent import UnixServer, Handler\nclass E:\n def status(self): return {'version':'fixture','sequence':1}\ns=UnixServer(sys.argv[1], Handler);s.token=Path(sys.argv[2]).read_bytes();s.engine=E();s.nlock=threading.Lock();s.nonces={};s.serve_forever()`;
 const p=spawn('python3',['-c',code,socket,token],{stdio:'ignore'});t.after(async()=>{p.kill();await new Promise(r=>{if(p.exitCode!==null||p.signalCode!==null)r();else p.once('exit',r)});await rm(dir,{recursive:true,force:true})});
 let ready=false;for(let i=0;i<100;i++){try{await stat(socket);ready=true;break;}catch{await new Promise(r=>setTimeout(r,20));}}assert.ok(ready);
 const env={NP_UPDATE_SOCKET:socket,NP_UPDATE_TOKEN_FILE:token};const good=await agentCall({op:'status',actor:'admin'},env);assert.equal(good.status,200);assert.equal(good.data.version,'fixture');
 await writeFile(token,randomBytes(32));const bad=await agentCall({op:'status',actor:'admin'},env);assert.equal(bad.status,409);assert.equal(bad.data.error,'AUTH_INVALID');
});
