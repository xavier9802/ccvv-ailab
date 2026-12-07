'use server';
export async function submitFixture(_prior:string,form:FormData){return 'action:'+String(form.get('message')||'').slice(0,80);}
