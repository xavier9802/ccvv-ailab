import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,sign} from 'node:crypto';
import {verifyOidcToken,createSignerConfig} from '../../services/release-signer/server.mjs';
import {mkdtemp,writeFile,chmod,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

function token(privateKey,claims,kid='release-test'){
  const enc=value=>Buffer.from(JSON.stringify(value)).toString('base64url');
  const head=enc({alg:'RS256',typ:'JWT',kid});
  const body=enc(claims);
  const input=head+'.'+body;
  return input+'.'+sign('RSA-SHA256',Buffer.from(input),privateKey).toString('base64url');
}
function claims(overrides={}){
  const now=Math.floor(Date.now()/1000);
  return {iss:'https://token.actions.githubusercontent.com',aud:'ccvv-ailab-release-signer',
    sub:'repo:xavier9802/ccvv-ailab:environment:release-signing',
    repository:'xavier9802/ccvv-ailab',repository_owner:'xavier9802',
    ref:'refs/heads/main',
    workflow_ref:'xavier9802/ccvv-ailab/.github/workflows/release-v2.yml@refs/heads/main',
    event_name:'workflow_dispatch',environment:'release-signing',
    sha:'a'.repeat(40),run_id:'123456',run_attempt:'1',actor:'release-owner',
    iat:now-5,exp:now+240,...overrides};
}

test('OIDC signer accepts only the exact protected workflow identity',async()=>{
  const pair=generateKeyPairSync('rsa',{modulusLength:2048});
  const jwk={...pair.publicKey.export({format:'jwk'}),kid:'release-test',kty:'RSA',use:'sig',alg:'RS256'};
  const cfg={audience:'ccvv-ailab-release-signer',repository:'xavier9802/ccvv-ailab',owner:'xavier9802',
    ref:'refs/heads/main',workflowRef:'xavier9802/ccvv-ailab/.github/workflows/release-v2.yml@refs/heads/main',jwks:{keys:[jwk]}};
  const result=await verifyOidcToken(token(pair.privateKey,claims()),cfg);
  assert.equal(result.run_id,'123456');
  assert.equal(result.actor,'release-owner');
});

test('OIDC signer rejects wrong audience, ref, environment and expired tokens',async()=>{
  const pair=generateKeyPairSync('rsa',{modulusLength:2048});
  const jwk={...pair.publicKey.export({format:'jwk'}),kid:'release-test',kty:'RSA',use:'sig',alg:'RS256'};
  const cfg={audience:'ccvv-ailab-release-signer',repository:'xavier9802/ccvv-ailab',owner:'xavier9802',
    ref:'refs/heads/main',workflowRef:'xavier9802/ccvv-ailab/.github/workflows/release-v2.yml@refs/heads/main',jwks:{keys:[jwk]}};
  for(const override of [{aud:'wrong'},{ref:'refs/heads/feature'},{environment:'other'},{exp:1}]){
    await assert.rejects(()=>verifyOidcToken(token(pair.privateKey,claims(override)),cfg));
  }
});

test('OIDC signer rejects a tampered JWT signature',async()=>{
  const pair=generateKeyPairSync('rsa',{modulusLength:2048});
  const jwk={...pair.publicKey.export({format:'jwk'}),kid:'release-test',kty:'RSA',use:'sig',alg:'RS256'};
  const cfg={audience:'ccvv-ailab-release-signer',repository:'xavier9802/ccvv-ailab',owner:'xavier9802',
    ref:'refs/heads/main',workflowRef:'xavier9802/ccvv-ailab/.github/workflows/release-v2.yml@refs/heads/main',jwks:{keys:[jwk]}};
  const good=token(pair.privateKey,claims()),parts=good.split('.');
  parts[1]=Buffer.from(JSON.stringify(claims({actor:'attacker'}))).toString('base64url');
  await assert.rejects(()=>verifyOidcToken(parts.join('.'),cfg),/OIDC_SIGNATURE_INVALID/);
});

test('signer config checks Ed25519 key pair and private file permissions',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'ccvv-signer-test-'));
  try{
    const pair=generateKeyPairSync('ed25519');
    const priv=join(dir,'private.pem'),pub=join(dir,'public.pem'),policy=join(dir,'policy.json');
    await writeFile(priv,pair.privateKey.export({format:'pem',type:'pkcs8'}),{mode:0o400});
    await chmod(priv,0o400);
    await writeFile(pub,pair.publicKey.export({format:'pem',type:'spki'}));
    await writeFile(policy,JSON.stringify({keyId:'ccvv-release-1',repositories:{core:['ghcr.io/xavier9802/ccvv-ailab-core']}}));
    const cfg=await createSignerConfig({
      RELEASE_SIGNER_PRIVATE_KEY_FILE:priv,RELEASE_SIGNER_PUBLIC_KEY_FILE:pub,
      RELEASE_SIGNER_BASE_POLICY_FILE:policy,RELEASE_SIGNER_ALLOWED_REPOSITORY:'xavier9802/ccvv-ailab',
      RELEASE_SIGNER_WORKFLOW_REF:'xavier9802/ccvv-ailab/.github/workflows/release-v2.yml@refs/heads/main',
      RELEASE_SIGNER_AUDIENCE:'ccvv-ailab-release-signer',RELEASE_SIGNER_REPLAY_DIR:join(dir,'replay')
    });
    assert.equal(cfg.basePolicy.keyId,'ccvv-release-1');
    await chmod(priv,0o644);
    await assert.rejects(()=>createSignerConfig({
      RELEASE_SIGNER_PRIVATE_KEY_FILE:priv,RELEASE_SIGNER_PUBLIC_KEY_FILE:pub,
      RELEASE_SIGNER_BASE_POLICY_FILE:policy,RELEASE_SIGNER_ALLOWED_REPOSITORY:'xavier9802/ccvv-ailab',
      RELEASE_SIGNER_WORKFLOW_REF:'xavier9802/ccvv-ailab/.github/workflows/release-v2.yml@refs/heads/main',
      RELEASE_SIGNER_AUDIENCE:'ccvv-ailab-release-signer',RELEASE_SIGNER_REPLAY_DIR:join(dir,'replay')
    }),/SIGNING_KEY_PERMISSIONS/);
  }finally{await rm(dir,{recursive:true,force:true});}
});
