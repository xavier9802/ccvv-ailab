#!/usr/bin/env node
import { readFile, stat } from 'node:fs/promises';
import { resolve } from 'node:path';
import { buildAppZip, inspectAppZip } from '../packages/contracts/app-zip.mjs';

const fail = (code) => {
  throw Error(code);
};

async function main() {
  const [command, ...args] = process.argv.slice(2);

  if (command === 'pack') {
    const [stageArg, manifestArg, outArg, ...extra] = args;
    if (!stageArg || !manifestArg || !outArg || extra.length) {
      fail('USAGE: app-zip pack STAGE MANIFEST_JSON OUTPUT.zip');
    }

    const source = JSON.parse(await readFile(resolve(manifestArg), 'utf8'));
    const isLegacyV1 = source.format === 1 && source.platform === '0.7.x';
    const isLegacyNpkg3 = source.platform === '0.5.x' && source.format === undefined && source.runtimeDigest;

    let manifest = source;
    let format;
    if (isLegacyV1) {
      if (source.kind !== 'native' || source.database !== undefined || source.storage !== undefined || source.dbSchema !== undefined) {
        fail('APP_ZIP_STATEFUL_PROFILE_REQUIRES_SIGNED_NPKG3');
      }
      format = 1;
    } else if (isLegacyNpkg3) {
      if (source.kind !== 'native' || source.database !== undefined || source.storage !== undefined || source.dbSchema !== undefined) {
        fail('APP_ZIP_STATEFUL_PROFILE_REQUIRES_SIGNED_NPKG3');
      }
      manifest = {
        format: 1,
        id: source.id,
        slug: source.slug,
        version: source.version,
        name: source.name,
        description: source.description,
        kind: 'native',
        basePath: source.basePath,
        platform: '0.7.x',
        runtime: source.runtime,
        runtimeDigest: source.runtimeDigest,
        entrypoint: source.entrypoint,
        arch: source.arch,
        memoryMiB: source.memoryMiB,
        cpu: source.cpu,
        stateless: source.stateless,
        pwa: source.pwa,
        ...(source.configuration ? { configuration: source.configuration } : {}),
      };
      format = 1;
    } else {
      format = 2;
    }

    const result = await buildAppZip({
      stage: resolve(stageArg),
      manifest,
      out: resolve(outArg),
      format,
    });
    process.stdout.write(JSON.stringify({ ...result, output: resolve(outArg) }, null, 2) + '\n');
    return;
  }

  if (command === 'inspect') {
    const [path, ...extra] = args;
    if (!path || extra.length) {
      fail('USAGE: app-zip inspect PACKAGE.zip');
    }
    const info = await inspectAppZip(resolve(path));
    process.stdout.write(
      JSON.stringify(
        {
          format: info.formatVersion === 2 ? 'AILAB Plugin ZIP 2.0' : 'AILAB App ZIP 1.0',
          formatVersion: info.formatVersion,
          unsigned: true,
          app: info.index.manifest,
          packageSha256: info.packageDigest,
          manifestSha256: info.manifestDigest,
          files: info.entries.length,
          expandedBytes: info.rawBytes,
          size: (await stat(resolve(path))).size,
        },
        null,
        2
      ) + '\n'
    );
    return;
  }

  fail('USAGE: app-zip pack|inspect ...');
}

main().catch((e) => {
  process.stderr.write((e?.message || 'APP_ZIP_FAILED') + '\n');
  process.exitCode = 1;
});
