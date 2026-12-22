---
name: ailab-app-builder
description: Build, modify, test, verify, deploy, and package zero-memory static AI plugins or Next.js standalone full-stack plugin applications for OpenInfinite V1.2.1 (Plugin ZIP 2.0) using built-in Remote MCP (/api/mcp), ailab.json, and scripts/ailab.mjs. Use whenever the user describes an app idea, asks to create a new OpenInfinite app/plugin, or wants to update, debug, or package an existing app on macOS, Windows, or Linux.
---

# OpenInfinite App Builder Skill — V1.2.1 (Dual-Engine Static AI + Next.js + Remote MCP)

## Goal

Turn the user's plain-language request into a working, tested OpenInfinite plugin — choosing the lightest fitting runtime engine:
- **Path A — Zero-Memory Static / SPA AI Plugin (`runtime: "static"`, `0 MiB` RAM)**: preferred for personal/team AI tools, dashboards, note/card apps, and lightweight interactive apps. Deploy directly via built-in **Remote MCP (`openinfinite_deploy_static`)** when connected, or pack into a Plugin ZIP 2.0 (`dist/<slug>-<version>.zip`).
- **Path B — Next.js 16 Standalone Full-Stack Plugin (`runtime: "node22"`)**: for apps needing an isolated PostgreSQL database, persistent `/data` storage, custom server-side business logic, or third-party server SDKs.

The user should never need to worry about ZIP internals, runtime digests, SBOM bureaucracy, or signing keys. The agent owns runtime selection, scaffolding, implementation, verification, deployment/packaging, and concise honest reporting.

## Canonical references

Read in this order if you need contract details:
1. `docs/APP-DEVELOPMENT-STANDARD-V0.8.0.md` — canonical OpenInfinite V1.2.1 developer contract (path preserved for link stability)
2. `docs/PLUGIN-ZIP-2.0.md` — Plugin ZIP 2.0 archive & manifest contract (static & native)
3. `apps/platform-web/public/developer/app-zip-guide.md` — quick developer guide
4. `apps/platform-web/public/developer/ailab.example.json` — sample `ailab.json`
5. `docs/QUALITY_STANDARD.md` — performance and UI/UX quality bar
6. `sdk/native/README.md` — optional Native Runtime SDK helpers
7. `infra/selfhost/README.md` — fresh-server one-command deployment (`ailab-host.sh init`)

> **Never use V0.7.0 / App ZIP 1.0 / `native-builder.mjs` ceremonies for new apps.** Those docs are legacy compatibility archives only.

---

## Anti-Regression Guardrails (STRICTLY FORBIDDEN)

When building or updating a standard OpenInfinite V1.2.x plugin, **DO NOT**:
- **DO NOT** spin up a heavy Next.js container (`256 MiB` RAM) when a zero-memory static AI + Light BaaS plugin (`runtime: "static"`, `0 MiB` RAM) cleanly solves the user's request.
- **DO NOT** ask the user for a server `runtimeDigest` or put placeholder digests in `ailab.json` — the host automatically binds the approved Node.js 22 runtime image.
- **DO NOT** block packaging or ask the user to manually write `sbom.spdx.json` or `licenses/` — compliance files are optional for admin-admitted Plugin ZIP 2.0.
- **DO NOT** force PWA (`manifest.webmanifest`, `sw.js`, icons) when the user opts out, and **DO NOT** silently skip PWA without asking — always proactively ask the user whether to include PWA when creating or packaging an app if they have not stated a preference. PWA remains optional for admission and is auto-enabled when present.
- **DO NOT** include `ailab-health.json` in a static plugin payload — the platform generates it automatically and rejects conflicting files.
- **DO NOT** hardcode upstream LLM API keys in frontend or backend code — use `capabilities.ai: true` (Browser AI Gateway `/api/ai/browser/v1/*` via `/sdk/openinfinite.js`, or server-side `AILAB_AI_FILE`).
- **DO NOT** run the old 4-command `native-builder.mjs doctor / prepare` + `app-zip.mjs` flow — use Remote MCP (`/api/mcp`) or `scripts/ailab.mjs`.
- **DO NOT** push signed NPKG3 / Ed25519 keys for self-hosted stateful apps or internal team distribution — Plugin ZIP 2.0 supports `capabilities.database`, `capabilities.storage`, `capabilities.auth`, `capabilities.ai`, `capabilities.appData`, `capabilities.appFiles`, and team GitHub Release distribution via `ailab release-manifest` (`format: 2`). Only escalate to signed NPKG3 (`format: 1`) if the user explicitly asks for multi-party public cryptographic signing.
- **DO NOT** claim the user must build on a Linux server — `scripts/ailab.mjs pack` works on macOS, Windows, and Linux (and automatically flags non-Linux native `.node` addons with the `--docker` flag).

