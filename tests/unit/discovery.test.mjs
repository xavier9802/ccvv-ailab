import test from 'node:test';
import assert from 'node:assert/strict';
import {discoverEnvironment} from '../../packages/providers/cloudbase-discovery.mjs';
const config={envId:'test-env',profile:'read-only'};
test('discovery refuses missing target or profile',()=>assert.equal(discoverEnvironment({},()=>{throw Error('must not call');}).status,'NOT_RUN'));
test('discovery invokes only tcb DescribeEnvs and strips sensitive fields (mock)',()=>{const result=discoverEnvironment(config,(command,args,opts)=>{assert.equal(command,'tccli');assert.deepEqual(args.slice(0,2),['tcb','DescribeEnvs']);assert.equal(opts.shell,false);return {status:0,stdout:JSON.stringify({Response:{RequestId:'req-123',EnvList:[{EnvId:'test-env',Region:'ap-shanghai',Status:'NORMAL',PostgreSQL:[{}],SecretKey:'fake-secret'}]}})};});assert.equal(result.status,'DISCOVERED');assert.equal(result.pgResourceCount,1);assert.ok(!JSON.stringify(result).includes('fake-secret'));});
test('discovery never invents success on CLI failure',()=>assert.equal(discoverEnvironment(config,()=>({status:1,stderr:'sensitive'})).status,'NOT_RUN'));
test('discovery rejects mismatch environment',()=>assert.equal(discoverEnvironment(config,()=>({status:0,stdout:JSON.stringify({EnvList:[{EnvId:'different'}]})})).reason,'TARGET_NOT_FOUND'));
