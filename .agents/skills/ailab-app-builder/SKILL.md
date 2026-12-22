---
name: ailab-app-builder
description: Build, modify, test, verify, deploy, and package Next.js standalone or zero-memory static AI plugin applications for OpenInfinite V1.2.1 (Plugin ZIP 2.0) using ailab.json, built-in Remote MCP (/api/mcp), and scripts/ailab.mjs. Use whenever the user describes an app idea, asks to create a new OpenInfinite app/plugin, or wants to update and package an existing app on macOS, Windows, or Linux.
---

# OpenInfinite App Builder Skill — V1.2.1 (Plugin ZIP 2.0 + Remote MCP)

## Goal

Turn the user's plain-language request into a working, tested Next.js plugin and a ready-to-upload **Plugin ZIP 2.0** (`dist/<slug>-<version>.zip`). The user should never need to worry about ZIP internals, runtime digests, SBOM bureaucracy, or signing keys. The agent owns scaffolding, implementation, testing, cross-platform packaging, and concise delivery reporting.

## Canonical references

Read in this order if you need contract details:
1. `docs/APP-DEVELOPMENT-STANDARD-V0.8.0.md` — canonical V1.0.2 developer contract (path preserved for link stability)
2. `docs/PLUGIN-ZIP-2.0.md` — Plugin ZIP 2.0 archive & manifest contract
3. `apps/platform-web/public/developer/app-zip-guide.md` — quick developer guide
4. `apps/platform-web/public/developer/ailab.example.json` — sample `ailab.json`
5. `docs/QUALITY_STANDARD.md` — performance and UI/UX quality bar
6. `sdk/native/README.md` — optional Native Runtime SDK helpers
7. `infra/selfhost/README.md` — fresh-server one-command deployment (`ailab-host.sh init`)

> **Never use V0.7.0 / App ZIP 1.0 / `native-builder.mjs` ceremonies for new apps.** Those docs are legacy compatibility archives only.

---

## Anti-Regression Guardrails (STRICTLY FORBIDDEN)

When building or updating a standard OpenInfinite V1.2.x plugin, **DO NOT**:
- **DO NOT** ask the user for a server `runtimeDigest` or put placeholder digests in `ailab.json` — the host automatically binds the approved Node.js 22 runtime image.
- **DO NOT** block packaging or ask the user to manually write `sbom.spdx.json` or `licenses/` — compliance files are optional for admin-admitted Plugin ZIP 2.0.
- **DO NOT** force PWA (`public/manifest.webmanifest`, `public/sw.js`, icons) when the user opts out, and **DO NOT** silently skip PWA without asking — always proactively ask the user whether to include PWA when creating or packaging an app if they have not stated a preference. PWA remains optional for admission and is auto-enabled when present.
- **DO NOT** run the old 4-command `native-builder.mjs doctor / prepare` + `app-zip.mjs` flow — use `scripts/ailab.mjs init` and `scripts/ailab.mjs pack`.
- **DO NOT** push signed NPKG3 / Ed25519 keys for self-hosted stateful apps or internal team distribution — Plugin ZIP 2.0 supports `capabilities.database`, `capabilities.storage`, `capabilities.auth`, `capabilities.ai`, and team GitHub Release distribution via `ailab release-manifest` (`format: 2`). Only escalate to signed NPKG3 (`format: 1`) if the user explicitly asks for multi-party public cryptographic signing.
- **DO NOT** claim the user must build on a Linux server — `scripts/ailab.mjs pack` works on macOS, Windows, and Linux (and automatically flags non-Linux native `.node` addons with the `--docker` flag).

---

## V1.2.1 baseline (Dual-Engine: Zero-Memory Static AI + Native Next.js + Remote MCP)

