import {createHash,createPrivateKey,createPublicKey,generateKeyPairSync,privateDecrypt,createDecipheriv,constants as cryptoConstants} from 'node:crypto';
import {mkdir,lstat,open,unlink} from 'node:fs/promises';
import {constants} from 'node:fs';
import {join} from 'node:path';
import {configEnvelopeAAD,validateConfigEnvelope} from '../../packages/contracts/config-envelope.mjs';
import {configurationValues} from '../../packages/contracts/app-config.mjs';
const fail=c=>{throw Error(c)};
export function configPublicInfo(privateKey){
 const k=typeof privateKey==='string'||Buffer.isBuffer(privateKey)?createPrivateKey(privateKey):privateKey;
 if(k?.asymmetricKeyType!=='rsa'||k.asymmetricKeyDetails?.modulusLength!==3072)fail('APP_CONFIG_INGRESS_KEY_INVALID');
 const der=createPublicKey(k).export({type:'spki',format:'der'});
 return {id:createHash('sha256').update(der).digest('hex'),spki:der.toString('base64')};
}
export async function ensureConfigIngressKey(root='/installer'){
 if(process.getuid?.()!==0)fail('APP_CONFIG_ROOT_REQUIRED');
 const dir=join(root,'app-config-ingress'),path=join(dir,'key.pem');
 await mkdir(dir,{mode:0o700}).catch(e=>{if(e.code!=='EEXIST')throw e});
 const st=await lstat(dir);if(!st.isDirectory()||st.uid!==0||st.gid!==0||(st.mode&0o777)!==0o700)fail('APP_CONFIG_INGRESS_DIRECTORY_UNSAFE');
 try{
  const prior=await open(path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
  try{const s=await prior.stat();if(!s.isFile()||s.uid!==0||s.gid!==0||(s.mode&0o777)!==0o600||s.nlink!==1||s.size>8192)fail('APP_CONFIG_INGRESS_KEY_INVALID');return createPrivateKey(await prior.readFile());}finally{await prior.close();}
 }catch(e){if(e.code!=='ENOENT')throw e;}
 const {privateKey}=generateKeyPairSync('rsa',{modulusLength:3072});
 const f=await open(path,'wx',0o600);
 try{await f.writeFile(privateKey.export({type:'pkcs8',format:'pem'}));await f.chown(0,0);await f.chmod(0o600);await f.sync();}
 catch(e){await unlink(path).catch(()=>{});throw e;}finally{await f.close();}
 return privateKey;
}
export function extractPublicConfig(schema,values){
 const publicConfig={},configuredKeys=[];
 for(const decl of schema||[]){
  if(Object.hasOwn(values,decl.name)&&values[decl.name]!==''){
   configuredKeys.push(decl.name);
   if(!decl.secret&&Buffer.byteLength(String(values[decl.name]),'utf8')<=2048)publicConfig[decl.name]=String(values[decl.name]);
  }
 }
 return {publicConfig,configuredKeys};
}
export function decryptApplicationConfiguration(envelope,jobId,spec,privateKey,{existingValues}={}){
 let aes,plain;
 try{
  const x=validateConfigEnvelope(envelope),key=configPublicInfo(privateKey);
  if(x.digest!==spec.manifestDigest||x.keyId!==key.id||!spec.configuration)fail('APP_CONFIG_ENVELOPE_BINDING_MISMATCH');
  aes=privateDecrypt({key:privateKey,padding:cryptoConstants.RSA_PKCS1_OAEP_PADDING,oaepHash:'sha256'},Buffer.from(x.wrappedKey,'base64'));
  if(aes.length!==32)fail('APP_CONFIG_ENVELOPE_INVALID');
  const data=Buffer.from(x.ciphertext,'base64');if(data.length<16||data.length>512*1024+16)fail('APP_CONFIG_ENVELOPE_INVALID');
  const decipher=createDecipheriv('aes-256-gcm',aes,Buffer.from(x.iv,'base64'));
  decipher.setAAD(configEnvelopeAAD(jobId,x.digest,x.keyId));decipher.setAuthTag(data.subarray(-16));
  plain=Buffer.concat([decipher.update(data.subarray(0,-16)),decipher.final()]);
  const parsed=JSON.parse(plain.toString('utf8'));
  const merged=existingValues&&parsed&&typeof parsed==='object'&&!Array.isArray(parsed)?Object.fromEntries(spec.configuration.map(c=>{const v=parsed[c.name];if(c.secret&&(v===undefined||v==='')&&Object.hasOwn(existingValues,c.name))return [c.name,existingValues[c.name]];return [c.name,v];}).filter(([,v])=>v!==undefined&&v!=='')):parsed;
  return configurationValues(spec.configuration,merged);
 }catch(e){if(/^[A-Z_]{3,80}$/.test(e.message))throw e;fail('APP_CONFIG_DECRYPT_FAILED');}
 finally{aes?.fill(0);plain?.fill(0);}
}
