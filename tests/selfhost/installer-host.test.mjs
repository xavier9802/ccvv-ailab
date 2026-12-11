import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));

function extractComposeService(yaml, name, next) {
  const start = yaml.indexOf(`  ${name}:`);
  assert.notEqual(start, -1, `missing compose service ${name}`);
  const end = next ? yaml.indexOf(`\n  ${next}:`, start) : -1;
  return yaml.slice(start, end < 0 ? yaml.length : end);
}

test('compose.yaml wires NP_HOST_PROFILE to both core and installer services', async () => {
  const compose = await readFile(new URL('../../compose.yaml', import.meta.url), 'utf8');
  const core = extractComposeService(compose, 'core', 'gateway');
  const installer = extractComposeService(compose, 'installer', 'installer-static');
  assert.match(core, /NP_HOST_PROFILE:\s*\$\{NP_HOST_PROFILE:-lite-2c2g\}/);
  assert.match(installer, /NP_HOST_PROFILE:\s*\$\{NP_HOST_PROFILE:-lite-2c2g\}/);
});

test('Dockerfile.runtime pins default Node 22 slim base matching Dockerfile.selfhost', async () => {
  const runtimeDf = await readFile(new URL('../../Dockerfile.runtime', import.meta.url), 'utf8');
  const selfhostDf = await readFile(new URL('../../Dockerfile.selfhost', import.meta.url), 'utf8');
  const runtimeMatch = runtimeDf.match(/^ARG\s+NODE_BASE=(node:22-bookworm-slim@sha256:[a-f0-9]{64})\s*$/m);
  const selfhostMatch = selfhostDf.match(/^FROM\s+(node:22-bookworm-slim@sha256:[a-f0-9]{64})\s+AS\s+builder\s*$/m);
  assert.ok(runtimeMatch, 'Dockerfile.runtime must pin default NODE_BASE digest');
  assert.ok(selfhostMatch, 'Dockerfile.selfhost must pin builder base digest');
  assert.equal(runtimeMatch[1], selfhostMatch[1]);
});

test('release-images.yml reuses unchanged stable runtime image and emits components.runtime in format 2 manifest', async () => {
  const workflow = await readFile(new URL('../../.github/workflows/release-images.yml', import.meta.url), 'utf8');
  assert.match(workflow, /runtime_repo=ghcr\.io\/\{owner\}\/ailab-node22-v1/);
  assert.match(workflow, /docker buildx imagetools inspect/);
  assert.match(workflow, /provenance:\s*false/);
  assert.match(workflow, /'runtime':\s*runtime_ref/);
  assert.doesNotMatch(workflow, /ailab-install\.json/);
});

test('selfhost shell scripts pass bash -n syntax validation', () => {
  for (const script of [
    'infra/selfhost/scripts/ailab-host.sh',
    'infra/selfhost/scripts/enable-plugin-mode.sh',
    'infra/selfhost/scripts/install.sh',
  ]) {
    execFileSync('bash', ['-n', `${ROOT}${script}`], { stdio: 'pipe' });
  }
});

test('configure.py and resolve-release.py pass Python unit test suite', () => {
  execFileSync('python3', ['-m', 'unittest', '-v', `${ROOT}tests/selfhost/test_host_scripts.py`], {
    stdio: 'pipe',
  });
});

test('platform-web TSX components have no nested React hook calls inside callbacks or map loops', async () => {
  const { readdir } = await import('node:fs/promises');
  const appDir = new URL('../../apps/platform-web/app/', import.meta.url);
  const files = (await readdir(appDir)).filter((f) => f.endsWith('.tsx'));
  assert.ok(files.includes('installer-panel.tsx'));
  for (const file of files) {
    const content = await readFile(new URL(file, appDir), 'utf8');
    const lines = content.split('\n');
    lines.forEach((line, idx) => {
      if (/\buse(Effect|State|Ref|Memo|Callback)\s*\(/.test(line)) {
        const indent = line.length - line.trimStart().length;
        assert.ok(
          indent <= 2,
          `${file}:${idx + 1} has nested hook call (indent=${indent}): ${line.trim()}`
        );
      }
    });
  }
});