---

## V1.2.1 Baseline (Dual-Engine + Built-in Remote MCP)

- **Two runtime engines** under Plugin ZIP 2.0 (`ailab.json`, accepts ABI `0.8.x`–`1.2.x`):
  1. **Zero-Memory Static / SPA (`runtime: "static"`) — preferred for lightweight personal/team AI tools**:
     - Runs on the host's shared `installer-static` Nginx (`0 MiB` incremental RAM per app). `spa: true` enables zero-config HTTP 200 SPA fallback routing.
     - Always use relative asset paths (`./app.js`, `./style.css`) and root-absolute `<script src="/sdk/openinfinite.js"></script>`.
     - Use `const oi = window.OpenInfinite.createClient()` for:
       - `oi.auth.me()` (`/api/app-sdk/me`) — same-origin logged-in user identity & `loginUrl` (zero OAuth boilerplate)
       - `oi.ai.chat()` / `oi.ai.stream()` / `oi.ai.models()` / `oi.ai.embeddings()` (`/api/ai/browser/v1/*`, requires `capabilities.ai: true`; upstream LLM keys stay strictly on the server)
       - `oi.db.collection(name)` (`list` / `get` / `create` / `put` / `remove` on `/api/app-sdk/data/*`, requires `capabilities.appData: true`; strict `(appId, userId)` isolated JSON docs)
       - `oi.files` (`list` / `upload` / `url` / `remove` on `/api/app-sdk/files/*`, requires `capabilities.appFiles: true`; sandboxed per-user files with `CSP: sandbox` + `nosniff`)
     - Deploy directly in one call via Remote MCP `openinfinite_deploy_static`, or scaffold/pack/verify via `scripts/ailab.mjs init --static` / `pack` / `verify`.
  2. **Native Next.js 16 Standalone (`runtime: "node22"`, default for `ailab init`) — for stateful PostgreSQL / custom backend apps**:
     - Declared memory: `128–2048 MiB`; CPU: `0.1–4.0`; actual admission depends on host profile (`NP_HOST_PROFILE`) and live `/proc/meminfo` `MemAvailable` guardrails.
- **Built-in Zero-Config Remote MCP (`/api/mcp`, recommended for V1.2.1+)**:
  - Admin creates one scoped platform Agent key (`oi_mcp_*`) in **OpenInfinite Admin →「MCP 与开发」** and runs the pure-local one-line setup command for Antigravity / Cursor / Claude Code.
  - Available remote tools: `openinfinite_list_apps`, `openinfinite_deploy_static`, `openinfinite_status`, `openinfinite_logs`, `openinfinite_sdk_guide`.
  - Security invariants: `oi_mcp_*` keys can never access admin/user/AI-key/WeChat/update/uninstall APIs, cannot overwrite existing native container apps, cannot silently escalate capabilities beyond granted scopes, and obey rate limits + global kill-switch.
  - For heavy local-build Next.js upgrades via CLI, set `OPENINFINITE_DEPLOY_TOKEN` (`ailab_dep_*` or an `oi_mcp_*` key with opt-in `nativeUpgrade`) and run `node scripts/ailab.mjs deploy / status / logs` (or local stdio `scripts/openinfinite-mcp.mjs`).

---

## Workflow (5 Steps)

### Step 1 — Clarify minimal requirements & pick the right runtime engine

Translate the user's request into:
- App `slug` (lowercase `a-z0-9-`, `2–40` chars), display `name`, and core user journeys;
- **Runtime engine choice**:
  - **Zero-Memory Static AI (`runtime: "static"`)** — default choice when the app only needs frontend UI + LLM/Embedding (`capabilities.ai`) + per-user JSON data (`capabilities.appData`) + per-user files (`capabilities.appFiles`) + same-origin login (`oi.auth.me()`). Zero container RAM cost and one-call Remote MCP deploy!
  - **Native Next.js Standalone (`runtime: "node22"`)** — choose when the app needs shared multi-user SQL/relational data (`capabilities.database: true`, PostgreSQL via `DATABASE_URL`), shared server-side `/data` storage (`capabilities.storage: true`, `APP_DATA_DIR`), custom backend webhooks/cron/crawlers, or server-only third-party secrets (`config`).
