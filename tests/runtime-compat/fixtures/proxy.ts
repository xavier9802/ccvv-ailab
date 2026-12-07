import {NextResponse} from 'next/server';
export function proxy(){const r=NextResponse.next();r.headers.set('x-ailab-fixture','proxy-ok');return r;}
export const config={matcher:'/runtime-check/ssr'};
