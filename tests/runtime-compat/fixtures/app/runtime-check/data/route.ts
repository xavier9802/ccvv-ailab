import {readFile,writeFile} from 'node:fs/promises';
export const dynamic='force-dynamic';
function path(){if(process.env.APP_DATA_DIR!=='/data')throw Error('fixture storage not enabled');return '/data/fixture.txt';}
export async function GET(){try{return new Response(await readFile(path(),'utf8'));}catch{return new Response('missing');}}
export async function POST(req:Request){const value=await req.text();if(value.length>1024)return new Response('too large',{status:413});await writeFile(path(),value);return new Response('ok');}
