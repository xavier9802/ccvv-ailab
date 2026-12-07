import postgres from 'postgres';
export const dynamic='force-dynamic';
function connect(){const url=process.env.DATABASE_URL;if(!url)throw Error('fixture DB URL missing');return postgres(url,{max:1,prepare:false,connect_timeout:3});}
export async function GET(){const sql=connect();try{const [r]=await sql`SELECT body FROM public.notes WHERE id=1`;return new Response(r?.body||'missing');}finally{await sql.end({timeout:2});}}
export async function POST(req){const body=await req.text();if(body.length>1024)return new Response('too large',{status:413});const sql=connect();try{await sql`INSERT INTO public.notes(id,body) VALUES(1,${body}) ON CONFLICT(id) DO UPDATE SET body=EXCLUDED.body`;return new Response('ok');}finally{await sql.end({timeout:2});}}
