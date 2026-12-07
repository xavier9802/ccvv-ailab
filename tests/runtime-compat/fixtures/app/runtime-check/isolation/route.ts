import {writeFile} from 'node:fs/promises';
export const dynamic='force-dynamic';
export async function GET(){let codeReadonly=false;try{await writeFile('/app/ailab-ci-write-probe','fixture');}catch(e){codeReadonly=['EROFS','EACCES','EPERM'].includes((e as NodeJS.ErrnoException).code||'');}return Response.json({uid:process.getuid?.(),codeReadonly});}
