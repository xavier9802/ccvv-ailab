#!/usr/bin/env node
// CCVV AILAB Plugin CLI (V0.8.0) — cross-platform (macOS / Windows / Linux).
// Discuz!-style simple plugin workflow:
//   ailab init <slug>   -> scaffold a ready-to-run Next.js standalone plugin
//   ailab pack [dir]    -> build (optional) + assemble + verify Plugin ZIP 2.0
//   ailab inspect <zip> -> inspect a Plugin ZIP 2.0 or App ZIP 1.0 package

import { mkdir, writeFile, readFile, rm, mkdtemp, readdir, lstat, stat, realpath, copyFile, rename, open } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join, resolve, dirname, relative, sep } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { buildAppZip, inspectAppZip, normalizePluginManifest } from '../packages/contracts/app-zip.mjs';

const SLUG_RE = /^[a-z][a-z0-9-]{1,39}$/;

const fail = (code) => {
  throw Error(code);
};

function titleFromSlug(slug) {
  return slug
    .split('-')
    .map((part) => (part ? part[0].toUpperCase() + part.slice(1) : ''))
    .join(' ');
}

function parseFlags(argv) {
  const positional = [];
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg.startsWith('--')) {
      const eq = arg.indexOf('=');
      if (eq > 0) {
        flags[arg.slice(2, eq)] = arg.slice(eq + 1);
      } else {
        const key = arg.slice(2);
        const next = argv[i + 1];
        if (['dir', 'name', 'description', 'out', 'docker-image'].includes(key) && next && !next.startsWith('--')) {
          flags[key] = next;
          i++;
        } else {
          flags[key] = true;
        }
      }
    } else {
      positional.push(arg);
    }
  }
  return { positional, flags };
}

/**
 * Inspect binary header magic bytes to detect macOS Mach-O / Windows PE binaries
 * that would fail inside Linux AMD64 containers.
 */
export async function detectBinaryFormat(filePath) {
  const f = await open(filePath, 'r');
  try {
    const buf = Buffer.alloc(4);
    const r = await f.read(buf, 0, 4, 0);
    if (r.bytesRead < 2) return 'unknown';
    if (buf[0] === 0x7f && buf[1] === 0x45 && buf[2] === 0x4c && buf[3] === 0x46) return 'elf-linux';
    if (buf[0] === 0x4d && buf[1] === 0x5a) return 'pe-windows';
    const magic = buf.readUInt32BE(0);
    if ([0xfeedface, 0xcefaedfe, 0xfeedfacf, 0xcffaedfe, 0xcafebabe, 0xbebafeca].includes(magic)) {
      return 'macho-macos';
    }
    return 'unknown';
  } finally {
    await f.close();
  }
}

async function findIncompatibleNativeBinaries(dir, baseDir = dir, found = []) {
  const entries = await readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      await findIncompatibleNativeBinaries(full, baseDir, found);
    } else if (entry.isFile() && /\.(node|dylib|dll|so)$/i.test(entry.name)) {
      const fmt = await detectBinaryFormat(full);
      if (fmt === 'macho-macos' || fmt === 'pe-windows') {
        found.push({ path: relative(baseDir, full).split(sep).join('/'), format: fmt });
      }
    }
  }
  return found;
}

const SKIP_NAMES = new Set(['.DS_Store', 'Thumbs.db', '.git']);
const isSkippedName = (name) => SKIP_NAMES.has(name) || /^\.env(?:\.|$)/i.test(name);

async function copyTreeSafe(srcRoot, srcDir, dstDir, seen = new Set()) {
  const realSrcDir = await realpath(srcDir);
  if (realSrcDir !== srcRoot && !realSrcDir.startsWith(srcRoot + sep)) {
    fail('AILAB_SYMLINK_ESCAPE');
  }
  if (seen.has(realSrcDir)) fail('AILAB_SYMLINK_CYCLE');
  seen.add(realSrcDir);
  await mkdir(dstDir, { recursive: true });

  for (const name of (await readdir(realSrcDir)).sort()) {
    if (isSkippedName(name)) continue;
    const srcChild = join(realSrcDir, name);
    const dstChild = join(dstDir, name);
    const st = await lstat(srcChild);
    let realChild = srcChild;
    if (st.isSymbolicLink()) {
      realChild = await realpath(srcChild);
      if (realChild !== srcRoot && !realChild.startsWith(srcRoot + sep)) {
        fail('AILAB_SYMLINK_ESCAPE');
      }
    }
    const targetStat = await stat(realChild);
    if (targetStat.isDirectory()) {
      await copyTreeSafe(srcRoot, realChild, dstChild, seen);
    } else if (targetStat.isFile()) {
      await copyFile(realChild, dstChild);
    }
  }
  seen.delete(realSrcDir);
}

