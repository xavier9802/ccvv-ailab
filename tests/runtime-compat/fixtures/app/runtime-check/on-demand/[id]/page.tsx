import {randomUUID} from 'node:crypto';
export const revalidate=3600;
export function generateStaticParams(){return [];}
export default async function OnDemand({params}:{params:Promise<{id:string}>}){const {id}=await params;return <main><p>{id}</p><p>ONDEMAND:{randomUUID()}</p></main>}
