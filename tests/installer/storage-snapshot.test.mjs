import {test} from 'node:test';
import assert from 'node:assert/strict';
import {snapshotPath} from '../../services/selfhost-worker/app-storage-snapshot.mjs';
test('snapshot paths are scoped by app identity and UUID',()=>{
 const s={appId:'com.test.app'},id='12345678-1234-1234-1234-123456789012';
 assert.match(snapshotPath(s,id,'/installer'),/^\/installer\/app-snapshots\/[a-f0-9]{64}\/12345678-1234-1234-1234-123456789012$/);
 assert.notEqual(snapshotPath(s,id),snapshotPath({appId:'com.test.other'},id));
 for(const v of ['../x','/etc','abc'])assert.throws(()=>snapshotPath(s,v),/SNAPSHOT_ID_INVALID/);
});
