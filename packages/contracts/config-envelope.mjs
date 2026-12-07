// Shared wire format. No plaintext values in the installation job or catalog.
const hex=/^[a-f0-9]{64}$/;
const b64=/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;
export function validateConfigEnvelope(x){
 if(!x||typeof x!=='object'||Array.isArray(x)||Object.keys(x).sort().join(',')!=='ciphertext,digest,iv,keyId,wrappedKey'||!hex.test(x.digest||'')||!hex.test(x.keyId||'')||typeof x.iv!=='string'||x.iv.length!==16||!b64.test(x.iv)||typeof x.wrappedKey!=='string'||x.wrappedKey.length!==512||!b64.test(x.wrappedKey)||typeof x.ciphertext!=='string'||x.ciphertext.length<24||x.ciphertext.length>700000||!b64.test(x.ciphertext))throw Error('APP_CONFIG_ENVELOPE_INVALID');
 return x;
}
export function configEnvelopeAAD(jobId,digest,keyId){
 if(typeof jobId!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(jobId)||!hex.test(digest)||!hex.test(keyId))throw Error('APP_CONFIG_ENVELOPE_IDENTITY_INVALID');
 return new TextEncoder().encode(jobId+':'+digest+':'+keyId);
}
