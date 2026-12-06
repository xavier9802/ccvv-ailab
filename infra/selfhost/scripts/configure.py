#!/usr/bin/env python3
"""Generate a new private .env and core route; never overwrite existing config."""
import os, re, json, secrets, hashlib, getpass, pathlib, sys
root=pathlib.Path(__file__).resolve().parents[3]; os.chdir(root); os.umask(0o077)
if pathlib.Path('.env').exists() or pathlib.Path('runtime/routes/core.yml').exists(): sys.exit('Existing configuration: refusing overwrite')
def prompt(label, pattern):
    v=input(label).strip()
    if not re.fullmatch(pattern,v):sys.exit('Invalid input')
    return v
host=prompt('Public hostname (DNS A/AAAA already planned, no scheme): ',r'[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+')
email=prompt('ACME contact email: ',r'[A-Za-z0-9_.+%-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}')
imagepat=r'[a-z0-9][a-z0-9.:-]*/[a-z0-9][a-z0-9._/-]*@sha256:[a-f0-9]{64}'
core=prompt('Core image (digest reference from CI): ',imagepat); worker=prompt('Worker image (digest reference from CI, for migration/optional install): ',imagepat)
if any(v.endswith('0'*64) or v.split('/')[0].endswith('.invalid') for v in (core,worker)):sys.exit('Placeholder digest rejected')
password=getpass.getpass('Initial admin password (12–128 characters): ')
if len(password)<12 or len(password)>128 or password!=getpass.getpass('Confirm password: '):sys.exit('Password mismatch or length invalid')
salt=secrets.token_hex(16); pw_hash=salt+':'+hashlib.scrypt(password.encode(),salt=salt.encode(),n=16384,r=8,p=1,dklen=64,maxmem=64*1024*1024).hex()
env={'NP_PUBLIC_ORIGIN':'https://'+host,'NP_ACME_EMAIL':email,'NP_INSTANCE_ID':secrets.token_hex(16),'NP_ADMIN_NAME':'admin','NP_ADMIN_PASSWORD_HASH':pw_hash,'NP_SESSION_SECRET':secrets.token_hex(48),'NP_PG_ADMIN_PASSWORD':secrets.token_hex(32),'NP_DB_PASSWORD':secrets.token_hex(32),'NP_CORE_IMAGE':core,'NP_WORKER_IMAGE':worker,'NP_MANAGED_ENABLED':'false'}
for name in ['runtime','runtime/routes','runtime/policy','runtime/migration','runtime/backups','runtime/static']:
    p=pathlib.Path(name);p.mkdir(exist_ok=True);p.chmod(0o755 if name in ['runtime','runtime/routes','runtime/policy','runtime/static'] else 0o700)
rule=f'Host(`{host}`) && !Path(`/apps`) && !PathPrefix(`/apps/`)'
route={'http':{'routers':{'platform-core':{'rule':rule,'entryPoints':['websecure'],'priority':1,'service':'platform-core','tls':{'certResolver':'le'}}},'services':{'platform-core':{'loadBalancer':{'servers':[{'url':'http://core:3000'}]}}}}}
with open('runtime/routes/core.yml','x') as f:json.dump(route,f,indent=2);f.write('\n')
pathlib.Path('runtime/routes/core.yml').chmod(0o644)
with open('runtime/policy/approved.json','x') as f:json.dump({'approved':[]},f,indent=2);f.write('\n')
with open('.env','x') as f:f.write(''.join(k+'='+v+'\n' for k,v in env.items()))
print('Private .env and route configuration created; no deployment performed.')
