import {configurationSchema} from '../../../packages/contracts/app-config.mjs';
import {configEnvelopeAAD,validateConfigEnvelope} from '../../../packages/contracts/config-envelope.mjs';
const bytes=s=>Uint8Array.from(atob(s),c=>c.charCodeAt(0));
const b64=b=>{let text='';for(let i=0;i<b.length;i+=8192)text+=String.fromCharCode(...b.subarray(i,i+8192));return btoa(text)};
const hex=b=>Array.from(b,x=>x.toString(16).padStart(2,'0')).join('');
export async function packageConfigurationPreview(file,cryptoApi=globalThis.crypto){
 const prefix=new Uint8Array(await file.slice(0,10).arrayBuffer());
 if(prefix.length!==10)throw Error('安装包头无效');
 const magic=new TextDecoder().decode(prefix.subarray(0,6));
 if(magic==='NPKG2\n')return null;
 if(magic!=='NPKG3\n')throw Error('不支持的安装包格式');
 const length=new DataView(prefix.buffer).getUint32(6);
 if(length<1||length>4*1024**2||length+10>=file.size)throw Error('安装包头无效');
 const header=JSON.parse(new TextDecoder().decode(await file.slice(10,10+length).arrayBuffer()));
 const raw=bytes(header.index),index=JSON.parse(new TextDecoder().decode(raw));
 if(index.format!==3)throw Error('安装包格式不一致');
 if(index.manifest?.configuration===undefined)return null;
 const declarations=configurationSchema(index.manifest.configuration);
 if(!declarations.length)throw Error('配置声明无效');
 return {digest:hex(new Uint8Array(await cryptoApi.subtle.digest('SHA-256',raw))),declarations};
}
export async function encryptApplicationConfiguration(values,jobId,digest,key,cryptoApi=globalThis.crypto){
 if(!key||typeof key.spki!=='string'||!cryptoApi?.subtle)throw Error('安全配置通道未启用');
 const spki=bytes(key.spki);
 if(hex(new Uint8Array(await cryptoApi.subtle.digest('SHA-256',spki)))!==key.id)throw Error('配置公钥标识不匹配');
 const rsa=await cryptoApi.subtle.importKey('spki',spki,{name:'RSA-OAEP',hash:'SHA-256'},false,['encrypt']);
 const aes=await cryptoApi.subtle.generateKey({name:'AES-GCM',length:256},true,['encrypt']);
 const iv=cryptoApi.getRandomValues(new Uint8Array(12));
 const plaintext=new TextEncoder().encode(JSON.stringify(values));
 if(plaintext.length>512*1024)throw Error('配置数据过大');
 const ciphertext=new Uint8Array(await cryptoApi.subtle.encrypt({name:'AES-GCM',iv,additionalData:configEnvelopeAAD(jobId,digest,key.id)},aes,plaintext));
 const raw=new Uint8Array(await cryptoApi.subtle.exportKey('raw',aes));
 try{
  const wrapped=new Uint8Array(await cryptoApi.subtle.encrypt({name:'RSA-OAEP'},rsa,raw));
  return validateConfigEnvelope({digest,keyId:key.id,iv:b64(iv),wrappedKey:b64(wrapped),ciphertext:b64(ciphertext)});
 }finally{plaintext.fill(0);raw.fill(0);}
}
