'use client';
import { useActionState } from 'react';
import { echoProbe } from './server-action';
export default function ProbeForm() {
  const [state, action, pending] = useActionState(echoProbe, { text: '', ok: false });
  return <form action={action}><label htmlFor="probe">Server Action 回显测试（不保存数据）</label><div className="inputrow"><input id="probe" name="probe" maxLength={80} defaultValue="CloudBase" required/><button disabled={pending}>{pending?'请求中…':'发送测试'}</button></div><output aria-live="polite">{state.text}</output></form>;
}
