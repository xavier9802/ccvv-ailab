// Gateway failures may be HTML or plain text; never expose their bodies to the UI.
export async function readUpdateResponse(response){
  const status=response.status;
  if([502,503,504].includes(status)&&!response.headers.get('content-type')?.toLowerCase().includes('application/json')){
    throw Error('UPDATE_HTTP_'+status);
  }
  if(!response.headers.get('content-type')?.toLowerCase().includes('application/json')){
    throw Error('UPDATE_RESPONSE_INVALID');
  }
  let data;try{data=await response.json();}catch{throw Error('UPDATE_RESPONSE_INVALID');}
  if(!data||typeof data!=='object'||Array.isArray(data))throw Error('UPDATE_RESPONSE_INVALID');
  if(!response.ok){
    if(status===409&&data.error==='NO_RELEASE_FOR_SOURCE')return {noUpdate:true};
    const code=typeof data.error==='string'&&/^[A-Z][A-Z0-9_]{1,79}$/.test(data.error)?data.error:'UPDATE_HTTP_'+status;
    throw Error(code);
  }
  return data;
}
