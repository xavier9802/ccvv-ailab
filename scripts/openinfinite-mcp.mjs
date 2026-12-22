#!/usr/bin/env node
// OpenInfinite Agent Closed-Loop Deployment MCP Server (V1.2.0)
// Zero external dependencies; standard MCP JSON-RPC 2.0 over stdio (newline-delimited).
// Works out of the box with Cursor, Claude Code, Antigravity, Windsurf, and Claude Desktop.
//
// Security invariants:
//   - Server & deploy token default to OPENINFINITE_SERVER / AILAB_SERVER and
//     OPENINFINITE_DEPLOY_TOKEN / AILAB_DEPLOY_TOKEN environment variables so secrets
//     never need to appear in prompts or tool logs.
//   - Single-app scoped tokens (`ailab_dep_*`) can only upgrade, probe, and read
//     redacted logs for their bound app; capability escalation is rejected server-side.

import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { PLATFORM_VERSION } from '../packages/contracts/version.mjs';
import {
  initPlugin,
  packPlugin,
  verifyPlugin,
  deployPlugin,
  statusPlugin,
  logsPlugin,
} from './ailab.mjs';

export const MCP_TOOLS = [
  {
    name: 'openinfinite_init',
    description:
      'Scaffold a new OpenInfinite Plugin ZIP 2.0 project — either a zero-memory static/SPA AI app (static: true, 0 MiB RAM) or a full-stack Next.js 16 standalone app.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['slug'],
      properties: {
        slug: {
          type: 'string',
          description: '2-40 lowercase alphanumeric/hyphen identifier starting with a letter (e.g. paper-cards)',
        },
        dir: { type: 'string', description: 'Target directory path (defaults to ./<slug>)' },
        name: { type: 'string', description: 'Human-readable application display name' },
        description: { type: 'string', description: 'Short application description' },
        static: {
          type: 'boolean',
          description: 'Create a zero-memory static/SPA plugin (runtime: "static", 0 MiB RAM)',
        },
        spa: { type: 'boolean', description: 'Enable HTTP 200 SPA fallback routing (static mode only)' },
        full: { type: 'boolean', description: 'Enable full starter capabilities for the chosen runtime' },
        withDb: { type: 'boolean', description: 'Enable isolated PostgreSQL database (Next.js native mode)' },
        withStorage: { type: 'boolean', description: 'Enable persistent /data storage (Next.js native mode)' },
        withAuth: { type: 'boolean', description: 'Enable OpenInfinite unified identity' },
        withAi: { type: 'boolean', description: 'Enable OpenInfinite unified AI Gateway' },
        withData: { type: 'boolean', description: 'Enable OpenInfinite Light BaaS isolated JSON document store' },
        withFiles: { type: 'boolean', description: 'Enable OpenInfinite Light BaaS sandboxed file store' },
        withPwa: { type: 'boolean', description: 'Include PWA manifest, service worker, and icon' },
      },
    },
  },
  {
    name: 'openinfinite_pack',
    description:
      'Build (optional) and package an OpenInfinite plugin project directory (Next.js standalone or static/SPA) into a validated Plugin ZIP 2.0 archive.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        dir: { type: 'string', description: 'Plugin project directory containing ailab.json (default: ".")' },
        out: { type: 'string', description: 'Optional output .zip file path' },
        staticDir: { type: 'string', description: 'Optional built static asset directory override (static mode)' },
        skipBuild: { type: 'boolean', description: 'Skip running npm/pnpm build before packing' },
        docker: { type: 'boolean', description: 'Build inside linux/amd64 Node 22 Docker container (native addons)' },
      },
    },
  },
  {
    name: 'openinfinite_verify',
    description:
      'Verify a Plugin ZIP 2.0 archive locally before uploading: checks archive integrity, manifest schema, static HTML/PWA assets, or boots standalone Next.js server to probe /api/health and /api/ready.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['zipPath'],
      properties: {
        zipPath: { type: 'string', description: 'Path to the packaged .zip archive' },
        timeoutMs: { type: 'integer', description: 'Startup probe timeout in milliseconds (default: 15000)' },
      },
    },
  },
  {
    name: 'openinfinite_deploy',
    description:
      'Pack (if directory), verify, and push an upgrade to an OpenInfinite server using the single-app scoped deploy token from OPENINFINITE_DEPLOY_TOKEN / AILAB_DEPLOY_TOKEN, then wait until deployment completes.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        target: { type: 'string', description: 'Plugin project directory or prebuilt .zip path (default: ".")' },
        server: {
          type: 'string',
          description: 'OpenInfinite server origin (defaults to OPENINFINITE_SERVER / AILAB_SERVER env)',
        },
        skipBuild: { type: 'boolean', description: 'Skip running build step when target is a directory' },
        skipVerify: { type: 'boolean', description: 'Skip local verify step before upload' },
        docker: { type: 'boolean', description: 'Use Docker linux/amd64 build when packing a directory' },
      },
    },
  },
  {
    name: 'openinfinite_status',
    description:
      'Read live runtime status, active/recent deployment jobs, resource limits, and optional HTTP /api/health & /api/ready probe results for the single app bound to the configured deploy token.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        server: {
          type: 'string',
          description: 'OpenInfinite server origin (defaults to OPENINFINITE_SERVER / AILAB_SERVER env)',
        },
        probe: { type: 'boolean', description: 'Run live health/ready/root HTTP probe (default: true)' },
      },
    },
  },
  {
    name: 'openinfinite_logs',
    description:
      'Request and retrieve read-only redacted container diagnostics, CPU/memory stats, and recent log lines for the single app bound to the configured deploy token.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        server: {
          type: 'string',
          description: 'OpenInfinite server origin (defaults to OPENINFINITE_SERVER / AILAB_SERVER env)',
        },
        lines: { type: 'integer', description: 'Maximum trailing log lines to return (1..400, default: 120)' },
        waitMs: { type: 'integer', description: 'Max milliseconds to wait for worker log collection (default: 15000)' },
      },
    },
  },
];

