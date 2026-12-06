export const dynamic='force-dynamic';
export function GET(){return Response.json({status:'ok',service:process.env.NP_SERVICE_NAME||'next-platform-notes',appId:'com.xavier.notes',version:'1.3.0',basePath:process.env.NEXT_PUBLIC_APP_BASE_PATH||'',scope:'liveness',storage:'browser-local-demo'},{headers:{'Cache-Control':'no-store'}});}
