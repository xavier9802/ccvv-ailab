import {test} from 'node:test';import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';import {join} from 'node:path';import {tmpdir} from 'node:os';
import NativeCacheHandler from '../../sdk/native/cache-handler.cjs';
test('persistent cache round trip, isolated release namespace and tag invalidation',async t=>{
 const d=await mkdtemp(join(tmpdir(),'ailab-cache-'));t.after(()=>rm(d,{recursive:true,force:true}));
 const priorDir=process.env.AILAB_INCREMENTAL_CACHE_DIR,priorNs=process.env.AILAB_CACHE_NAMESPACE;
 t.after(()=>{for(const [k,v] of [['AILAB_INCREMENTAL_CACHE_DIR',priorDir],['AILAB_CACHE_NAMESPACE',priorNs]]){if(v===undefined)delete process.env[k];else process.env[k]=v;}});
 process.env.AILAB_INCREMENTAL_CACHE_DIR=d;process.env.AILAB_CACHE_NAMESPACE='release-one';
 const a=new NativeCacheHandler();await a.set('a',{kind:'FETCH',data:Buffer.from('data')},{tags:['posts']});await a.set('b',{kind:'FETCH',data:'other'},{tags:['other']});
 const b=new NativeCacheHandler();assert.deepEqual((await b.get('a')).value.data,Buffer.from('data'));await b.revalidateTag('posts');assert.equal(await a.get('a'),null);assert.equal((await a.get('b')).value.data,'other');
 await b.set('path',{kind:'APP_PAGE',headers:{'x-next-cache-tags':'_N_T_/posts,post-list'}});await b.revalidateTag('_N_T_/posts');assert.equal(await a.get('path'),null);
 await b.set('soft',{kind:'FETCH',data:'before'});await b.revalidateTag('late-tag');const c2=new NativeCacheHandler();assert.equal(await c2.get('soft',{softTags:['late-tag']}),null);
 await b.set('soft',{kind:'FETCH',data:'after'},{softTags:['late-tag']});assert.equal((await c2.get('soft',{softTags:['late-tag']})).value.data,'after');
 await b.set('overflow',{kind:'FETCH',data:'stale'});await b.revalidateTag(Array.from({length:513},(_,i)=>'tag-'+i));assert.equal(await a.get('overflow'),null);
 await b.set('b',{kind:'FETCH',data:'other'});
 process.env.AILAB_CACHE_NAMESPACE='release-two';const c=new NativeCacheHandler();assert.equal(await c.get('b'),null);
});
