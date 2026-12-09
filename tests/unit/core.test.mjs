import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { semanticErrors, artifactErrors } from '../../packages/contracts/manifest.mjs';
import { healthResponse } from '../../apps/platform-web/app/health.mjs';

const manifest = () =>
  JSON.parse(readFileSync(new URL('../../examples/notes.manifest.json', import.meta.url), 'utf8'));

test('manifest semantics: valid example', () => assert.deepEqual(semanticErrors(manifest()), []));
test('manifest semantics: invalid scaling', () => {
  const m = manifest();
  m.deployment.scaling.minInstances = 3;
  assert.ok(semanticErrors(m).includes('SCALING_RANGE'));
});
test('manifest semantics: migration without db', () => {
  const m = manifest();
  m.capabilities.database = 'none';
  assert.ok(semanticErrors(m).includes('DATABASE_REQUIRED'));
});
test('manifest semantics: required database needs declaration', () => {
  const m = manifest();
  delete m.database;
  assert.ok(semanticErrors(m).includes('DATABASE_DECLARATION_REQUIRED'));
});
test('manifest semantics: reserved platform collection rejected', () => {
  const m = manifest();
  m.database.collections[0].name = 'np_jobs';
  assert.ok(semanticErrors(m).includes('DATABASE_RESERVED_COLLECTION'));
});
test('manifest semantics: unsupported database provider rejected', () => {
  const m = manifest();
  m.database.provider = 'unsupported';
  assert.ok(semanticErrors(m).includes('DATABASE_PROVIDER_UNSUPPORTED'));
});
test('manifest semantics: missing migration path', () => {
  const m = manifest();
  delete m.lifecycle.migrationPath;
  assert.ok(semanticErrors(m).includes('MIGRATION_PATH_REQUIRED'));
});
test('manifest artifact: placeholder rejected even with approved registry', () =>
  assert.deepEqual(artifactErrors(manifest(), ['registry.example.invalid']), ['PLACEHOLDER_IMAGE']));
test('manifest artifact: unknown registry rejected', () => {
  const m = manifest();
  m.artifact.image = 'example.com/notes@sha256:' + 'a'.repeat(64);
  assert.deepEqual(artifactErrors(m, []), ['REGISTRY_NOT_APPROVED']);
});
test('liveness HTTP response over real loopback transport (Node harness, not Next.js)', async (t) => {
  const srv = createServer(async (req, res) => {
    const r = healthResponse();
    res.writeHead(r.status, Object.fromEntries(r.headers));
    res.end(await r.text());
  });
  await new Promise((resolve, reject) => {
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', resolve);
  });
  t.after(() => new Promise((resolve) => srv.close(resolve)));
  const r = await fetch(`http://127.0.0.1:${srv.address().port}/api/health`);
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('cache-control'), 'no-store');
  assert.equal((await r.json()).scope, 'liveness');
});
