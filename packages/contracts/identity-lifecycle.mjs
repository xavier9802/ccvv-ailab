// Catalog-only lifecycle helpers; safe on pre-identity catalog rows.
export function clearAppIdentity(state,appId,{remove=false}={}){
 const d=state.identity;if(!d)return;
 const ids=new Set(d.clients.filter(c=>c.appId===appId).map(c=>c.id));
 d.codes=d.codes.filter(x=>!ids.has(x.clientId));d.tokens=d.tokens.filter(x=>!ids.has(x.clientId));
 if(remove){d.clients=d.clients.filter(x=>!ids.has(x.id));d.grants=d.grants.filter(x=>!ids.has(x.clientId))}
}
export function clearUserIdentity(state,userId){
 const d=state.identity;if(!d)return;d.grants=d.grants.filter(x=>x.userId!==userId);d.codes=d.codes.filter(x=>x.userId!==userId);d.tokens=d.tokens.filter(x=>x.userId!==userId);
}