- **Platform SSO & WeChat Login**:
  - Static plugins: use `oi.auth.me()` directly (automatically inherits OpenInfinite account & WeChat login via same-origin cookie; zero OAuth boilerplate).
  - Native Next.js plugins: declare `capabilities.auth: true` (`--with-auth`, auto-provisions OAuth2+PKCE credentials at `AILAB_AUTH_FILE` / `/run/ailab-auth/client.json` and scaffolds `/api/ailab/{login,callback,me,logout}`). Automatically inherits WeChat web/QR login configured in OpenInfinite Admin.
- **Unified AI Gateway**:
  - Declare `capabilities.ai: true`. Static plugins call `oi.ai.chat()` / `oi.ai.stream()` (`/api/ai/browser/v1/*`); native plugins read `AILAB_AI_FILE` (`/run/ailab-ai/client.json`) server-side. Never ask the user for upstream LLM keys or expose tokens to browsers; handle unconfigured/quota/upstream errors cleanly.
- **Portal display & admin entry**:
  - Optional `icon` (`"compass"`, `"🧭"`, or `"/icon.svg"` — note leading `/` for file paths);
  - Optional `adminPath` (native apps: `"/manage"` or `"/admin"`, auto-detected by `ailab pack`).
- **PWA (proactively ask)** → when the user has not explicitly stated whether they want PWA, **always proactively ask** if they want PWA support (`manifest.webmanifest`, `sw.js`, home-screen icons, standalone launch, safe static-asset caching — especially recommended for mobile-friendly apps, frequent tools, and games). Include once confirmed; skip cleanly if declined.

Do not interrogate the user with a long questionnaire. Make safe defaults, state the chosen runtime engine briefly, proactively confirm PWA when unspecified, and ask at most 1–2 other high-impact questions if persistence or external APIs are genuinely ambiguous.

### Step 2 — Scaffold or prepare project

- **Path A (Zero-Memory Static AI Plugin)**:
  - If Remote MCP (`openinfinite_deploy_static`) is connected, you can develop clean static files locally (e.g. `index.html`, `app.js`, `style.css`, optional `icon.svg`) — optionally calling `openinfinite_sdk_guide` to double-check SDK methods — and deploy directly via `openinfinite_deploy_static` without needing `scripts/ailab.mjs`!
  - Or scaffold locally with CLI:
    ```sh
    node scripts/ailab.mjs init <slug> --static --spa --dir <targetDir> --name "<Display Name>" [--with-ai] [--with-data] [--with-files] [--with-pwa]
    ```
- **Path B (Native Next.js Standalone Plugin)**:
  - Run from the OpenInfinite repository (or invoke `scripts/ailab.mjs` by absolute path):
    ```sh
    node scripts/ailab.mjs init <slug> --dir <targetDir> --name "<Display Name>" [--full] [--with-db] [--with-storage] [--with-auth] [--with-ai] [--with-pwa]
    ```
    (`--full` enables DB + Auth + AI + PWA in one flag; add `--with-storage` if `/data` is needed.)
- **Existing plugin**: inspect `ailab.json`, routes, and tests before editing. Preserve `id`, `slug`, `basePath`, and data model; bump `version` (`MAJOR.MINOR.PATCH`) on releases (note: `openinfinite_deploy_static` auto-bumps patch version on upgrades when `version` is omitted).

### Step 3 — Implement with clean engineering boundaries

#### Static / SPA Plugin Rules (`runtime: "static"`)
- Use relative paths (`./app.js`, `./style.css`) for local files and `/sdk/openinfinite.js` for the platform SDK; never hardcode root-level `/app.js`.
- Never create `ailab-health.json` (generated by platform).
- Load `const oi = window.OpenInfinite.createClient()`; check `oi.auth.me()` before calling AI or BaaS APIs and provide a clean login button pointing to `me.loginUrl` when unauthenticated.
- Keep icon paths in `ailab.json` / `openinfinite_deploy_static` formatted as `"/icon.svg"` (leading slash) or emoji/named icon.