async function locateStandaloneEntry(standaloneDir, explicitEntrypoint) {
  if (explicitEntrypoint) {
    const full = join(standaloneDir, ...explicitEntrypoint.split('/'));
    if (!existsSync(full)) fail(`AILAB_ENTRYPOINT_NOT_FOUND: ${explicitEntrypoint}`);
    const parts = explicitEntrypoint.split('/');
    parts.pop();
    return { entrypoint: explicitEntrypoint, appSubdir: parts.join('/') };
  }

  if (existsSync(join(standaloneDir, 'server.js'))) {
    return { entrypoint: 'server.js', appSubdir: '' };
  }

  const candidates = [];
  async function scan(dir, rel = '', depth = 0) {
    if (depth > 4) return;
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      if (entry.name === 'node_modules' || entry.name === '.next' || isSkippedName(entry.name)) continue;
      const nextRel = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isFile() && entry.name === 'server.js') {
        candidates.push(nextRel);
      } else if (entry.isDirectory()) {
        await scan(join(dir, entry.name), nextRel, depth + 1);
      }
    }
  }
  await scan(standaloneDir);

  if (candidates.length !== 1) {
    fail('AILAB_STANDALONE_SERVER_NOT_FOUND');
  }
  const parts = candidates[0].split('/');
  parts.pop();
  return { entrypoint: candidates[0], appSubdir: parts.join('/') };
}

function detectPackageManager(projectDir) {
  if (existsSync(join(projectDir, 'pnpm-lock.yaml'))) return 'pnpm';
  if (existsSync(join(projectDir, 'yarn.lock'))) return 'yarn';
  return 'npm';
}

export function commandSpec(cmd, args, { platform = process.platform } = {}) {
  // Native executables like `docker` must NEVER run through cmd.exe on Windows,
  // otherwise paths with spaces and `sh -lc "... && ..."` are mangled by cmd.exe.
  // Package managers (`npm`, `pnpm`, `yarn`) are `.cmd` shims on Windows and run
  // with fixed `['run', 'build']` arguments, so shell mode is safe only for them.
  const isWindowsBatchPm = platform === 'win32' && ['npm', 'pnpm', 'yarn'].includes(cmd);
  return { cmd, args, shell: isWindowsBatchPm };
}

function runCommand(cmd, args, cwd) {
  const spec = commandSpec(cmd, args);
  const res = spawnSync(spec.cmd, spec.args, {
    cwd,
    stdio: 'inherit',
    shell: spec.shell,
  });
  if (res.error) throw res.error;
  if (res.status !== 0) fail(`COMMAND_FAILED: ${cmd} ${args.join(' ')} (exit ${res.status})`);
}

export function buildDockerBuildArgs(projectDir, pm, { hasPackageLock = false, image = 'node:22-bookworm-slim' } = {}) {
  const installCmd =
    pm === 'pnpm'
      ? 'corepack enable && pnpm install --frozen-lockfile && pnpm run build'
      : pm === 'yarn'
        ? 'corepack enable && yarn install --frozen-lockfile && yarn build'
        : hasPackageLock
          ? 'npm ci && npm run build'
          : 'npm install && npm run build';

  return [
    'run',
    '--rm',
    '--platform',
    'linux/amd64',
    '-v',
    `${resolve(projectDir)}:/work`,
    '-w',
    '/work',
    image,
    'sh',
    '-lc',
    installCmd,
  ];
}

function runDockerBuild(projectDir, pm, image = 'node:22-bookworm-slim') {
  const args = buildDockerBuildArgs(projectDir, pm, {
    hasPackageLock: existsSync(join(projectDir, 'package-lock.json')),
    image,
  });
  runCommand('docker', args, projectDir);
}

/**
 * Scaffold a Discuz!-style minimal Next.js plugin project for AILAB V0.8.0.
 */
