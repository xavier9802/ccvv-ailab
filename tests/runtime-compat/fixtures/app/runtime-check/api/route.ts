export const dynamic='force-dynamic';
export function GET(){return Response.json({mode:process.env.APP_MODE})}
export async function POST(req:Request){const {value}=await req.json();return Response.json({value})}