#### Native Next.js Plugin Rules (`runtime: "node22"`)
- **Minimal `ailab.json`**: keep only needed fields (`slug`, `name`, `version`, `description`, optional `icon`, `adminPath`, `config`, `capabilities`, `memoryMiB`, `cpu`).
- **Routing & Runtime**: configure `output: 'standalone'`, `basePath: '/apps/<slug>'`, `images: { unoptimized: true }`, and Node.js Server Runtime (not Edge Runtime).
- **Health endpoints**:
  - `GET /apps/<slug>/api/health` → HTTP 200 + `Cache-Control: no-store` + JSON `{ status: "ok", appId, version, basePath }` (preferring `process.env.AILAB_APP_ID`, `AILAB_APP_VERSION`, `AILAB_BASE_PATH`).
  - With `capabilities.database`: `GET /apps/<slug>/api/ready` → real DB check + HTTP 200 (or 503) + `Cache-Control: no-store` + exact same `{ status: "ok", appId, version, basePath }`.
- **Storage & Database**: write persistent files only to `process.env.APP_DATA_DIR` (`/data`); never write to `/app` (rootfs is read-only). Connect to PostgreSQL via `process.env.DATABASE_URL`.
- **Security & UI Quality (both engines)**:
  - Never put secrets, tokens, passwords, or DB URLs into source code, `ailab.json`, `.env`, `NEXT_PUBLIC_*`, client bundles, logs, or ZIP archives.
  - Validate inputs strictly; deliver responsive UI with clear loading / empty / error states and zero fabricated success states.

### Step 4 — Verify & deploy / package

#### Option 1 — Direct Closed-Loop Deploy via Remote MCP (Static AI Plugins, fastest)
1. Call `openinfinite_deploy_static({ slug, name, spa: true, capabilities: { ai, appData, appFiles }, files: { "index.html": ..., ... } })`.
2. Verify live deployment with `openinfinite_status({ slug, probe: true })`.
3. If runtime issues occur, inspect redacted diagnostics via `openinfinite_logs({ slug, lines: 120 })`, fix, and re-deploy.

#### Option 2 — Local Build, Package & CLI Verification (Static ZIP or Next.js Full-Stack)
1. Build & test locally (`npm install && npm run build` for Next.js; verify core routes, `/api/health`, `/api/ready`).
2. Package into a verified **Plugin ZIP 2.0** (macOS / Windows / Linux):
   ```sh
   node /path/to/ccvv-ailab/scripts/ailab.mjs pack <targetDir>
   # Append --docker on macOS/Windows if native C++ addons (.node/.dylib/.dll) are detected
   ```
3. Run local pre-upload probe (`ailab verify`):
   ```sh
   node /path/to/ccvv-ailab/scripts/ailab.mjs verify <targetDir>/dist/<slug>-<version>.zip
   ```
4. Optional controlled upgrade & live observability via CLI (requires `OPENINFINITE_DEPLOY_TOKEN` in env — either single-app `ailab_dep_*` or opt-in `nativeUpgrade` `oi_mcp_*`):
   ```sh
   node /path/to/ccvv-ailab/scripts/ailab.mjs deploy <targetDir> --server https://<openinfinite-host>
   node /path/to/ccvv-ailab/scripts/ailab.mjs status --server https://<openinfinite-host>
   node /path/to/ccvv-ailab/scripts/ailab.mjs logs --server https://<openinfinite-host> --lines 120
   ```
5. Optional team marketplace release descriptor (`format: 2`):
   ```sh
   node /path/to/ccvv-ailab/scripts/ailab.mjs release-manifest <targetDir>/dist/<slug>-<version>.zip --repo <owner/repo> --out <targetDir>/dist/ailab-release.json
   ```

### Step 5 — Deliver concise honest report

Report clearly to the user:
- **App identity & runtime**: `name`, `slug`, `id`, `version`, runtime (`static` 0 MiB vs `node22` container), route `/apps/<slug>/` (plus `adminPath` and `icon` if present);
- **Enabled capabilities**: `ai` / `appData` / `appFiles` / `auth` / `database` / `storage` / `config` / optional PWA;
- **Delivery outcome**:
  - If deployed via Remote MCP: live URL, `status`, `accessMode`, and `openinfinite_status` probe result;
  - If packaged locally: exact path to `dist/<slug>-<version>.zip`, `packageSha256`, `manifestSha256`, size, and 3-step upload instructions (**OpenInfinite 管理后台 → 应用管理 → 上传安装插件 (.zip) → 核对权限并安装**);
- **Verification**: explicit `PASS` / `FAIL` / `BLOCKED` / `NOT_RUN` status for every test/build/probe step.

Never claim an app is "deployed to production" unless the target OpenInfinite server actually installed it and passed live health probes. Never confuse business Plugin ZIPs with OpenInfinite platform Direct Deploy / OTA packages.