export async function initPlugin(slug, options = {}) {
  if (!SLUG_RE.test(slug || '')) {
    fail('AILAB_INVALID_SLUG: slug 必须为 2-40 位小写字母/数字/连字符，且以字母开头');
  }

  const targetDir = resolve(options.dir || slug);
  if (existsSync(targetDir) && (await readdir(targetDir)).length > 0) {
    fail(`AILAB_TARGET_NOT_EMPTY: ${targetDir}`);
  }

  const name = (options.name || titleFromSlug(slug)).trim();
  const description = (options.description || `${name} — CCVV AILAB 插件应用`).trim();
  const withDb = Boolean(options.withDb);
  const withStorage = Boolean(options.withStorage);
  const withPwa = Boolean(options.withPwa);
  const basePath = `/apps/${slug}`;

  const ailabManifest = {
    slug,
    name,
    version: '1.0.0',
    description,
    ...(withDb || withStorage
      ? {
          capabilities: {
            ...(withDb
              ? {
                  database: true,
                  dbSchema: {
                    dataVersion: '1',
                    migrations: [
                      {
                        revision: 1,
                        operations: [
                          {
                            kind: 'createTable',
                            table: 'items',
                            primaryKey: 'id',
                            columns: [
                              { name: 'id', type: 'uuid', nullable: false },
                              { name: 'title', type: 'text', nullable: false },
                              { name: 'created_at', type: 'timestamptz', nullable: false },
                            ],
                          },
                        ],
                      },
                    ],
                  },
                }
              : {}),
            ...(withStorage ? { storage: true } : {}),
          },
        }
      : {}),
  };

  await mkdir(join(targetDir, 'app', 'api', 'health'), { recursive: true });
  if (withDb) await mkdir(join(targetDir, 'app', 'api', 'ready'), { recursive: true });
  await mkdir(join(targetDir, 'public'), { recursive: true });

  await writeFile(join(targetDir, 'ailab.json'), JSON.stringify(ailabManifest, null, 2) + '\n');

  await writeFile(
    join(targetDir, 'package.json'),
    JSON.stringify(
      {
        name: `ailab-plugin-${slug}`,
        version: '1.0.0',
        private: true,
        scripts: {
          dev: 'next dev --port 3000',
          build: 'next build',
          start: 'next start --port 3000',
        },
        dependencies: {
          next: '16.5.0',
          react: '19.3.1',
          'react-dom': '19.3.1',
          ...(withDb ? { postgres: '3.4.5' } : {}),
        },
        devDependencies: {
          typescript: '5.9.3',
          '@types/node': '22.15.30',
          '@types/react': '19.2.2',
          '@types/react-dom': '19.2.2',
        },
      },
      null,
      2
    ) + '\n'
  );

  await writeFile(
    join(targetDir, 'next.config.mjs'),
    `/** @type {import('next').NextConfig} */\nconst nextConfig = {\n  output: 'standalone',\n  basePath: ${JSON.stringify(basePath)},\n  images: { unoptimized: true },\n  outputFileTracingExcludes: {\n    '*': ['node_modules/sharp/**', 'node_modules/@img/**'],\n  },\n};\n\nexport default nextConfig;\n`
  );

  await writeFile(
    join(targetDir, 'tsconfig.json'),
    JSON.stringify(
      {
        compilerOptions: {
          target: 'ES2022',
          lib: ['dom', 'dom.iterable', 'esnext'],
          allowJs: true,
          skipLibCheck: true,
          strict: true,
          noEmit: true,
          esModuleInterop: true,
          module: 'esnext',
          moduleResolution: 'bundler',
          resolveJsonModule: true,
          isolatedModules: true,
          jsx: 'preserve',
          incremental: true,
          plugins: [{ name: 'next' }],
        },
        include: ['next-env.d.ts', '**/*.ts', '**/*.tsx', '.next/types/**/*.ts'],
        exclude: ['node_modules'],
      },
      null,
      2
    ) + '\n'
  );

  await writeFile(
    join(targetDir, 'app', 'layout.tsx'),
    `import type { ReactNode } from 'react';\n\nexport const metadata = {\n  title: ${JSON.stringify(name)},\n  description: ${JSON.stringify(description)},\n};\n\nexport default function RootLayout({ children }: { children: ReactNode }) {\n  return (\n    <html lang="zh-CN">\n      <body style={{ fontFamily: 'system-ui, sans-serif', margin: 0, padding: '2rem', color: '#0f172a' }}>\n        {children}\n      </body>\n    </html>\n  );\n}\n`
  );

  await writeFile(
    join(targetDir, 'app', 'page.tsx'),
    `export default function HomePage() {\n  return (\n    <main style={{ maxWidth: 720, margin: '0 auto' }}>\n      <h1>${name}</h1>\n      <p>${description}</p>\n      <p>运行路径：<code>${basePath}</code></p>\n    </main>\n  );\n}\n`
  );

  await writeFile(
    join(targetDir, 'app', 'api', 'health', 'route.ts'),
    `import { NextResponse } from 'next/server';\n\nexport const dynamic = 'force-dynamic';\n\nexport function GET() {\n  return NextResponse.json(\n    {\n      status: 'ok',\n      appId: process.env.AILAB_APP_ID ?? ${JSON.stringify(`app.ailab.${slug}`)},\n      version: process.env.AILAB_APP_VERSION ?? '1.0.0',\n      basePath: process.env.AILAB_BASE_PATH ?? ${JSON.stringify(basePath)},\n    },\n    { headers: { 'Cache-Control': 'no-store' } }\n  );\n}\n`
  );

  if (withDb) {
    await writeFile(
      join(targetDir, 'app', 'api', 'ready', 'route.ts'),
      `import { NextResponse } from 'next/server';\nimport postgres from 'postgres';\n\nexport const dynamic = 'force-dynamic';\n\nexport async function GET() {\n  const url = process.env.DATABASE_URL;\n  let hasDb = false;\n  if (url) {\n    const sql = postgres(url, { max: 1, connect_timeout: 3, idle_timeout: 1 });\n    try {\n      await sql\`select 1\`;\n      hasDb = true;\n    } catch {\n      hasDb = false;\n    } finally {\n      await sql.end({ timeout: 1 }).catch(() => {});\n    }\n  }\n  return NextResponse.json(\n    {\n      status: hasDb ? 'ok' : 'not_ready',\n      ready: hasDb,\n      appId: process.env.AILAB_APP_ID ?? ${JSON.stringify(`app.ailab.${slug}`)},\n      version: process.env.AILAB_APP_VERSION ?? '1.0.0',\n      basePath: process.env.AILAB_BASE_PATH ?? ${JSON.stringify(basePath)},\n    },\n    { status: hasDb ? 200 : 503, headers: { 'Cache-Control': 'no-store' } }\n  );\n}\n`
    );
  }

  if (withPwa) {
    await writeFile(
      join(targetDir, 'public', 'manifest.webmanifest'),
      JSON.stringify(
        {
          name,
          short_name: name.slice(0, 12),
          id: `${basePath}/`,
          scope: `${basePath}/`,
          start_url: `${basePath}/`,
          display: 'standalone',
          icons: [{ src: `${basePath}/icon.svg`, sizes: 'any', type: 'image/svg+xml' }],
        },
        null,
        2
      ) + '\n'
    );
    await writeFile(
      join(targetDir, 'public', 'sw.js'),
      `self.addEventListener('install', () => self.skipWaiting());\nself.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));\n`
    );
    await writeFile(
      join(targetDir, 'public', 'icon.svg'),
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="16" fill="#2563eb"/><text x="32" y="42" text-anchor="middle" fill="#fff" font-size="28" font-family="sans-serif">${slug[0].toUpperCase()}</text></svg>\n`
    );
  }

  await writeFile(join(targetDir, '.gitignore'), `node_modules/\n.next/\ndist/\n.env*\n`);

  await writeFile(
    join(targetDir, 'README.md'),
    `# ${name}\n\nCCVV AILAB 插件应用（路由 \`${basePath}\`）。\n\n## 三步开发与上线\n\n1. 安装依赖并本地调试：\n   \`\`\`sh\n   npm install\n   npm run dev\n   \`\`\`\n2. 一键打包插件 ZIP（支持 macOS / Windows / Linux）：\n   \`\`\`sh\n   node /path/to/ccvv-ailab/scripts/ailab.mjs pack .\n   \`\`\`\n   如项目引入了需要编译的原生模块（如 sharp / bcrypt），追加 \`--docker\` 即可在 Linux AMD64 容器中自动构建打包。\n3. 登录 AILAB 管理后台 → **应用安装与插件中心** → 上传生成的 \`dist/${slug}-1.0.0.zip\` → 确认安装即上线。\n`
  );

  return { dir: targetDir, slug, name, basePath, manifest: ailabManifest };
}

/**
 * Build (unless --skip-build) and pack a Next.js standalone plugin directory
 * into a ready-to-upload Plugin ZIP 2.0 archive. Works on macOS, Windows, and Linux.
 */
async function detectAdminPath(projectDir, appTargetDir) {
  for (const manifestFile of [
    join(appTargetDir, '.next', 'app-path-routes-manifest.json'),
    join(projectDir, '.next', 'app-path-routes-manifest.json'),
  ]) {
    if (existsSync(manifestFile)) {
      try {
        const routes = Object.values(JSON.parse(await readFile(manifestFile, 'utf8')));
        if (routes.includes('/manage')) return '/manage';
        if (routes.includes('/admin')) return '/admin';
      } catch {}
    }
  }
  for (const candidate of ['/manage', '/admin']) {
    const seg = candidate.slice(1);
    for (const root of ['app', join('src', 'app')]) {
      for (const ext of ['tsx', 'ts', 'jsx', 'js']) {
        if (existsSync(join(projectDir, root, seg, `page.${ext}`))) {
          return candidate;
        }
      }
    }
  }
  return undefined;
}

export async function packPlugin(projectDirArg = '.', options = {}) {
  const projectDir = resolve(projectDirArg);
  const ailabPath = join(projectDir, 'ailab.json');
  const legacyPath = join(projectDir, 'manifest.json');
  const manifestPath = existsSync(ailabPath) ? ailabPath : existsSync(legacyPath) ? legacyPath : null;
  if (!manifestPath) {
    fail(`AILAB_MANIFEST_NOT_FOUND: 请在 ${projectDir} 根目录创建 ailab.json`);
  }

  const rawManifest = JSON.parse(await readFile(manifestPath, 'utf8'));
  const normalized = normalizePluginManifest(rawManifest).manifest;

  const pm = detectPackageManager(projectDir);
  if (!options.skipBuild) {
    if (options.docker) {
      runDockerBuild(projectDir, pm, options.dockerImage || 'node:22-bookworm-slim');
    } else {
      runCommand(pm, ['run', 'build'], projectDir);
    }
  }

  const nextDir = join(projectDir, '.next');
  const standaloneDir = join(nextDir, 'standalone');
  const staticDir = join(nextDir, 'static');
  if (!existsSync(standaloneDir)) {
    fail('AILAB_STANDALONE_MISSING: 未找到 .next/standalone，请确认 next.config.* 已配置 output: "standalone"');
  }
  if (!existsSync(staticDir)) {
    fail('AILAB_STATIC_MISSING: 未找到 .next/static，请先执行构建');
  }

  const { entrypoint, appSubdir } = await locateStandaloneEntry(standaloneDir, rawManifest.entrypoint);

  const workRoot = await mkdtemp(join(tmpdir(), 'ailab-pack-'));
  try {
    const stageDir = join(workRoot, 'stage');
    const payloadDir = join(stageDir, 'payload');
    const projectReal = await realpath(projectDir);
    const standaloneReal = await realpath(standaloneDir);

    await copyTreeSafe(standaloneReal, standaloneReal, payloadDir);

    const appTargetDir = appSubdir ? join(payloadDir, ...appSubdir.split('/')) : payloadDir;
    const staticReal = await realpath(staticDir);
    await copyTreeSafe(staticReal, staticReal, join(appTargetDir, '.next', 'static'));

    const publicDir = join(projectDir, 'public');
    if (existsSync(publicDir)) {
      const publicReal = await realpath(publicDir);
      await copyTreeSafe(publicReal, publicReal, join(appTargetDir, 'public'));
    }

    const licensesDir = join(projectDir, 'licenses');
    if (existsSync(licensesDir)) {
      const licensesReal = await realpath(licensesDir);
      await copyTreeSafe(licensesReal, licensesReal, join(stageDir, 'licenses'));
    }

    const sbomPath = join(projectDir, 'sbom.spdx.json');
    if (existsSync(sbomPath)) {
      const sbomReal = await realpath(sbomPath);
      if (sbomReal !== projectReal && !sbomReal.startsWith(projectReal + sep)) {
        fail('AILAB_SYMLINK_ESCAPE');
      }
      await copyFile(sbomReal, join(stageDir, 'sbom.spdx.json'));
    }

    // Check for host-incompatible native binaries on macOS / Windows
    const badBins = await findIncompatibleNativeBinaries(payloadDir);
    if (badBins.length && !options.allowHostNativeBins) {
      const list = badBins.map((b) => `${b.path} (${b.format})`).join(', ');
      fail(
        `AILAB_NON_LINUX_NATIVE_BINARY: 检测到非 Linux 原生二进制 [${list}]。请追加 --docker 在 Linux AMD64 容器中构建打包。`
      );
    }

    const finalOut = resolve(options.out || join(projectDir, 'dist', `${normalized.slug}-${normalized.version}.zip`));
    await mkdir(dirname(finalOut), { recursive: true });
    const tempOut = join(workRoot, `${normalized.slug}-${normalized.version}.zip`);

    const detectedAdminPath =
      rawManifest.adminPath === undefined ? await detectAdminPath(projectDir, appTargetDir) : undefined;
    const manifestToEmbed = {
      ...rawManifest,
      ...(rawManifest.entrypoint ? {} : { entrypoint }),
      ...(detectedAdminPath ? { adminPath: detectedAdminPath } : {}),
    };

    const packed = await buildAppZip({
      stage: stageDir,
      manifest: manifestToEmbed,
      out: tempOut,
      format: 2,
      ignoreJunk: true,
    });

    await rm(finalOut, { force: true });
    await copyFile(tempOut, finalOut).catch(async () => {
      await rename(tempOut, finalOut);
    });

    return { ...packed, output: finalOut, entrypoint, ...(detectedAdminPath ? { adminPath: detectedAdminPath } : {}) };
  } finally {
    await rm(workRoot, { recursive: true, force: true });
  }
}

function usage() {
  return [
    'CCVV AILAB 插件 CLI (V0.8.0 · 支持 macOS / Windows / Linux)',
    '',
    '用法:',
    '  ailab init <slug> [--dir <目录>] [--name <名称>] [--with-db] [--with-storage] [--with-pwa]',
    '  ailab pack [项目目录] [--out <输出.zip>] [--skip-build] [--docker]',
    '  ailab inspect <插件包.zip>',
    '',
    '示例:',
    '  node scripts/ailab.mjs init invoice-helper --name "发票助手" --with-storage',
    '  node scripts/ailab.mjs pack ./invoice-helper',
    '  node scripts/ailab.mjs pack ./invoice-helper --docker   # 含原生 C++ 模块时使用',
    '  node scripts/ailab.mjs inspect ./invoice-helper/dist/invoice-helper-1.0.0.zip',
  ].join('\n');
}

async function main() {
  const [command, ...rest] = process.argv.slice(2);
  const { positional, flags } = parseFlags(rest);

  if (!command || command === 'help' || command === '--help' || command === '-h') {
    process.stdout.write(usage() + '\n');
    return;
  }

  if (command === 'init') {
    const [slug] = positional;
    const result = await initPlugin(slug, {
      dir: flags.dir,
      name: flags.name,
      description: flags.description,
      withDb: Boolean(flags['with-db']),
      withStorage: Boolean(flags['with-storage']),
      withPwa: Boolean(flags['with-pwa']),
    });
    process.stdout.write(JSON.stringify(result, null, 2) + '\n');
    return;
  }

  if (command === 'pack') {
    const [dir = '.'] = positional;
    const result = await packPlugin(dir, {
      out: flags.out,
      skipBuild: Boolean(flags['skip-build']),
      docker: Boolean(flags.docker),
      dockerImage: typeof flags['docker-image'] === 'string' ? flags['docker-image'] : undefined,
      allowHostNativeBins: Boolean(flags['allow-host-native-bins']),
    });
    process.stdout.write(JSON.stringify(result, null, 2) + '\n');
    return;
  }

  if (command === 'inspect') {
    const [zipPath] = positional;
    if (!zipPath) fail('USAGE: ailab inspect PACKAGE.zip');
    const info = await inspectAppZip(resolve(zipPath));
    process.stdout.write(
      JSON.stringify(
        {
          format: info.formatVersion === 2 ? 'AILAB Plugin ZIP 2.0' : 'AILAB App ZIP 1.0',
          formatVersion: info.formatVersion,
          unsigned: true,
          app: info.index.manifest,
          configMeta: info.configMeta ?? null,
          packageSha256: info.packageDigest,
          manifestSha256: info.manifestDigest,
          files: info.entries.length,
          expandedBytes: info.rawBytes,
        },
        null,
        2
      ) + '\n'
    );
    return;
  }

  fail(`UNKNOWN_COMMAND: ${command}\n\n${usage()}`);
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (isMain) {
  main().catch((e) => {
    process.stderr.write((e?.message || 'AILAB_CLI_FAILED') + '\n');
    process.exitCode = 1;
  });
}
