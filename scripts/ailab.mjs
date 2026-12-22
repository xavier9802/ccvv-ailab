#!/usr/bin/env node
// CCVV AILAB Plugin CLI (V0.8.0) — cross-platform (macOS / Windows / Linux).
// Discuz!-style simple plugin workflow:
//   ailab init <slug>   -> scaffold a ready-to-run Next.js standalone plugin
//   ailab pack [dir]    -> build (optional) + assemble + verify Plugin ZIP 2.0
//   ailab inspect <zip> -> inspect a Plugin ZIP 2.0 or App ZIP 1.0 package

import { mkdir, writeFile, readFile, rm, mkdtemp, readdir, lstat, stat, realpath, copyFile, rename, open } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { basename, join, resolve, dirname, relative, sep } from 'node:path';
import { tmpdir } from 'node:os';
import { spawn, spawnSync } from 'node:child_process';
import { createServer } from 'node:net';
import { pathToFileURL } from 'node:url';
import { buildAppZip, inspectAppZip, extractAppZip, normalizePluginManifest } from '../packages/contracts/app-zip.mjs';
import { releaseDescriptor } from '../packages/contracts/marketplace.mjs';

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
        if (['dir', 'name', 'description', 'out', 'docker-image', 'static-dir', 'server', 'token', 'repo', 'timeout', 'lines', 'app'].includes(key) && next && !next.startsWith('--')) {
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

function runCommand(cmd, args, cwd, { quietStdout = false } = {}) {
  const spec = commandSpec(cmd, args);
  const muteStdout = quietStdout || process.env.OPENINFINITE_MCP_STDIO === '1';
  const res = spawnSync(spec.cmd, spec.args, {
    cwd,
    stdio: muteStdout ? ['ignore', 'pipe', 'pipe'] : 'inherit',
    encoding: muteStdout ? 'utf8' : undefined,
    shell: spec.shell,
  });
  if (muteStdout) {
    if (res.stdout) process.stderr.write(res.stdout);
    if (res.stderr) process.stderr.write(res.stderr);
  }
  if (res.error) throw res.error;
  if (res.status !== 0) {
    const tail = muteStdout
      ? `${res.stderr || ''}\n${res.stdout || ''}`.trim().split('\n').slice(-12).join('\n')
      : '';
    fail(`COMMAND_FAILED: ${cmd} ${args.join(' ')} (exit ${res.status})${tail ? `\n${tail}` : ''}`);
  }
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

function runDockerBuild(projectDir, pm, image = 'node:22-bookworm-slim', opts = {}) {
  const args = buildDockerBuildArgs(projectDir, pm, {
    hasPackageLock: existsSync(join(projectDir, 'package-lock.json')),
    image,
  });
  runCommand('docker', args, projectDir, opts);
}

/**
 * Scaffold a zero-memory static/SPA AI plugin for OpenInfinite V1.2.0 (`runtime: "static"`).
 */
async function initStaticPlugin(slug, targetDir, { name, description, basePath, spa, withAuth, withAi, withData, withFiles, withPwa }) {
  const caps = {
    ...(withAuth ? { auth: true } : {}),
    ...(withAi ? { ai: true } : {}),
    ...(withData ? { appData: true } : {}),
    ...(withFiles ? { appFiles: true } : {}),
  };
  const ailabManifest = {
    slug,
    name,
    version: '1.0.0',
    description,
    runtime: 'static',
    ...(spa ? { spa: true } : {}),
    ...(Object.keys(caps).length ? { capabilities: caps } : {}),
  };

  await mkdir(targetDir, { recursive: true });
  await writeFile(join(targetDir, 'ailab.json'), JSON.stringify(ailabManifest, null, 2) + '\n');

  await writeFile(
    join(targetDir, 'style.css'),
    `:root{--ink:#171717;--muted:#606060;--line:#dcdcd8;--mist:#f5f5f3;--blue:#2458d3}
*{box-sizing:border-box}
body{margin:0;font-family:Inter,'Noto Sans CJK SC','Microsoft YaHei',sans-serif;color:var(--ink);background:#fff;line-height:1.6}
main{max-width:780px;margin:0 auto;padding:32px 20px 64px}
header{display:flex;justify-content:space-between;align-items:center;gap:16px;border-bottom:1px solid var(--line);padding-bottom:16px;margin-bottom:24px;flex-wrap:wrap}
h1{margin:0;font-size:26px;letter-spacing:-.03em}
.muted{color:var(--muted);font-size:13px}
.card{border:1px solid var(--line);border-radius:10px;padding:18px;margin-bottom:18px;background:#fff}
.row{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
input,textarea{font:inherit;border:1px solid var(--line);border-radius:6px;padding:9px 11px;width:100%}
button,.btn{display:inline-flex;align-items:center;justify-content:center;border:1px solid var(--ink);background:var(--ink);color:#fff;border-radius:6px;padding:8px 14px;font:inherit;font-size:13px;font-weight:600;cursor:pointer;text-decoration:none}
button.light,.btn.light{background:#fff;color:var(--ink);border-color:var(--line)}
pre{background:var(--mist);border:1px solid var(--line);border-radius:8px;padding:12px;white-space:pre-wrap;overflow-wrap:anywhere;font-size:13px}
ul{list-style:none;padding:0;margin:12px 0 0;display:grid;gap:8px}
li{display:flex;justify-content:space-between;align-items:center;gap:10px;padding:10px 12px;border:1px solid var(--line);border-radius:8px}
`
  );

  await writeFile(
    join(targetDir, 'index.html'),
    `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${name}</title>
  ${withPwa ? `<link rel="manifest" href="${basePath}/manifest.webmanifest" />` : ''}
  <link rel="stylesheet" href="./style.css" />
</head>
<body>
  <main>
    <header>
      <div>
        <h1>${name}</h1>
        <div class="muted">${description} · 零内存静态应用 (<code>${basePath}</code>)</div>
      </div>
      <div id="auth-bar" class="row"><span class="muted">检测登录态…</span></div>
    </header>
    ${withAi ? `<section class="card"><h2>AI 助手</h2><textarea id="ai-prompt" rows="3" placeholder="输入问题，直连 OpenInfinite 统一 AI 网关…"></textarea><div class="row" style="margin-top:10px"><button id="ai-send" type="button">发送（流式）</button></div><pre id="ai-out" hidden></pre></section>` : ''}
    ${withData ? `<section class="card"><h2>云端轻数据（多端同步）</h2><div class="row"><input id="note-input" placeholder="记录一条云端笔记…" /><button id="note-add" type="button">保存</button></div><ul id="note-list"></ul></section>` : ''}
    ${withFiles ? `<section class="card"><h2>私人轻文件</h2><div class="row"><input id="file-input" type="file" /><button id="file-upload" type="button">上传</button></div><ul id="file-list"></ul></section>` : ''}
  </main>
  <script src="/sdk/openinfinite.js"></script>
  <script src="./app.js"></script>
</body>
</html>
`
  );

  await writeFile(
    join(targetDir, 'app.js'),
    `(async function () {
  const oi = window.OpenInfinite.createClient({ app: ${JSON.stringify(slug)} });
  const authBar = document.getElementById('auth-bar');

  async function initAuth() {
    try {
      const info = await oi.auth.me();
      if (info.authenticated) {
        authBar.innerHTML = '<span class="muted">已登录：<b>' + info.user.name + '</b></span>';
      } else {
        authBar.innerHTML = '<a class="btn" href="' + info.loginUrl + '">登录平台账号</a>';
      }
      return info.authenticated;
    } catch {
      authBar.innerHTML = '<span class="muted">本地离线预览模式</span>';
      return false;
    }
  }

  const loggedIn = await initAuth();
${withAi ? `
  const aiBtn = document.getElementById('ai-send');
  const aiInput = document.getElementById('ai-prompt');
  const aiOut = document.getElementById('ai-out');
  aiBtn?.addEventListener('click', async () => {
    const text = (aiInput.value || '').trim();
    if (!text) return;
    aiOut.hidden = false;
    aiOut.textContent = '';
    aiBtn.disabled = true;
    try {
      await oi.ai.stream([{ role: 'user', content: text }], (delta) => {
        aiOut.textContent += delta;
      });
    } catch (e) {
      aiOut.textContent = '调用失败：' + (e.code || e.message);
    } finally {
      aiBtn.disabled = false;
    }
  });` : ''}
${withData ? `
  const notes = oi.db.collection('notes');
  const noteInput = document.getElementById('note-input');
  const noteList = document.getElementById('note-list');
  async function refreshNotes() {
    if (!loggedIn) return;
    const res = await notes.list({ limit: 50 });
    noteList.innerHTML = '';
    for (const item of res.items) {
      const li = document.createElement('li');
      const span = document.createElement('span');
      span.textContent = item.data?.text || '';
      const del = document.createElement('button');
      del.className = 'light';
      del.textContent = '删除';
      del.onclick = async () => { await notes.remove(item.id); await refreshNotes(); };
      li.append(span, del);
      noteList.append(li);
    }
  }
  document.getElementById('note-add')?.addEventListener('click', async () => {
    const text = (noteInput.value || '').trim();
    if (!text) return;
    await notes.create({ text });
    noteInput.value = '';
    await refreshNotes();
  });
  await refreshNotes().catch(() => {});` : ''}
${withFiles ? `
  const fileInput = document.getElementById('file-input');
  const fileList = document.getElementById('file-list');
  async function refreshFiles() {
    if (!loggedIn) return;
    const res = await oi.files.list();
    fileList.innerHTML = '';
    for (const f of res.files) {
      const li = document.createElement('li');
      const a = document.createElement('a');
      a.href = f.url;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.textContent = f.name + ' (' + Math.ceil(f.size / 1024) + ' KB)';
      const del = document.createElement('button');
      del.className = 'light';
      del.textContent = '删除';
      del.onclick = async () => { await oi.files.remove(f.id); await refreshFiles(); };
      li.append(a, del);
      fileList.append(li);
    }
  }
  document.getElementById('file-upload')?.addEventListener('click', async () => {
    const f = fileInput.files?.[0];
    if (!f) return;
    await oi.files.upload(f);
    fileInput.value = '';
    await refreshFiles();
  });
  await refreshFiles().catch(() => {});` : ''}
})();
`
  );

  if (withPwa) {
    await writeFile(
      join(targetDir, 'manifest.webmanifest'),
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
      join(targetDir, 'sw.js'),
      `self.addEventListener('install', () => self.skipWaiting());\nself.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));\n`
    );
    await writeFile(
      join(targetDir, 'icon.svg'),
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="16" fill="#171717"/><text x="32" y="42" text-anchor="middle" fill="#fff" font-size="28" font-family="sans-serif">${slug[0].toUpperCase()}</text></svg>\n`
    );
  }

  await writeFile(
    join(targetDir, 'README.md'),
    `# ${name}\n\nOpenInfinite 零内存静态插件（路由 \`${basePath}\`，常驻内存 0 MiB）。\n\n## 打包与校验\n\n\`\`\`sh\nnode /path/to/ccvv-ailab/scripts/ailab.mjs pack .\nnode /path/to/ccvv-ailab/scripts/ailab.mjs verify ./dist/${slug}-1.0.0.zip\n\`\`\`\n`
  );

  return { dir: targetDir, slug, name, basePath, runtime: 'static', manifest: ailabManifest };
}

/**
 * Scaffold a Discuz!-style minimal Next.js or zero-memory static plugin project.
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
  const description = (options.description || `${name} — OpenInfinite 插件应用`).trim();
  const full = Boolean(options.full);
  const basePath = `/apps/${slug}`;

  if (options.static) {
    return initStaticPlugin(slug, targetDir, {
      name,
      description,
      basePath,
      spa: Boolean(options.spa),
      withAuth: full || Boolean(options.withAuth),
      withAi: full || Boolean(options.withAi),
      withData: full || Boolean(options.withData),
      withFiles: full || Boolean(options.withFiles),
      withPwa: full || Boolean(options.withPwa),
    });
  }

  const withDb = full || Boolean(options.withDb);
  const withStorage = Boolean(options.withStorage);
  const withAuth = full || Boolean(options.withAuth);
  const withAi = full || Boolean(options.withAi);
  const withData = Boolean(options.withData);
  const withFiles = Boolean(options.withFiles);
  const withPwa = full || Boolean(options.withPwa);

  const ailabManifest = {
    slug,
    name,
    version: '1.0.0',
    description,
    ...(withDb || withStorage || withAuth || withAi || withData || withFiles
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
            ...(withAuth ? { auth: true } : {}),
            ...(withAi ? { ai: true } : {}),
            ...(withData ? { appData: true } : {}),
            ...(withFiles ? { appFiles: true } : {}),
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

  if (withAuth) {
    await mkdir(join(targetDir, 'lib'), { recursive: true });
    for (const seg of ['login', 'callback', 'me', 'logout']) {
      await mkdir(join(targetDir, 'app', 'api', 'ailab', seg), { recursive: true });
    }
    await writeFile(
      join(targetDir, 'lib', 'ailab-auth.ts'),
      `import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';

export type AilabAuthClient = {
  clientId: string;
  clientSecret: string;
  issuer: string;
  internalIssuer: string;
  redirectUri: string;
  authorizeUrl: string;
  tokenUrl: string;
  profileUrl: string;
  revokeUrl: string;
};

export type AilabUser = {
  sub: string;
  name: string;
  appId: string;
  role: 'member' | 'manager';
  exp: number;
};

export const SESSION_COOKIE = 'ailab_app_session';
export const PENDING_COOKIE = 'ailab_app_pending';

export function loadAuthClient(): AilabAuthClient | null {
  const file = process.env.AILAB_AUTH_FILE || '/run/ailab-auth/client.json';
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as AilabAuthClient;
  } catch {
    return null;
  }
}

export function createPkcePair() {
  const state = randomBytes(32).toString('base64url');
  const verifier = randomBytes(32).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  return { state, verifier, challenge };
}

export function signPayload(payload: object, secret: string): string {
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = createHmac('sha256', secret).update(encoded).digest('base64url');
  return \`\${encoded}.\${sig}\`;
}

export function verifyPayload<T>(token: string | undefined, secret: string): T | null {
  if (!token || !token.includes('.')) return null;
  const [encoded, sig] = token.split('.');
  if (!encoded || !sig) return null;
  const expected = createHmac('sha256', secret).update(encoded).digest('base64url');
  if (sig.length !== expected.length || !timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return null;
  try {
    return JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as T;
  } catch {
    return null;
  }
}

export function readCookie(req: Request, name: string): string | undefined {
  return req.headers
    .get('cookie')
    ?.split(';')
    .map((x) => x.trim())
    .find((x) => x.startsWith(name + '='))
    ?.slice(name.length + 1);
}
`
    );

    await writeFile(
      join(targetDir, 'app', 'api', 'ailab', 'login', 'route.ts'),
      `import { NextResponse } from 'next/server';
import { createPkcePair, loadAuthClient, PENDING_COOKIE, signPayload } from '../../../../lib/ailab-auth';

export const dynamic = 'force-dynamic';

export async function GET() {
  const client = loadAuthClient();
  if (!client) {
    return NextResponse.json({ error: 'AILAB_AUTH_NOT_PROVISIONED' }, { status: 503 });
  }
  const { state, verifier, challenge } = createPkcePair();
  const target = new URL(client.authorizeUrl);
  target.searchParams.set('clientId', client.clientId);
  target.searchParams.set('redirectUri', client.redirectUri);
  target.searchParams.set('state', state);
  target.searchParams.set('challenge', challenge);

  const res = NextResponse.redirect(target.href, 302);
  const pending = signPayload({ state, verifier, exp: Date.now() + 300_000 }, client.clientSecret);
  res.cookies.set(PENDING_COOKIE, pending, {
    httpOnly: true,
    sameSite: 'lax',
    secure: client.issuer.startsWith('https://'),
    path: process.env.AILAB_BASE_PATH || ${JSON.stringify(basePath)},
    maxAge: 300,
  });
  return res;
}
`
    );

    await writeFile(
      join(targetDir, 'app', 'api', 'ailab', 'callback', 'route.ts'),
      `import { NextResponse } from 'next/server';
import {
  loadAuthClient,
  PENDING_COOKIE,
  readCookie,
  SESSION_COOKIE,
  signPayload,
  verifyPayload,
} from '../../../../lib/ailab-auth';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const client = loadAuthClient();
  if (!client) {
    return NextResponse.json({ error: 'AILAB_AUTH_NOT_PROVISIONED' }, { status: 503 });
  }
  const url = new URL(req.url);
  const code = url.searchParams.get('code');
  const state = url.searchParams.get('state');
  const pending = verifyPayload<{ state: string; verifier: string; exp: number }>(
    readCookie(req, PENDING_COOKIE),
    client.clientSecret
  );
  if (!code || !state || !pending || pending.exp < Date.now() || pending.state !== state) {
    return NextResponse.json({ error: 'INVALID_SSO_STATE' }, { status: 400 });
  }

  const tokenRes = await fetch(client.tokenUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      clientId: client.clientId,
      clientSecret: client.clientSecret,
      code,
      verifier: pending.verifier,
      redirectUri: client.redirectUri,
    }),
  });
  if (!tokenRes.ok) {
    return NextResponse.json({ error: 'SSO_TOKEN_EXCHANGE_FAILED' }, { status: 401 });
  }
  const data = (await tokenRes.json()) as {
    profile: { sub: string; name: string; appId: string; role: 'member' | 'manager' };
  };
  const basePath = process.env.AILAB_BASE_PATH || ${JSON.stringify(basePath)};
  const sessionToken = signPayload({ ...data.profile, exp: Date.now() + 8 * 3600_000 }, client.clientSecret);
  const res = NextResponse.redirect(new URL(basePath + '/', client.issuer), 302);
  res.cookies.delete({ name: PENDING_COOKIE, path: basePath });
  res.cookies.set(SESSION_COOKIE, sessionToken, {
    httpOnly: true,
    sameSite: 'lax',
    secure: client.issuer.startsWith('https://'),
    path: basePath,
    maxAge: 8 * 3600,
  });
  return res;
}
`
    );

    await writeFile(
      join(targetDir, 'app', 'api', 'ailab', 'me', 'route.ts'),
      `import { NextResponse } from 'next/server';
import { AilabUser, loadAuthClient, readCookie, SESSION_COOKIE, verifyPayload } from '../../../../lib/ailab-auth';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const client = loadAuthClient();
  if (!client) return NextResponse.json({ user: null });
  const user = verifyPayload<AilabUser>(readCookie(req, SESSION_COOKIE), client.clientSecret);
  if (!user || user.exp < Date.now()) return NextResponse.json({ user: null });
  return NextResponse.json({ user: { sub: user.sub, name: user.name, role: user.role } });
}
`
    );

    await writeFile(
      join(targetDir, 'app', 'api', 'ailab', 'logout', 'route.ts'),
      `import { NextResponse } from 'next/server';
import { SESSION_COOKIE } from '../../../../lib/ailab-auth';

export const dynamic = 'force-dynamic';

export async function POST() {
  const basePath = process.env.AILAB_BASE_PATH || ${JSON.stringify(basePath)};
  const res = NextResponse.json({ ok: true });
  res.cookies.delete({ name: SESSION_COOKIE, path: basePath });
  return res;
}
`
    );
  }

  if (withAi) {
    await mkdir(join(targetDir, 'lib'), { recursive: true });
    await writeFile(
      join(targetDir, 'lib', 'ailab-ai.ts'),
      `import { readFileSync } from 'node:fs';

export type AilabAiClientConfig = {
  appId: string;
  baseUrl: string;
  apiKey: string;
  defaultModel: string;
};

export function loadAiClient(): AilabAiClientConfig | null {
  const file = process.env.AILAB_AI_FILE || '/run/ailab-ai/client.json';
  try {
    const raw = JSON.parse(readFileSync(file, 'utf8')) as AilabAiClientConfig;
    return raw?.baseUrl && raw?.apiKey ? raw : null;
  } catch {
    return null;
  }
}

export async function chatCompletion(messages: { role: string; content: string }[], model?: string) {
  const cfg = loadAiClient();
  if (!cfg) throw new Error('AILAB_AI_NOT_PROVISIONED');
  const res = await fetch(\`\${cfg.baseUrl}/chat/completions\`, {
    method: 'POST',
    headers: {
      Authorization: \`Bearer \${cfg.apiKey}\`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ model: model || cfg.defaultModel || 'default', messages }),
  });
  if (!res.ok) throw new Error(\`AILAB_AI_HTTP_\${res.status}\`);
  return res.json();
}
`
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

  // Zero-memory static/SPA plugin packaging path (`runtime: "static"` / `kind: "static"`)
  if (normalized.kind === 'static') {
    const pkgPath = join(projectDir, 'package.json');
    let hasBuildScript = false;
    if (existsSync(pkgPath)) {
      try {
        const pkg = JSON.parse(await readFile(pkgPath, 'utf8'));
        hasBuildScript = typeof pkg?.scripts?.build === 'string' && pkg.scripts.build.trim().length > 0;
      } catch {}
    }
    if (hasBuildScript && !options.skipBuild) {
      const pm = detectPackageManager(projectDir);
      runCommand(pm, ['run', 'build'], projectDir, { quietStdout: Boolean(options.quietStdout) });
    }

    const workRoot = await mkdtemp(join(tmpdir(), 'ailab-pack-static-'));
    try {
      const stageDir = join(workRoot, 'stage');
      const payloadDir = join(stageDir, 'payload');
      const projectReal = await realpath(projectDir);

      let sourceDir = null;
      if (typeof options.staticDir === 'string' && options.staticDir.trim()) {
        sourceDir = resolve(projectDir, options.staticDir.trim());
      } else {
        for (const candidate of ['dist', 'out', 'build']) {
          const p = join(projectDir, candidate);
          if (existsSync(join(p, 'index.html'))) {
            sourceDir = p;
            break;
          }
        }
      }

      if (sourceDir) {
        const sourceReal = await realpath(sourceDir);
        if (!existsSync(join(sourceReal, 'index.html'))) {
          fail(`AILAB_STATIC_INDEX_MISSING: 未找到 ${sourceDir}/index.html`);
        }
        await copyTreeSafe(sourceReal, sourceReal, payloadDir);
      } else {
        if (!existsSync(join(projectReal, 'index.html'))) {
          fail('AILAB_STATIC_INDEX_MISSING: 静态插件必须在根目录或 dist/out/build 中包含 index.html');
        }
        await mkdir(payloadDir, { recursive: true });
        const skipRoot = new Set([
          'ailab.json',
          'manifest.json',
          'sbom.spdx.json',
          'licenses',
          'dist',
          'node_modules',
          'README.md',
          'package.json',
          'package-lock.json',
          'pnpm-lock.yaml',
          'yarn.lock',
          '.gitignore',
        ]);
        for (const name of (await readdir(projectReal)).sort()) {
          if (isSkippedName(name) || skipRoot.has(name) || name.endsWith('.zip')) continue;
          const srcChild = join(projectReal, name);
          const st = await lstat(srcChild);
          let realChild = srcChild;
          if (st.isSymbolicLink()) {
            realChild = await realpath(srcChild);
            if (realChild !== projectReal && !realChild.startsWith(projectReal + sep)) {
              fail('AILAB_SYMLINK_ESCAPE');
            }
          }
          const targetStat = await stat(realChild);
          if (targetStat.isDirectory()) {
            await copyTreeSafe(projectReal, realChild, join(payloadDir, name));
          } else if (targetStat.isFile()) {
            await copyFile(realChild, join(payloadDir, name));
          }
        }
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

      const finalOut = resolve(options.out || join(projectDir, 'dist', `${normalized.slug}-${normalized.version}.zip`));
      await mkdir(dirname(finalOut), { recursive: true });
      const tempOut = join(workRoot, `${normalized.slug}-${normalized.version}.zip`);

      const packed = await buildAppZip({
        stage: stageDir,
        manifest: rawManifest,
        out: tempOut,
        format: 2,
        ignoreJunk: true,
      });

      await rm(finalOut, { force: true });
      await copyFile(tempOut, finalOut).catch(async () => {
        await rename(tempOut, finalOut);
      });

      return { ...packed, output: finalOut, runtime: 'static' };
    } finally {
      await rm(workRoot, { recursive: true, force: true });
    }
  }

  const pm = detectPackageManager(projectDir);
  if (!options.skipBuild) {
    if (options.docker) {
      runDockerBuild(projectDir, pm, options.dockerImage || 'node:22-bookworm-slim', {
        quietStdout: Boolean(options.quietStdout),
      });
    } else {
      runCommand(pm, ['run', 'build'], projectDir, { quietStdout: Boolean(options.quietStdout) });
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

/**
 * Generate a GitHub Release `ailab-release.json` (format 2) descriptor for a Plugin ZIP 2.0 archive
 * so teams can distribute plugins through AILAB's marketplace.
 */
export async function generateReleaseDescriptor(zipPathArg, { repository, out } = {}) {
  const zipPath = resolve(zipPathArg);
  const info = await inspectAppZip(zipPath);
  if (info.formatVersion !== 2) {
    fail('AILAB_RELEASE_DESCRIPTOR_REQUIRES_PLUGIN_V2');
  }
  const m = info.index.manifest;
  const st = await lstat(zipPath);
  const descriptor = releaseDescriptor({
    format: 2,
    repository,
    tag: `v${m.version}`,
    asset: basename(zipPath),
    appId: m.id,
    version: m.version,
    name: m.name,
    description: m.description || '',
    kind: m.kind,
    keyId: info.keyId,
    sha256: info.packageDigest,
    manifestDigest: info.manifestDigest,
    size: st.size,
    configuration: m.configuration ?? [],
  });
  if (out) {
    const outPath = resolve(out);
    await mkdir(dirname(outPath), { recursive: true });
    await writeFile(outPath, JSON.stringify(descriptor, null, 2) + '\n');
    return { descriptor, output: outPath };
  }
  return { descriptor };
}

function getFreePort() {
  return new Promise((resolvePort, rejectPort) => {
    const srv = createServer();
    srv.unref();
    srv.on('error', rejectPort);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      srv.close(() => resolvePort(port));
    });
  });
}

/**
 * Extract a Plugin ZIP 2.0 archive, boot its standalone server on an ephemeral loopback port,
 * and verify /api/health, /api/ready (if database), root route, and PWA assets before upload.
 */
export async function verifyPlugin(zipPathArg, { timeoutMs = 15000, allowHostNativeBins = false } = {}) {
  const zipPath = resolve(zipPathArg);
  const info = await inspectAppZip(zipPath);
  const m = info.index.manifest;
  const checks = [];
  const stageDir = await mkdtemp(join(tmpdir(), 'ailab-verify-'));
  let child = null;
  let logs = '';

  try {
    checks.push({ name: 'zip-integrity', ok: true, detail: `format=${info.formatVersion}, kind=${m.kind}, files=${info.entries.length}` });
    const extractDir = join(stageDir, 'extracted');
    await extractAppZip(zipPath, info, extractDir);
    const payloadDir = join(extractDir, 'payload');

    if (m.kind === 'static') {
      const hasIndex = existsSync(join(payloadDir, 'index.html'));
      checks.push({ name: 'static-index', ok: hasIndex, detail: hasIndex ? 'payload/index.html present' : 'missing payload/index.html' });
      const hasReserved = existsSync(join(payloadDir, 'ailab-health.json'));
      checks.push({ name: 'static-reserved-health', ok: !hasReserved, detail: hasReserved ? 'payload/ailab-health.json is reserved' : 'clean' });
      if (m.pwa) {
        const hasManifest = existsSync(join(payloadDir, 'manifest.webmanifest'));
        const hasSw = existsSync(join(payloadDir, 'sw.js'));
        checks.push({ name: 'pwa-manifest', ok: hasManifest, detail: hasManifest ? 'present' : 'missing' });
        checks.push({ name: 'pwa-sw', ok: hasSw, detail: hasSw ? 'present' : 'missing' });
      }
      return { ok: checks.every((c) => c.ok), app: m, checks };
    }

    const badBins = await findIncompatibleNativeBinaries(payloadDir);
    if (badBins.length && !allowHostNativeBins) {
      checks.push({ name: 'linux-native-binaries', ok: false, detail: badBins.map((b) => b.path).join(', ') });
      return { ok: false, app: m, checks };
    }
    checks.push({ name: 'linux-native-binaries', ok: true, detail: badBins.length ? 'allowed-by-flag' : 'clean' });

    const entryPath = join(payloadDir, m.entrypoint || 'server.js');
    if (!existsSync(entryPath)) {
      checks.push({ name: 'entrypoint', ok: false, detail: `missing ${m.entrypoint || 'server.js'}` });
      return { ok: false, app: m, checks };
    }
    checks.push({ name: 'entrypoint', ok: true, detail: m.entrypoint || 'server.js' });

    const port = await getFreePort();
    const baseUrl = `http://127.0.0.1:${port}${m.basePath}`;
    child = spawn(process.execPath, [entryPath], {
      cwd: dirname(entryPath),
      env: {
        ...process.env,
        PORT: String(port),
        HOSTNAME: '127.0.0.1',
        NODE_ENV: 'production',
        AILAB_APP_ID: m.id,
        AILAB_APP_VERSION: m.version,
        AILAB_BASE_PATH: m.basePath,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    child.stdout.on('data', (d) => (logs += d.toString()));
    child.stderr.on('data', (d) => (logs += d.toString()));

    const deadline = Date.now() + timeoutMs;
    let healthOk = false;
    let healthDetail = 'timeout';
    while (Date.now() < deadline) {
      if (child.exitCode !== null) {
        healthDetail = `process exited (${child.exitCode}): ${logs.slice(-400)}`;
        break;
      }
      try {
        const res = await fetch(`${baseUrl}/api/health`, { signal: AbortSignal.timeout(2000) });
        if (res.status === 200) {
          const body = await res.json();
          const cc = (res.headers.get('cache-control') || '').toLowerCase();
          if (
            body?.status === 'ok' &&
            body.appId === m.id &&
            body.version === m.version &&
            body.basePath === m.basePath &&
            cc.includes('no-store')
          ) {
            healthOk = true;
            healthDetail = `200 OK (${m.id}@${m.version})`;
            break;
          }
          healthDetail = `identity/header mismatch: ${JSON.stringify(body)} cache-control=${cc}`;
          break;
        }
      } catch {}
      await new Promise((r) => setTimeout(r, 250));
    }
    checks.push({ name: 'health-probe', ok: healthOk, detail: healthDetail });
    if (!healthOk) return { ok: false, app: m, checks };

    const rootRes = await fetch(`${baseUrl}/`, { redirect: 'manual', signal: AbortSignal.timeout(4000) });
    const rootOk = rootRes.status < 500;
    checks.push({ name: 'root-route', ok: rootOk, detail: `HTTP ${rootRes.status}` });

    if (m.database === 'postgresql') {
      const readyRes = await fetch(`${baseUrl}/api/ready`, { signal: AbortSignal.timeout(4000) });
      let readyBody = null;
      try {
        readyBody = await readyRes.json();
      } catch {}
      const readyOk =
        Boolean(readyBody) &&
        readyBody.appId === m.id &&
        readyBody.version === m.version &&
        readyBody.basePath === m.basePath;
      checks.push({ name: 'ready-probe', ok: readyOk, detail: `HTTP ${readyRes.status}` });
    }

    if (m.pwa) {
      const mRes = await fetch(`http://127.0.0.1:${port}${m.pwa.manifest}`, { signal: AbortSignal.timeout(3000) });
      const swRes = await fetch(`http://127.0.0.1:${port}${m.pwa.serviceWorker}`, { signal: AbortSignal.timeout(3000) });
      checks.push({ name: 'pwa-manifest', ok: mRes.status === 200, detail: `HTTP ${mRes.status}` });
      checks.push({ name: 'pwa-sw', ok: swRes.status === 200, detail: `HTTP ${swRes.status}` });
    }

    return { ok: checks.every((c) => c.ok), app: m, checks };
  } finally {
    if (child && child.exitCode === null) {
      child.kill();
    }
    await rm(stageDir, { recursive: true, force: true }).catch(() => {});
  }
}

/**
 * One-command controlled deploy to a self-hosted AILAB server using a single-app scoped deploy token.
 */
const isValidDeployBearer = (t) => typeof t === 'string' && (t.startsWith('ailab_dep_') || t.startsWith('oi_mcp_'));

export async function deployPlugin(
  targetArg,
  {
    server,
    token,
    skipBuild = false,
    skipVerify = false,
    docker = false,
    quietStdout = false,
    chunkSize = 4 * 1024 * 1024,
    fetchImpl = fetch,
  } = {}
) {
  if (!server || !/^https?:\/\//.test(server)) fail('AILAB_DEPLOY_SERVER_REQUIRED');
  if (!isValidDeployBearer(token)) fail('AILAB_DEPLOY_TOKEN_REQUIRED');
  const origin = server.replace(/\/+$/, '');
  const targetPath = resolve(targetArg || '.');
  const st = await lstat(targetPath);

  let zipPath = targetPath;
  if (st.isDirectory()) {
    const packed = await packPlugin(targetPath, { skipBuild, docker, quietStdout: Boolean(quietStdout) });
    zipPath = packed.output;
  }

  const info = await inspectAppZip(zipPath);
  const appId = info.index.manifest.id;
  if (!skipVerify) {
    const report = await verifyPlugin(zipPath);
    if (!report.ok) {
      fail(`AILAB_VERIFY_FAILED: ${report.checks.filter((c) => !c.ok).map((c) => `${c.name}(${c.detail})`).join('; ')}`);
    }
  }

  const fileStat = await stat(zipPath);
  const authHeader = { Authorization: `Bearer ${token}` };

  const beginRes = await fetchImpl(`${origin}/api/installer`, {
    method: 'POST',
    headers: { ...authHeader, 'x-installer-action': 'begin', 'content-type': 'application/json' },
    body: JSON.stringify({ operation: 'upgrade', appId, size: fileStat.size }),
  });
  const beginJson = await beginRes.json();
  if (!beginRes.ok) fail(`AILAB_DEPLOY_BEGIN_FAILED: ${beginJson?.error || beginRes.status}`);

  const uploadId = beginJson.id;
  const fh = await open(zipPath, 'r');
  let offset = 0;
  try {
    const buf = Buffer.alloc(Math.min(chunkSize, fileStat.size));
    while (offset < fileStat.size) {
      const { bytesRead } = await fh.read(buf, 0, Math.min(buf.length, fileStat.size - offset), offset);
      if (!bytesRead) break;
      const chunkRes = await fetchImpl(`${origin}/api/installer`, {
        method: 'POST',
        headers: {
          ...authHeader,
          'x-installer-action': 'chunk',
          'x-upload-id': uploadId,
          'x-offset': String(offset),
          'content-type': 'application/octet-stream',
        },
        body: buf.subarray(0, bytesRead),
      });
      const chunkJson = await chunkRes.json();
      if (!chunkRes.ok) fail(`AILAB_DEPLOY_CHUNK_FAILED: ${chunkJson?.error || chunkRes.status}`);
      offset = chunkJson.offset;
    }
  } finally {
    await fh.close();
  }

  const submitRes = await fetchImpl(`${origin}/api/installer`, {
    method: 'POST',
    headers: { ...authHeader, 'x-installer-action': 'submit', 'content-type': 'application/json' },
    body: JSON.stringify({ id: uploadId, trusted: true }),
  });
  const submitJson = await submitRes.json();
  if (!submitRes.ok) fail(`AILAB_DEPLOY_SUBMIT_FAILED: ${submitJson?.error || submitRes.status}`);

  // Poll until terminal state
  const pollDeadline = Date.now() + 180_000;
  let finalJob = submitJson;
  while (Date.now() < pollDeadline) {
    if (['SUCCEEDED', 'FAILED', 'CANCELLED', 'NEEDS_ATTENTION'].includes(finalJob?.status)) break;
    await new Promise((r) => setTimeout(r, 2000));
    const pollRes = await fetchImpl(`${origin}/api/installer?appId=${encodeURIComponent(appId)}`, { headers: authHeader });
    if (pollRes.ok) {
      const pollJson = await pollRes.json();
      if (pollJson?.job?.id === uploadId) finalJob = pollJson.job;
    }
  }

  if (finalJob?.status !== 'SUCCEEDED') {
    fail(`AILAB_DEPLOY_${finalJob?.status || 'TIMEOUT'}: ${finalJob?.error || finalJob?.step || 'unknown'}`);
  }
  return { ok: true, appId, version: info.index.manifest.version, jobId: uploadId, status: finalJob.status };
}

/**
 * Inspect live status, recent deployment jobs, and optional live HTTP probe
 * for the single application bound to a scoped deploy token (`ailab_dep_*`).
 */
export async function statusPlugin({ server, token, appId, probe = true, fetchImpl = fetch } = {}) {
  if (!server || !/^https?:\/\//.test(server)) fail('AILAB_DEPLOY_SERVER_REQUIRED');
  if (!isValidDeployBearer(token)) fail('AILAB_DEPLOY_TOKEN_REQUIRED');
  const origin = server.replace(/\/+$/, '');
  const authHeader = { Authorization: `Bearer ${token}` };
  const qs = appId ? `?appId=${encodeURIComponent(appId)}` : '';

  const res = await fetchImpl(`${origin}/api/installer${qs}`, { headers: authHeader });
  const data = await res.json().catch(() => null);
  if (!res.ok) fail(`AILAB_STATUS_FAILED: ${data?.error || res.status}`);

  let probeResult = null;
  if (probe && data?.app) {
    const pRes = await fetchImpl(`${origin}/api/installer`, {
      method: 'POST',
      headers: { ...authHeader, 'x-installer-action': 'probe', 'content-type': 'application/json' },
      body: JSON.stringify({ appId: data.appId }),
    });
    if (pRes.ok) {
      probeResult = await pRes.json().catch(() => null);
    } else {
      const errBody = await pRes.json().catch(() => null);
      probeResult = { ok: false, error: errBody?.error || `HTTP_${pRes.status}` };
    }
  }

  return {
    ok: true,
    server: origin,
    appId: data.appId,
    app: data.app ?? null,
    activeJob: data.job ?? null,
    recentJobs: data.recentJobs ?? [],
    probe: probeResult,
  };
}

/**
 * Trigger and fetch read-only redacted container diagnostics and logs
 * for the single application bound to a scoped deploy token (`ailab_dep_*`).
 */
export async function logsPlugin({ server, token, appId, lines = 120, waitMs = 15000, pollIntervalMs = 1500, fetchImpl = fetch } = {}) {
  if (!server || !/^https?:\/\//.test(server)) fail('AILAB_DEPLOY_SERVER_REQUIRED');
  if (!isValidDeployBearer(token)) fail('AILAB_DEPLOY_TOKEN_REQUIRED');
  const origin = server.replace(/\/+$/, '');
  const authHeader = { Authorization: `Bearer ${token}` };
  const maxLines = Math.min(Math.max(Number.parseInt(String(lines || 120), 10) || 120, 1), 400);

  const reqRes = await fetchImpl(`${origin}/api/installer`, {
    method: 'POST',
    headers: { ...authHeader, 'x-installer-action': 'diagnostics', 'content-type': 'application/json' },
    body: JSON.stringify(appId ? { appId } : {}),
  });
  const reqBody = await reqRes.json().catch(() => null);
  if (!reqRes.ok) fail(`AILAB_LOGS_REQUEST_FAILED: ${reqBody?.error || reqRes.status}`);

  const requestedAtMs = Date.parse(reqBody?.requestedAt || '') || Date.now();
  const resolvedAppId = reqBody?.appId || appId || '';
  const qs = (appId || token.startsWith('oi_mcp_')) && resolvedAppId ? `?appId=${encodeURIComponent(resolvedAppId)}` : '';
  const deadline = Date.now() + Math.max(1000, waitMs);
  let latest = null;

  while (Date.now() <= deadline) {
    const pollRes = await fetchImpl(`${origin}/api/installer${qs}`, { headers: authHeader });
    if (pollRes.ok) {
      const pollJson = await pollRes.json().catch(() => null);
      if (pollJson?.diagnostics) {
        latest = pollJson.diagnostics;
        const collectedMs = Date.parse(latest.collectedAt || '') || 0;
        if (!pollJson.diagnosticPending && collectedMs >= requestedAtMs - 1000) {
          break;
        }
      }
    }
    if (Date.now() + pollIntervalMs > deadline) break;
    await new Promise((r) => setTimeout(r, pollIntervalMs));
  }

  const rawLogs = typeof latest?.logs === 'string' ? latest.logs : '';
  const trimmedLogs = rawLogs ? rawLogs.split('\n').slice(-maxLines).join('\n') : '';

  return {
    ok: Boolean(latest),
    server: origin,
    appId: reqBody?.appId ?? latest?.appId ?? null,
    collectedAt: latest?.collectedAt ?? null,
    containerStatus: latest?.containerStatus ?? 'pending',
    restartCount: latest?.restartCount ?? 0,
    stats: latest?.stats ?? null,
    logs: trimmedLogs,
    ...(latest ? {} : { note: 'DIAGNOSTICS_PENDING_WORKER_POLL' }),
  };
}

function usage() {
  return [
    'OpenInfinite / AILAB 插件 CLI (V1.2 · 支持 macOS / Windows / Linux)',
    '',
    '用法:',
    '  ailab init <slug> [--static] [--spa] [--dir <目录>] [--name <名称>] [--full] [--with-db] [--with-storage] [--with-auth] [--with-ai] [--with-data] [--with-files] [--with-pwa]',
    '  ailab pack [项目目录] [--out <输出.zip>] [--static-dir <目录>] [--skip-build] [--docker]',
    '  ailab verify <插件包.zip> [--timeout <ms>]',
    '  ailab deploy <项目目录|插件包.zip> --server <https://...> --token <ailab_dep_...> [--skip-build] [--skip-verify] [--docker]',
    '  ailab status --server <https://...> --token <ailab_dep_...> [--no-probe]',
    '  ailab logs --server <https://...> --token <ailab_dep_...> [--lines 120]',
    '  ailab inspect <插件包.zip>',
    '  ailab release-manifest <插件包.zip> --repo <owner/repo> [--out ailab-release.json]',
    '',
    '示例:',
    '  node scripts/ailab.mjs init paper-cards --static --with-ai --with-data --with-files --name "论文精读卡片"',
    '  node scripts/ailab.mjs init invoice-helper --name "发票助手" --with-db --with-auth --with-ai',
    '  node scripts/ailab.mjs pack ./paper-cards',
    '  node scripts/ailab.mjs verify ./paper-cards/dist/paper-cards-1.0.0.zip',
    '  node scripts/ailab.mjs deploy ./paper-cards --server https://ailab.example.com --token ailab_dep_xxx',
    '  node scripts/ailab.mjs status --server https://ailab.example.com --token ailab_dep_xxx',
    '  node scripts/ailab.mjs logs --server https://ailab.example.com --token ailab_dep_xxx --lines 80',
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
      static: Boolean(flags.static),
      spa: Boolean(flags.spa),
      full: Boolean(flags.full),
      withDb: Boolean(flags['with-db']),
      withStorage: Boolean(flags['with-storage']),
      withAuth: Boolean(flags['with-auth']),
      withAi: Boolean(flags['with-ai']),
      withData: Boolean(flags['with-data']),
      withFiles: Boolean(flags['with-files']),
      withPwa: Boolean(flags['with-pwa']),
    });
    process.stdout.write(JSON.stringify(result, null, 2) + '\n');
    return;
  }

  if (command === 'pack') {
    const [dir = '.'] = positional;
    const result = await packPlugin(dir, {
      out: flags.out,
      staticDir: typeof flags['static-dir'] === 'string' ? flags['static-dir'] : undefined,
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

  if (command === 'verify') {
    const [zipPath] = positional;
    if (!zipPath) fail('USAGE: ailab verify PACKAGE.zip');
    const report = await verifyPlugin(zipPath, {
      timeoutMs: typeof flags.timeout === 'string' ? Number.parseInt(flags.timeout, 10) || 15000 : 15000,
      allowHostNativeBins: Boolean(flags['allow-host-native-bins']),
    });
    process.stdout.write(JSON.stringify(report, null, 2) + '\n');
    if (!report.ok) process.exitCode = 1;
    return;
  }

  if (command === 'deploy') {
    const [target = '.'] = positional;
    const server = typeof flags.server === 'string' ? flags.server : (process.env.OPENINFINITE_SERVER || process.env.AILAB_SERVER);
    const token = typeof flags.token === 'string' ? flags.token : (process.env.OPENINFINITE_DEPLOY_TOKEN || process.env.AILAB_DEPLOY_TOKEN);
    const result = await deployPlugin(target, {
      server,
      token,
      skipBuild: Boolean(flags['skip-build']),
      skipVerify: Boolean(flags['skip-verify']),
      docker: Boolean(flags.docker),
    });
    process.stdout.write(JSON.stringify(result, null, 2) + '\n');
    return;
  }

  if (command === 'status') {
    const server = typeof flags.server === 'string' ? flags.server : (process.env.OPENINFINITE_SERVER || process.env.AILAB_SERVER);
    const token = typeof flags.token === 'string' ? flags.token : (process.env.OPENINFINITE_DEPLOY_TOKEN || process.env.AILAB_DEPLOY_TOKEN);
    const appArg = typeof flags.app === 'string' ? flags.app.trim() : '';
    const appId = appArg ? (appArg.includes('.') ? appArg : `app.ailab.${appArg}`) : undefined;
    const result = await statusPlugin({
      server,
      token,
      appId,
      probe: !flags['no-probe'],
    });
    process.stdout.write(JSON.stringify(result, null, 2) + '\n');
    return;
  }

  if (command === 'logs') {
    const server = typeof flags.server === 'string' ? flags.server : (process.env.OPENINFINITE_SERVER || process.env.AILAB_SERVER);
    const token = typeof flags.token === 'string' ? flags.token : (process.env.OPENINFINITE_DEPLOY_TOKEN || process.env.AILAB_DEPLOY_TOKEN);
    const appArg = typeof flags.app === 'string' ? flags.app.trim() : '';
    const appId = appArg ? (appArg.includes('.') ? appArg : `app.ailab.${appArg}`) : undefined;
    const result = await logsPlugin({
      server,
      token,
      appId,
      lines: typeof flags.lines === 'string' ? Number.parseInt(flags.lines, 10) || 120 : 120,
      waitMs: typeof flags.timeout === 'string' ? Number.parseInt(flags.timeout, 10) || 15000 : 15000,
    });
    process.stdout.write(JSON.stringify(result, null, 2) + '\n');
    return;
  }

  if (command === 'release-manifest') {
    const [zipPath] = positional;
    if (!zipPath || typeof flags.repo !== 'string') {
      fail('USAGE: ailab release-manifest PACKAGE.zip --repo owner/repo [--out ailab-release.json]');
    }
    const result = await generateReleaseDescriptor(zipPath, {
      repository: flags.repo,
      out: typeof flags.out === 'string' ? flags.out : undefined,
    });
    process.stdout.write(JSON.stringify(result.descriptor, null, 2) + '\n');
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
