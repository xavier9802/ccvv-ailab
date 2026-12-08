import {revalidatePath,revalidateTag} from 'next/cache';
export async function POST(request:Request){const {kind}=await request.json();if(kind==='path')revalidatePath('/runtime-check/on-demand/probe');else if(kind==='tag')revalidateTag('ailab-runtime3-data',{expire:0});else return Response.json({error:'bad kind'},{status:400});return Response.json({ok:true});}
