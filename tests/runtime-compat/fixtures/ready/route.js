import postgres from 'postgres';
export const dynamic='force-dynamic';
export async function GET(){const url=process.env.DATABASE_URL;if(!url)return Response.json({status:'unready'},{status:503});const sql=postgres(url,{max:1,prepare:false,connect_timeout:3});try{await sql`SELECT 1`;return Response.json({status:'ok',appId:process.env.AILAB_APP_ID,version:process.env.AILAB_APP_VERSION,basePath:process.env.AILAB_BASE_PATH});}finally{await sql.end({timeout:2});}}
