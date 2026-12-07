// No secret values in the signed manifest. Names are deliberately restricted.
const names=/^(?:APP_[A-Z][A-Z0-9_]{0,63}|OPENAI_API_KEY|ANTHROPIC_API_KEY|GEMINI_API_KEY|DEEPSEEK_API_KEY|DASHSCOPE_API_KEY)$/;
const reserved=new Set(['APP_DATABASE_MODE','APP_BASE_PATH','APP_CONFIG_FILE','APP_DATA_DIR']);
const fail=c=>{throw Error(c)};
export function configurationSchema(input){
 if(!Array.isArray(input)||input.length>32)fail('APP_CONFIG_SCHEMA_INVALID');
 const seen=new Set();
 for(const x of input){
  if(!x||typeof x!=='object'||Array.isArray(x)||Object.keys(x).sort().join(',')!=='name,required,secret'||typeof x.name!=='string'||!names.test(x.name)||reserved.has(x.name)||seen.has(x.name)||typeof x.required!=='boolean'||typeof x.secret!=='boolean')fail('APP_CONFIG_SCHEMA_INVALID');
  seen.add(x.name);
 }
 return input.map(x=>({name:x.name,required:x.required,secret:x.secret}));
}
export function configurationValues(schema,values){
 const entries=configurationSchema(schema);
 if(!values||typeof values!=='object'||Array.isArray(values)||Object.getPrototypeOf(values)!==Object.prototype)fail('APP_CONFIG_VALUES_INVALID');
 const out={};let total=0;
 for(const [key,value] of Object.entries(values)){
  if(!entries.some(x=>x.name===key)||typeof value!=='string'||value.includes('\0')||Buffer.byteLength(value)>8192)fail('APP_CONFIG_VALUES_INVALID');
  total+=Buffer.byteLength(key)+Buffer.byteLength(value);if(total>65536)fail('APP_CONFIG_VALUES_INVALID');out[key]=value;
 }
 for(const x of entries)if(x.required&&(!Object.hasOwn(out,x.name)||!out[x.name].trim()))fail('APP_CONFIG_REQUIRED');
 return out;
}