function resolveServerAndToken(args, env = process.env) {
  const server =
    (typeof args?.server === 'string' && args.server.trim()) ||
    env.OPENINFINITE_SERVER ||
    env.AILAB_SERVER ||
    '';
  const token =
    (typeof args?.token === 'string' && args.token.trim()) ||
    env.OPENINFINITE_DEPLOY_TOKEN ||
    env.AILAB_DEPLOY_TOKEN ||
    '';
  return { server, token };
}

function redactToken(text, token) {
  let s = String(text || '');
  if (token && token.length >= 8) {
    s = s.split(token).join('[REDACTED_DEPLOY_TOKEN]');
  }
  return s.replace(/ailab_dep_[A-Za-z0-9_-]{8,}/g, '[REDACTED_DEPLOY_TOKEN]');
}

function jsonRpcResult(id, result) {
  return { jsonrpc: '2.0', id, result };
}

function jsonRpcError(id, code, message) {
  return { jsonrpc: '2.0', id: id ?? null, error: { code, message } };
}

export async function handleMcpRequest(msg, deps = {}) {
  if (!msg || typeof msg !== 'object' || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') {
    return jsonRpcError(msg?.id, -32600, 'Invalid JSON-RPC 2.0 request');
  }

  // Notifications have no id and require no response
  if (msg.id === undefined) {
    return null;
  }

  const {
    env = process.env,
    initFn = initPlugin,
    packFn = packPlugin,
    verifyFn = verifyPlugin,
    deployFn = deployPlugin,
    statusFn = statusPlugin,
    logsFn = logsPlugin,
    fetchImpl = fetch,
  } = deps;

  if (msg.method === 'initialize') {
    const requestedVersion =
      typeof msg.params?.protocolVersion === 'string' && msg.params.protocolVersion
        ? msg.params.protocolVersion
        : '2024-11-05';
    return jsonRpcResult(msg.id, {
      protocolVersion: requestedVersion,
      capabilities: { tools: {} },
      serverInfo: { name: 'openinfinite-mcp', version: PLATFORM_VERSION },
    });
  }

  if (msg.method === 'ping') {
    return jsonRpcResult(msg.id, {});
  }

  if (msg.method === 'tools/list') {
    return jsonRpcResult(msg.id, { tools: MCP_TOOLS });
  }

  if (msg.method === 'tools/call') {
    const name = msg.params?.name;
    const args = (msg.params?.arguments && typeof msg.params.arguments === 'object') ? msg.params.arguments : {};
    const { server, token } = resolveServerAndToken(args, env);

    try {
      let data;
      if (name === 'openinfinite_init') {
        data = await initFn(args.slug, {
          dir: args.dir,
          name: args.name,
          description: args.description,
          static: Boolean(args.static),
          spa: Boolean(args.spa),
          full: Boolean(args.full),
          withDb: Boolean(args.withDb),
          withStorage: Boolean(args.withStorage),
          withAuth: Boolean(args.withAuth),
          withAi: Boolean(args.withAi),
          withData: Boolean(args.withData),
          withFiles: Boolean(args.withFiles),
          withPwa: Boolean(args.withPwa),
        });
      } else if (name === 'openinfinite_pack') {
        data = await packFn(args.dir || '.', {
          out: args.out,
          staticDir: args.staticDir,
          skipBuild: Boolean(args.skipBuild),
          docker: Boolean(args.docker),
          quietStdout: true,
        });
      } else if (name === 'openinfinite_verify') {
        data = await verifyFn(args.zipPath, {
          timeoutMs: Number.isInteger(args.timeoutMs) ? args.timeoutMs : 15000,
        });
      } else if (name === 'openinfinite_deploy') {
        data = await deployFn(args.target || '.', {
          server,
          token,
          skipBuild: Boolean(args.skipBuild),
          skipVerify: Boolean(args.skipVerify),
          docker: Boolean(args.docker),
          quietStdout: true,
          fetchImpl,
        });
      } else if (name === 'openinfinite_status') {
        data = await statusFn({
          server,
          token,
          probe: args.probe !== false,
          fetchImpl,
        });
      } else if (name === 'openinfinite_logs') {
        data = await logsFn({
          server,
          token,
          lines: Number.isInteger(args.lines) ? args.lines : 120,
          waitMs: Number.isInteger(args.waitMs) ? args.waitMs : 15000,
          fetchImpl,
        });
      } else {
        return jsonRpcError(msg.id, -32601, `Unknown tool: ${String(name)}`);
      }

      const text = redactToken(JSON.stringify(data, null, 2), token);
      const isError = data && typeof data === 'object' && data.ok === false;
      return jsonRpcResult(msg.id, {
        content: [{ type: 'text', text }],
        ...(isError ? { isError: true } : {}),
      });
    } catch (err) {
      const message = redactToken(err?.message || 'OPENINFINITE_MCP_TOOL_FAILED', token);
      return jsonRpcResult(msg.id, {
        content: [{ type: 'text', text: JSON.stringify({ ok: false, error: message }, null, 2) }],
        isError: true,
      });
    }
  }

  return jsonRpcError(msg.id, -32601, `Method not found: ${msg.method}`);
}