- **Two runtime engines** under Plugin ZIP 2.0 (`ailab.json`, accepts ABI `0.8.x`–`1.2.x`):
  1. **Zero-Memory Static / SPA (`runtime: "static"`) — recommended for lightweight personal/team AI tools**:
     - Runs on the host's shared `installer-static` Nginx (`0 MiB` incremental RAM per app). Optional `spa: true` enables zero-config HTTP 200 SPA fallback routing.
     - Scaffold with `node scripts/ailab.mjs init <slug> --static [--spa] [--with-ai] [--with-data] [--with-files] [--with-pwa]`.
     - Load `<script src="/sdk/openinfinite.js"></script>` and use `const oi = OpenInfinite.createClient()` for:
       - `oi.auth.me()` (`/api/app-sdk/me`) — same-origin logged-in user identity
       - `oi.ai.chat()` / `oi.ai.stream()` / `oi.ai.models()` / `oi.ai.embeddings()` (`/api/ai/browser/v1/*`, requires `capabilities.ai: true`; upstream LLM keys never reach the browser)
       - `oi.db.collection(name)` (`/api/app-sdk/data/*`, requires `capabilities.appData: true`; strict `(appId, userId)` isolated JSON docs)
       - `oi.files.list/upload/url/remove` (`/api/app-sdk/files/*`, requires `capabilities.appFiles: true`; sandboxed per-user files)
     - Pack with `node scripts/ailab.mjs pack .` (auto-detects `dist/` / `out/` / `build/` or packs root static files) and verify with `node scripts/ailab.mjs verify dist/<slug>-<ver>.zip`.
  2. **Native Next.js 16 Standalone (`runtime: "node22"`, default) — for stateful PostgreSQL / custom server apps**:
     - Declared memory: 128–2048 MiB; CPU: 0.1–4.0; actual admission depends on host profile (`NP_HOST_PROFILE`) and live `/proc/meminfo` `MemAvailable` guardrails.
- Fresh servers deployed via `sudo bash infra/selfhost/scripts/ailab-host.sh init` automatically verify & bind the official `ailab-node22-v1` runtime digest (`ghcr.io/xavier9802/ailab-node22-v1`) and enable Plugin ZIP 2.0 + Updater out of the box.
- **Zero-Config Remote MCP (`/api/mcp`, recommended for V1.2.1+)**: Admin creates a scoped platform Agent key (`oi_mcp_*`) once in Admin →「MCP 与开发」and runs the pure-local one-line setup command for Antigravity / Cursor / Claude Code. Agents can then directly call `openinfinite_deploy_static` (create/upgrade zero-memory static AI apps from source files in one call), `openinfinite_list_apps`, `openinfinite_status`, `openinfinite_logs`, and `openinfinite_sdk_guide` with zero local repo paths. For heavy local-build Next.js apps, use `OPENINFINITE_DEPLOY_TOKEN` (`ailab_dep_*` or opt-in `nativeUpgrade` `oi_mcp_*`) with `node scripts/ailab.mjs deploy / status / logs` or local stdio `scripts/openinfinite-mcp.mjs`. Local verification does not replace production capability and health acceptance.

## Workflow (5 Steps)

### Step 1 — Clarify minimal requirements

Translate the user's request into:
- App `slug` (lowercase `a-z0-9-`, 2–40 chars), display `name`, and core user journeys;
- **Data persistence**:
  - Local/stateless only → default (no `capabilities` needed);
  - Shared files / uploads / local JSON/SQLite-free artifacts → `capabilities.storage: true` (`--with-storage`, mounted at `process.env.APP_DATA_DIR` / `/data`);
  - Shared structured multi-user data → `capabilities.database: true` (`--with-db`, isolated PostgreSQL via `process.env.DATABASE_URL`, requires `/api/ready`);
- **Platform SSO & WeChat Login**:
  - If the plugin needs user login / roles using OpenInfinite platform accounts or **WeChat Login** → `capabilities.auth: true` (`--with-auth`, auto-provisions confidential OAuth2+PKCE credentials at `process.env.AILAB_AUTH_FILE` / `/run/ailab-auth/client.json` and scaffolds `/api/ailab/{login,callback,me,logout}`). When WeChat Login is configured in OpenInfinite Admin, every `capabilities.auth` plugin automatically inherits WeChat web/QR login and avatar with zero extra plugin code!
- **Unified AI Gateway**:
  - If the plugin uses LLMs / chat / embeddings → `capabilities.ai: true` (`--with-ai`, auto-provisions `/run/ailab-ai/client.json` at `process.env.AILAB_AI_FILE` with `{ baseUrl, apiKey, defaultModel }` speaking standard OpenAI `/v1/chat/completions` & `/v1/embeddings`, with server-side alias routing `default`/`fast`/`strong`/`embedding` and fallback). Do not request upstream API keys for platform-managed AI. Keep the app token server-side; handle missing configuration, quota and provider errors.
- **Portal display & admin entry**:
  - Optional `icon` (`"compass"`, `"🧭"`, or `"/icon.svg"`) for the portal homepage card;
  - Optional `adminPath` (e.g. `"/manage"` or `"/admin"` — automatically detected by `ailab pack` if `app/manage/page.*` or `app/admin/page.*` exists);
