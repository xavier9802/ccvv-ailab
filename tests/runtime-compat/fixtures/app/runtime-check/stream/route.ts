export const dynamic='force-dynamic';
export function GET(){const e=new TextEncoder();return new Response(new ReadableStream({start(c){c.enqueue(e.encode('stream-one-'));setTimeout(()=>{c.enqueue(e.encode('stream-two'));c.close()},30)}}))}