function startStdioServer() {
  process.env.OPENINFINITE_MCP_STDIO = '1';
  let buffer = '';
  let chain = Promise.resolve();

  const dispatch = (rawLine) => {
    const trimmed = rawLine.trim();
    if (!trimmed) return;
    chain = chain.then(async () => {
      let parsed;
      try {
        parsed = JSON.parse(trimmed);
      } catch {
        process.stdout.write(JSON.stringify(jsonRpcError(null, -32700, 'Parse error')) + '\n');
        return;
      }
      const response = await handleMcpRequest(parsed);
      if (response) {
        process.stdout.write(JSON.stringify(response) + '\n');
      }
    });
  };

  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (chunk) => {
    buffer += chunk;
    while (true) {
      // Support optional Content-Length header framing as well as newline-delimited JSON
      if (buffer.startsWith('Content-Length:')) {
        const sepIdx = buffer.indexOf('\r\n\r\n');
        if (sepIdx < 0) break;
        const header = buffer.slice(0, sepIdx);
        const match = header.match(/Content-Length:\s*(\d+)/i);
        const len = match ? Number.parseInt(match[1], 10) : 0;
        const bodyStart = sepIdx + 4;
        if (Buffer.byteLength(buffer.slice(bodyStart), 'utf8') < len) break;
        const rawBody = Buffer.from(buffer.slice(bodyStart), 'utf8').subarray(0, len).toString('utf8');
        buffer = Buffer.from(buffer.slice(bodyStart), 'utf8').subarray(len).toString('utf8');
        dispatch(rawBody);
        continue;
      }
      const nlIdx = buffer.indexOf('\n');
      if (nlIdx < 0) break;
      const line = buffer.slice(0, nlIdx);
      buffer = buffer.slice(nlIdx + 1);
      dispatch(line);
    }
  });
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (isMain) {
  startStdioServer();
}