- **External secrets / API keys** (e.g. `OPENAI_API_KEY`, `APP_*`) → declare in `ailab.json` `config` array (never hardcode values);
- **PWA (proactively ask)** → when the user has not explicitly stated whether they want PWA, **always proactively ask** if they want to add PWA support (`public/manifest.webmanifest`, `public/sw.js`, home-screen icons, standalone launch, safe static-asset caching — especially recommended for mobile-friendly apps, frequent tools, and games). Include `--with-pwa` or add compliant PWA files once confirmed; skip cleanly if the user declines.

Do not interrogate the user with a long questionnaire. Make safe defaults, state assumptions briefly, proactively confirm whether to include PWA when unspecified, and ask at most 1–2 other high-impact questions if persistence or external APIs are genuinely ambiguous.

### Step 2 — Scaffold with `ailab init` (or inspect existing app)

For a **new** plugin, run from the AILAB repository (or invoke `scripts/ailab.mjs` by absolute path):

```sh
node scripts/ailab.mjs init <slug> --dir <targetDir> --name "<Display Name>" [--full] [--with-db] [--with-storage] [--with-auth] [--with-ai] [--with-pwa]
```

This creates a clean V1.0.0 Next.js standalone plugin (`--full` enables DB + Auth + AI + PWA in one flag) with:
- minimal `ailab.json` (`slug`, `name`, `version`, `description`, optional `icon`, `adminPath`, `capabilities`);
- `next.config.mjs` configured with `output: 'standalone'` and `basePath: '/apps/<slug>'`;
- `app/api/health/route.ts` (plus `/api/ready` if `--with-db`, `lib/ailab-auth.ts` & `/api/ailab/*` if `--with-auth`, `lib/ailab-ai.ts` if `--with-ai`);
- `package.json`, `tsconfig.json`, `app/layout.tsx`, `app/page.tsx`, `.gitignore`, `README.md`.

For an **existing** plugin, inspect its `ailab.json`, `package.json`, `next.config.*`, routes, and tests before editing. Preserve its existing `id`, `slug`, `basePath`, and data model; bump `version` (`MAJOR.MINOR.PATCH`) for any release update.

### Step 3 — Implement & keep clean engineering boundaries

Follow these rules while coding:
- **Minimal `ailab.json`**: keep only needed fields (`slug`, `name`, `version`, `description`, plus optional `icon`, `adminPath`, `config`, `capabilities`, `memoryMiB`, `cpu`). Example:
  ```json
  {
    "slug": "invoice-helper",
    "name": "发票助手",
    "version": "1.0.0",
    "description": "整理与导出团队发票",
    "icon": "compass",
    "adminPath": "/manage",
    "config": [
      {
        "name": "APP_INVOICE_REGION",
        "label": "业务区域",
        "required": false,
        "secret": false
      }
    ],
    "capabilities": {
      "storage": true,
      "database": true,
      "auth": true,
      "ai": true
    }
  }
  ```
- **Routing & Assets**: respect `basePath: '/apps/<slug>'` for internal links, API fetches, and static assets.
- **Runtime**: use Node.js Server Runtime (not Edge Runtime). Prefer Server Components; use Client Components only for interactive UI.
- **Health endpoints**:
  - `GET /apps/<slug>/api/health` → HTTP 200 with `Cache-Control: no-store` and JSON `{ status: "ok", appId, version, basePath }` (preferring `process.env.AILAB_APP_ID`, `AILAB_APP_VERSION`, `AILAB_BASE_PATH`).
  - If `capabilities.database` is enabled: `GET /apps/<slug>/api/ready` → verify DB connectivity and return HTTP 200 (or 503 if not ready) with `Cache-Control: no-store` and the **exact same identity fields** `{ status: "ok", appId, version, basePath }` (installer probes `/api/ready` with the same identity checker as `/api/health`).
- **Storage & Database**:
  - Use `process.env.APP_DATA_DIR` (container `/data`) for persistent files; never write persistent data to `/tmp` or `/app` (rootfs is read-only).
  - Use `process.env.DATABASE_URL` for PostgreSQL. You can either manage tables in app code (default `dbDataVersion: "1"` supports automatic snapshot upgrades) or declare additive migrations in `capabilities.dbSchema`.
- **Security**:
  - Never put secrets, tokens, passwords, or real database URLs into source code, `ailab.json`, `.env`, `NEXT_PUBLIC_*`, client bundles, logs, or ZIP archives.
  - Validate every API and Server Action input on the server.
  - Do not attempt to request Docker options, host paths, host ports, or platform DB access.
