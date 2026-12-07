export const revalidate=2;
export const dynamicParams=true;
export function generateStaticParams(){return [];}
export default async function ISR({params}:{params:Promise<{id:string}>}){
 const {id}=await params;
 return <main><p>{id}</p><p id="isr-value">ISR:{Date.now()}</p></main>;
}
