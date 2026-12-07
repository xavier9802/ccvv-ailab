// Signed relative Next standalone entry, never a shell command or arbitrary mount.
export function nativeLayout(entrypoint='server.js'){
  if(typeof entrypoint!=='string'||entrypoint.length>200||!/^(?:[A-Za-z0-9_][A-Za-z0-9_.-]*\/)*server\.js$/.test(entrypoint)||entrypoint.split('/').some(p=>p==='node_modules'))throw Error('NATIVE_ENTRYPOINT_INVALID');
  const root=entrypoint.split('/').slice(0,-1).join('/');
  return {entrypoint,root,cache:root?root+'/.next/cache':'.next/cache'};
}