- **UI Quality**: responsive layout, clear loading / empty / error states, keyboard accessibility, and zero fabricated backend success states.

### Step 4 — Test locally & package with `ailab pack`

1. Install dependencies and run the project's tests / typecheck / lint:
   ```sh
   cd <targetDir>
   npm install   # or pnpm install
   npm run build # verify clean standalone production build
   ```
   Test core routes, `/api/health` (and `/api/ready` if DB is used), and API validation.

2. Package into a verified **Plugin ZIP 2.0** (works on macOS, Windows, and Linux):
   ```sh
   node /path/to/ccvv-ailab/scripts/ailab.mjs pack <targetDir>
   ```
   - `ailab pack` builds the app, merges `.next/standalone`, `.next/static`, and `public`, strips `.env*` / `.git` / `.DS_Store` / `Thumbs.db`, validates ZIP security constraints, and writes `dist/<slug>-<version>.zip`.
   - If the app has native C++ addons (e.g. `sharp`, `bcrypt`, `better-sqlite3`) and you are on macOS or Windows, `ailab pack` will detect non-Linux `.node`/`.dylib`/`.dll` binaries and stop with `AILAB_NON_LINUX_NATIVE_BINARY`. Re-run with `--docker` to compile cleanly inside `linux/amd64` Node 22:
     ```sh
     node /path/to/ccvv-ailab/scripts/ailab.mjs pack <targetDir> --docker
     ```
   - Recommended pre-upload live probe (`ailab verify` boots the packed standalone server locally and checks `/api/health`, `/api/ready`, root route, and PWA):
     ```sh
     node /path/to/ccvv-ailab/scripts/ailab.mjs verify <targetDir>/dist/<slug>-<version>.zip
     ```
   - Optional inspection check:
     ```sh
     node /path/to/ccvv-ailab/scripts/ailab.mjs inspect <targetDir>/dist/<slug>-<version>.zip
     ```
   - Optional one-command controlled upgrade (when the admin issued a single-app scoped deploy token):
     ```sh
     node /path/to/ccvv-ailab/scripts/ailab.mjs deploy <targetDir> --server https://<ailab-host>  # AILAB_DEPLOY_TOKEN supplied securely in environment
     ```
   - Optional team marketplace release descriptor (`format: 2` for GitHub Release distribution):
     ```sh
     node /path/to/ccvv-ailab/scripts/ailab.mjs release-manifest <targetDir>/dist/<slug>-<version>.zip --repo <owner/repo> --out <targetDir>/dist/ailab-release.json
     ```

### Step 5 — Deliver concise report & upload instructions

Give the user a clear, honest delivery summary:
- **App identity**: `name`, `slug`, `id`, `version`, route `/apps/<slug>`, plus `adminPath` and `icon` if present;
- **Implemented features & capabilities**: stateless / `storage` / `database` / `auth` (SSO) / `config` vars / optional PWA;
- **Artifact path & digests**: exact path to `dist/<slug>-<version>.zip`, `packageSha256`, `manifestSha256`, and size (only if the file actually exists and passed `inspect`);
- **Verification**: explicit `PASS` / `FAIL` / `BLOCKED` / `NOT_RUN` status for build, tests, and packaging;
- **3-step admin install guide**:
  1. Open AILAB Admin → **应用管理** → click **上传安装插件 (.zip)**.
  2. Upload `dist/<slug>-<version>.zip` and review the preview card (capabilities & resource budget).
  3. Enter any declared config values, tick the confirmation checkbox(es), and click **上传并安装** (or open **管理 → 上传更新包** for upgrades; live redacted logs, resource stats, incremental config rotation, and retained data management are all inside the right-side **管理** drawer).
  - *Note for stateful plugins*: fresh hosts set up via `ailab-host.sh init` already enable Plugin ZIP 2.0 and bind `ailab-node22-v1`; for legacy hosts, remind the user once to run `sudo bash infra/selfhost/scripts/enable-plugin-mode.sh --approve` (setting `"allowAdminUnsignedStateful": true` and `"allowAdminUnsignedStorageDirectory": true` in `runtime/policy/installer-trust.json`).

Never claim an app is "deployed to production" unless the target AILAB server actually installed it and passed live health checks. Never confuse business Plugin ZIPs with AILAB platform Direct Deploy / OTA packages.
