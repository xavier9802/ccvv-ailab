# 1.2.1 — Zero-Config Remote Streamable HTTP MCP, Scoped Platform Agent Keys & Hardened Admin/Host Guardrails
- **Built-in Remote Streamable HTTP MCP (`/api/mcp`)**: Ship an in-platform MCP Streamable HTTP (`2025-03-26` + `2024-11-05`) endpoint directly on OpenInfinite Core with zero local repo clone or script path configuration. Includes built-in Agent `instructions` and exposes `openinfinite_list_apps`, `openinfinite_status`, `openinfinite_logs`, `openinfinite_deploy_static`, and `openinfinite_sdk_guide`.
- **One-Sentence Static AI App Deploy (`openinfinite_deploy_static`)**: Allow authorized AI Agents to create or upgrade zero-memory static/SPA AI plugins directly from source files — server-side validated, packaged into Plugin ZIP 2.0 via `buildAppZip`, auto-bumping patch versions on upgrades, and queued through the standard Worker sandbox with default `authenticated` access control.
- **Scoped Platform Agent Keys (`oi_mcp_*`) & Multi-Layer Security**:
  - Dedicated Admin API `/api/mcp/keys` enforces admin `np_session` + `Origin` + `X-OpenInfinite-Admin: 1` + `/admin` `Referer` checks (blocking same-origin static plugin abuse), stores only SHA-256 hashes with `timingSafeEqual` verification, supports per-key scopes (`staticDeploy`, `staticAi`, `staticBaas`, `logs`, opt-in `nativeUpgrade`), optional app allowlists, mandatory expiration, audit logging (`mcp:<keyName>`), and a one-click global kill-switch (`mcpDisabled`).
  - `/api/mcp` rejects `Cookie` headers (`403 MCP_NO_COOKIE`), enforces sliding-window RPC & deploy rate limits, file/byte/disk/app-count bounds, forbids overwriting existing `native` container apps (`MCP_CANNOT_OVERWRITE_NATIVE_APP`), forbids silent capability escalation, and preserves `accessMode` across Worker installs and upgrades.
- **Admin Console「MCP 与开发」One-Line Setup UI (`apps/platform-web/app/mcp-panel.tsx`)**: Generate pure-local one-line setup commands (no `curl | sh` remote script fetches, UTF-8 without BOM on Windows PowerShell, `chmod 600` on macOS/Linux, preserving existing MCP servers) for Antigravity, Cursor, Claude Code, plus a 3-line universal JSON snippet.

# 1.2.0 — Zero-Memory Lightweight AI Plugins, OpenInfinite Light BaaS & Agent Closed-Loop MCP
- **Zero-Memory Static / SPA Plugins (`runtime: "static"`)**: Extend Plugin ZIP 2.0 (`ailab.json`, accepting `platform: "1.2.x"`) with `runtime: "static"`, optional `spa: true`, `capabilities.appData`, and `capabilities.appFiles`; reuse the shared `installer-static` Nginx container (`0 MiB` incremental RAM per app) and emit zero-config two-tier Traefik SPA rewrite routes (`HTTP 200` for extensionless client routes, direct static serving for assets) so existing upgraded hosts work with zero manual `nginx.conf` edits.
- **Same-Origin Browser AI Gateway (`/api/ai/browser/v1/*`)**: Enable static and web plugins declaring `capabilities.ai: true` to call OpenAI-compatible `models`, `chat/completions` (including SSE streaming), and `embeddings` via same-origin logged-in `np_session` cookies + `Origin` CSRF validation + `X-OpenInfinite-App` capability & `accessMode` enforcement + per-app daily budgets, without ever exposing upstream LLM API keys or container tokens to browsers.
- **OpenInfinite Light BaaS 4-Piece Kit (`/api/app-sdk/*` + `/sdk/openinfinite.js`)**:
  - `GET /api/app-sdk/me`: Same-origin user identity & login redirect URL (zero OAuth boilerplate for static apps).
  - `/api/app-sdk/data[/:collection[/:docId]]`: Isolated JSON document CRUD & search strictly partitioned by `(appId, userId)` with atomic writes and bounded quotas (`32 KiB/doc`, `500 docs/collection`, `5 MiB/app`).
  - `/api/app-sdk/files[/:fileId]`: Isolated per-app/per-user file upload & download with `Content-Security-Policy: sandbox`, `X-Content-Type-Options: nosniff`, safe `Content-Disposition`, and bounded quotas (`10 MiB/file`, `50 MiB/app`).
  - Zero-dependency browser helper `/sdk/openinfinite.js` (`OpenInfinite.createClient()`).
- **Agent Closed-Loop Deployment MCP (`scripts/openinfinite-mcp.mjs`) & Scoped Read-Only Observability**:
  - Extend single-app scoped deploy tokens (`ailab_dep_*`) with strictly isolated read-only `recentJobs`, live `/api/health` + `/api/ready` + root HTTP `probe`, and worker-collected redacted container `diagnostics` (`logs` + CPU/memory stats), while enforcing `DEPLOY_TOKEN_CAPABILITY_ESCALATION_BLOCKED` so Agents can never silently add new capabilities without explicit admin consent.
  - Ship a zero-dependency standard stdio MCP server (`scripts/openinfinite-mcp.mjs`) exposing 6 cohesive tools (`openinfinite_init`, `openinfinite_pack`, `openinfinite_verify`, `openinfinite_deploy`, `openinfinite_status`, `openinfinite_logs`), add `ailab status` / `ailab logs` CLI subcommands, and generate ready-to-paste `mcpServers` JSON in the Admin Console deploy-token drawer.
- **CLI & Admin UI Support**: Add `ailab init <slug> --static [--spa] [--with-ai] [--with-data] [--with-files] [--with-pwa]`, static auto-packing in `ailab pack`, fast static validation in `ailab verify`, and static 0 MiB / BaaS capability badges in the Installer and AI Gateway panels.

# 1.1.2 — Dedicated Data Encryption Keyring, Seamless Key Rotation & AI Gateway Resilience
- **Dedicated Encryption Key & Zero-Downtime Rotation**: Introduce `NP_DATA_ENCRYPTION_KEY` (decoupling at-rest AI Gateway & WeChat secrets from `NP_SESSION_SECRET` cookie rotation, falling back cleanly to `NP_SESSION_SECRET` on existing hosts) and `NP_DATA_ENCRYPTION_KEY_PREVIOUS` / `NP_SESSION_SECRET_PREVIOUS` for seamless server migration and key rotation; upgrade new ciphertexts to key-fingerprinted `v2:<kid>:<iv>:<tag>:<enc>` while staying 100% compatible with `v1` ciphertexts, and add one-click `reencrypt-secrets` migration in the admin console.
- **Proactive Secret Health Check & Clear Diagnostics**: `GET /api/ai/admin` and `wechatPublicView` now verify stored ciphertext decryptability in memory (`secretStatus: ok | reencrypt_recommended | decrypt_failed | missing`) and surface actionable red badges + direct repair actions in the UI before apps hit runtime failures.
- **AI Gateway Fallback & UI Resilience**: Catch AES-GCM decryption failures as typed `AI_SECRET_DECRYPT_FAILED`, automatically fail over to healthy backup providers in `/api/ai/v1/chat/completions` & `/api/ai/v1/embeddings` instead of crashing the whole gateway, guard invalid-JSON upstream 200 responses, add sanitized server error logs, and fix `ai-gateway-panel.tsx` so failed connectivity tests never stay stuck on「测试中…」.

# 1.1.1 — 2C2G Soft Overcommit Capacity Governance & Failed Job Banner UX
- **2C2G Soft Overcommit + Live `MemAvailable` Hard Guardrail**: Raise `lite-2c2g` static burst ceiling sums to `2048 MiB` memory / `2.4 CPU` (matching Kubernetes `limits` vs `requests` since idle Node.js containers consume ~60–110 MiB RSS, not their full `-m` ceiling), while gating real physical OOM risk against live `/proc/meminfo` `MemAvailable >= workingSetReserve(50% of ceiling, min 144 MiB) + 192 MiB` alongside `--oom-score-adj 300`, V8 heap limits, and optional host swap.
- **Failed Job Banner & Capacity Guidance UX**: Add a persistent「关闭提示」dismiss action for `FAILED` jobs in `installer-panel.tsx` (preserving original failure status/error in `installerHistory`), fix spacing above the search toolbar, clarify top resource labels（「内存上限总计 / CPU 上限总计」), and update `LITE_CAPACITY_EXCEEDED` / `HOST_MEMORY_LOW` guidance.

# 1.1.0 — Platform Hardening: Unlimited App Count, 2C2G Memory Governance, Lock-Free Uninstall, Per-App Login Gate & SSR Admin Auth
- **Zero-Flash Admin SSR Auth (`/admin`)**: Convert `/admin` to a dynamic Server Component (`force-dynamic` + `nodejs`) that resolves the `np_session` cookie via shared `readPlatformSnapshot()` before streaming HTML, eliminating the brief admin login page flash on browser refresh; upgrade `np_session` to `SameSite=Lax` for seamless cross-page navigation.
- **Unlimited App Count & Scientific 2C2G Memory Governance**: Remove default hard container count caps (`maxApps = 0`, `maxInstalled = 0`, still overridable via `NP_LITE_MAX_APPS` / `NP_MAX_INSTALLED_APPS`) and govern runtime density by real memory/CPU budgets (`1024 MiB` / `1.6 CPU` on `lite-2c2g`) plus delta-aware `/proc/meminfo` `MemAvailable` checks; automatically inject `--oom-score-adj 300`, V8 heap cap `NODE_OPTIONS=--max-old-space-size`, optional host-swap buffer (`NP_PLUGIN_SWAP_MIB`), cold-standby installation (`startMode: 'stopped'` / `allowColdStandby`), PostgreSQL `max_connections=50`, and full `NP_*` capacity env passthrough in `compose.yaml`.
- **Lock-Free Install & Uninstall Lifecycle**: Sync disk `installer-spec.json` after live `update-resources` (fixing `INSTALLER_SPEC_MISMATCH`), keep pre-side-effect `start`/`stop`/`force-uninstall` failures in `FAILED` instead of locking into `NEEDS_ATTENTION`, auto-expire stale `AWAITING_CONFIG` and `UPLOADING` jobs, add `reset-job` task unlock and always-available `force-uninstall` (with optional `purgeData`), and streamline upload UX with real drag-and-drop, retained-data reuse/fresh radio choice, form preservation on failure, and full Chinese error guidance.
- **Unified Identity Center Per-App Login Control (`forwardAuth`)**: Add a top-level「应用登录与访问控制」matrix in `IdentityPanel` to switch any app between `public`, `authenticated`, `granted`, and `admin` without reinstalling; dynamically attach/detach Traefik `forwardAuth` (`GET/HEAD /api/identity/forward-auth`) via background route hot-sync (`handleRouteSyncRequest`), provide standalone `/api/identity/login`, auto-grant `authenticated` apps on OAuth2 approval, and export `readGatewayIdentity()` / `isGatewayLoginRequired()` in the Native Identity SDK.

# 1.0.4 — OpenInfinite Brand Release & V1.1 Editorial Portal + Dedicated App Center
- **Public Rebrand to OpenInfinite**: Adopt **OpenInfinite** (a CCVV product) as the official public release name across the portal, metadata, admin console, SSO login screen, README, trademark notice, and GitHub Release titles/notes — while keeping repository slug (`xavier9802/ccvv-ailab`), GHCR image names, `ailab-release.json` `product: "ccvv-ailab"`, CLI (`scripts/ailab.mjs`), and `1.0.x` Plugin ZIP 2.0 ABI 100% backward-compatible for zero-friction upgrades.
- **OpenInfinite Editorial Portal (`/`)**: Replace the portal homepage with the `OpenInfinite-Website-V1.1` Swiss monochrome + electric-blue design system strictly scoped under `.oi-site` (leaving `/admin` and `/login` styles completely isolated), integrating the CCVV horizontal vector mark, isometric architecture illustration, 4-column tech rail, 6-card capabilities grid, interactive 5-step dark Agent Workflow terminal, layered architecture diagram, and version-synced self-hosted install snippet.
- **Dedicated Live App Center (`/applications`)**: Serve the Applications Directory on `/applications` (avoiding Traefik's `!Path(/apps) && !PathPrefix(/apps/)` plugin sandbox boundary on existing hosts so upgrades work with zero Traefik config edits, with an exact `/apps` → `/applications` Next.js redirect for direct dev access), automatically loading live published apps from `/api/platform` via `readPublicDirectory` with card/list dual views, real-time search & category filters, icon fallback, and one-click route copy.

# 1.0.3 — Airy Architectural Blueprint Homepage Redesign & Dual-View App Center
- **Precision Blueprint Homepage Redesign (`apps/platform-web`)**: Replace the legacy homepage with the new Airy Architectural Flagship visual system scoped cleanly under `.ailab-home` (leaving `/admin` and `/login` styles completely isolated), featuring a centered hero, 5-tab panoramic runtime control plane, `⌘K` command palette, 2×2 engineering capabilities exhibition, interactive 5-step CLI workflow, and clickable/hoverable SVG Docker Compose topology inspector.
- **App Center Dual-View & Icon Fallback**: Add synchronized「卡片视图 / 列表视图」switching alongside real-time search and category filters in `#apps`, and automatically fall back to crisp geometric SVG emblems when a plugin's relative `icon` asset returns 404.
- **Dynamic Platform Version Sync**: Read homepage displayed version directly from `packages/contracts/version.mjs` (`V1.0.3`).

# 1.0.2 — Hotfix: Remove Illegal Nested useEffect Calls in App Management Panel
- Fix a critical React Rules-of-Hooks crash (`This page couldn't load`) when opening「应用管理」(`/admin`) caused by 5 accidentally nested `useEffect(...)` calls inside `apps/platform-web/app/installer-panel.tsx` (introduced in v1.0.0).
- Add a static regression check in `tests/selfhost/installer-host.test.mjs` preventing nested React hook calls across `apps/platform-web/app/*.tsx`.

# 1.0.1 — Streamlined Host Installer CLI, Stable Runtime Release & Profile Wiring
- **Stable Plugin Runtime Auto-Publish**: Pin default `NODE_BASE` in `Dockerfile.runtime` and update `.github/workflows/release-images.yml` to build/reuse the unchanged `ghcr.io/xavier9802/ailab-node22-v1` digest across routine releases (zero extra disk growth and never increments `runtimeHistory` on existing hosts), writing `components.runtime` directly into the existing SLSA-attested `ailab-release.json` (format 2).
- **Host Profile Wiring**: Pass `NP_HOST_PROFILE` (`lite-2c2g` / `standard-4c8g` / `pro-8c16g`) into both `core` and `installer` services in `compose.yaml`.
- **One-Command Fresh-Server Installer**: Add `infra/selfhost/scripts/resolve-release.py` (reusing `infra/updater/agent.py` SLSA provenance verification), upgrade `configure.py` (auto CPU/RAM profile detection + `--password-file` support), add `--runtime-image` support to `enable-plugin-mode.sh`, and upgrade `ailab-host.sh` with `preflight`, idempotent `init`, and enhanced `doctor`.
- **Engineering Alignment (#61)**: Align V1.0.0 bundle metadata, developer standard, Skill, and documentation.

# 1.0.0 — Unified AI Gateway, WeChat SSO, Flexible Host Profiles & CLI Deploy Loop
- **Plugin ZIP 2.0 / ABI `1.0.x` Stabilization**: Accept `platform: "1.0.x"` alongside `0.8.x`/`0.9.x`, expand per-plugin declared resource bounds to `128..2048 MiB` / `0.1..4.0 CPU` (still bounded by host capacity preflight), and unify platform version metadata to `1.0.0`.
- **Unified AI Gateway (`capabilities.ai: true`)**: Configure OpenAI-compatible LLM providers once in AILAB Admin (AES-256-GCM encrypted API keys at rest) with scenario aliases (`default` / `fast` / `strong` / `embedding`), automatic backup provider fallback on 5xx/429/timeout, SSE streaming pass-through, global & per-app daily request/token budgets, 14-day usage rollup, and read-only `/run/ailab-ai/client.json` (`AILAB_AI_FILE`) app-scoped token mounting so upstream API keys never enter plugin containers.
- **Unified WeChat Login (`capabilities.auth: true` auto-inheritance)**: Support both WeChat Official Account web OAuth2 (`snsapi_userinfo`/`snsapi_base`) and Open Platform PC QR login (`qrconnect`) with automatic UnionID account merging, CSRF-protected `SameSite=Lax` state cookies, optional first-login `autoRegister`, per-app automatic `member` grant (`manager` remains explicit admin-only), profile `avatar` passthrough, and built-in root `MP_verify_*.txt` verification file hosting.
- **Host Profiles, Live Resource Watermarks & Zero-Restart Quota Tuning**: Add `NP_HOST_PROFILE` presets (`lite-2c2g`, `standard-4c8g`, `pro-8c16g`), accurate running-only capacity accounting + live `/proc/meminfo` `MemAvailable` watermarks in the Overview & Installer panels, and zero-restart `docker update` per-app memory/CPU override (`resourceOverride` preserved cleanly without breaking release archive checks).
- **Gateway Compression, Audit Pagination, Portal Visibility & Marketplace Update Check**: Automatically attach Traefik `compress` middleware to managed plugin routes while preserving full ownership compatibility with legacy v0.9.2 route files; add paginated/filtered `np_catalog_audit` querying; add portal app visibility (`public` / `authenticated` / `managers`); promote Marketplace to primary nav with one-click update checks and collapse legacy compatibility tabs by default.
- **Developer & Host CLI Loop**: Add `ailab init --full` (DB + Auth + AI + PWA starter), `ailab verify <zip>` (local standalone health/ready/PWA probe), single-app scoped deploy tokens + `ailab deploy <dir|zip>` one-command upgrade, and unified `infra/selfhost/scripts/ailab-host.sh` (`init` / `doctor` / `backup`).

# 0.9.2 — Lite Host Capacity Optimization (Running-Only Quota & 4-App 2C2G Budget)
- Exclude stopped containers (`State.Running === false`) from active Lite runtime quota calculations in `services/selfhost-worker/docker.mjs` (`checkCapacity`) so idle apps can be stopped to free runtime capacity without uninstalling, while still enforcing capacity checks on `start` and keeping a 20-container total guard (`RESOURCE_COUNT_LIMIT`).
- Adjust default 2C2G Lite runtime budget from `2 apps / 640 MiB / 0.9 CPU` to `4 running apps / 1024 MiB / 1.6 CPU` with live `/proc/meminfo` `MemAvailable >= memory + 192 MiB` OOM guard and optional environment overrides (`NP_LITE_MAX_APPS`, `NP_LITE_MAX_MEMORY_MIB`, `NP_LITE_MAX_CPU`, `NP_HOST_MIN_FREE_MIB`).
- Add regression tests covering stopped-container exclusion, 4-app budget enforcement, `HOST_MEMORY_LOW` protection, and environment overrides.

# 0.9.1 — Fix JSONB Canonical Release Spec Comparison & Redirect Host Header
- Fix `sameRelease()`, `compatibleReplacement()`, `installer-engine.mjs` (`activate` / `cleanupInstall`), and marketplace immutable-release checks to use deep recursive key-sorted `canonicalEqual()` instead of shallow top-level key sorting, eliminating false `ARCHIVE_SPEC_MISMATCH` / `INSTALLER_SPEC_MISMATCH` failures when upgrading, stopping, or uninstalling stateful or configured plugins stored in PostgreSQL `JSONB`.
- Include the `GitHubAllowRedirect` fix (#56) that strips `Host` alongside `Authorization` when following GitHub Release asset 302 redirects.

# 0.9.0 — Plugin Operations Loop, One-Click SSO & Portal Refresh
- **Unified App Management Drawer & Aligned Actions**: Standardize every app row in「应用管理」to「访问应用」「应用后台」「管理」, and consolidate lifecycle controls, read-only redacted live container logs + CPU/memory stats, incremental configuration rotation, and backup/restore into a tabbed right-side Management Drawer.
- **Automatic & Overridable `adminPath`**: Auto-detect `/manage` or `/admin` routes during `ailab pack` when `ailab.json` omits `adminPath`, and allow admins to set or override `adminPath` (and `icon`) directly in the console for both managed plugins and external apps.
- **Retained Data Governance**: Record retained isolated PostgreSQL databases and `/data` directory storage upon stateful uninstall (`retainedResources`), support explicit `reuseRetainedData` on reinstall with atomic password rotation, and provide double-confirmed (`confirmAppId`) `purge-retained` destruction that refuses symlinks and mounted block quota volumes.
- **Incremental Configuration Rotation**: Preview only non-secret values (`publicConfig`) and configured key names (`configuredKeys`) in the UI while preserving omitted secrets in memory inside the root worker (`keepExistingSecrets: true`).
- **One-Click Plugin SSO (`capabilities.auth: true`)**: Automatically register/reuse a confidential OAuth2+PKCE client on install/upgrade, materialize mode-0440 credentials at `/run/ailab-auth/client.json` (`AILAB_AUTH_FILE`) with internal Docker token exchange (`http://core:3000/api/identity/token`), clean up on uninstall, and add `ailab init --with-auth` scaffold routes.
- **Portal Homepage Rewrite & Plugin `icon`**: Rewrite `homepage.tsx` around the live App Center and V0.9.0 Plugin ZIP 2.0 workflow, adding validated custom `icon` support (curated SVG icon keys, short emoji badges, or relative `/icon.*` assets).
- **Plugin ZIP 2.0 Team Marketplace**: Extend marketplace descriptors (`format: 2`) and `scripts/ailab.mjs release-manifest` so teams can distribute `.zip` plugins via GitHub Releases with strict SHA-256 and `manifestDigest` binding while keeping signed `.npkg` (`format: 1`) verification intact.
- **Maintenance & Cleanup**: Retire legacy OTA/candidate workflows (`ota-readiness`, `ota-release`, `release-candidate`, `release-system-checks`, `selfhost-core-bootstrap`, `selfhost-images`), `infra/ota-control`, `infra/release-signer`, and the retired `managed` worker profile in `compose.yaml`; reformat remaining minified TSX panels (`homepage`, `marketplace-panel`, `identity-panel`, `fleet-panel`, `release-center-panel`); synchronize V0.9.0 developer docs, Agent Skill, and version metadata.

# 0.8.6 — Attested GitHub Release updates
- Preserve the legacy updater IPC status response exactly; expose mode metadata only for non-legacy modes, without mutating persistent state. Rebuild after Deployment Center integration failure REAL_IPC_STATUS.
- Enforce host-side SLSA provenance verification of GitHub Release manifests and bundles on check and apply; pin repository identity, signer workflow, source commit/ref and approved immutable image repositories.
- Publish provenance bundle alongside the release manifest; require trusted host CLI and local trust root before mode migration.
- Preserve Direct Deploy and signed OTA paths; production host migration and live release acceptance remain separate. Exact Direct Deploy baseline: V0.8.5.

# 0.8.5 — Unified application management and updater groundwork
- Integrate the V0.8.5 application management and system update UI, optional plugin adminPath, metadata editing and database-retention uninstall confirmation.
- Update Compose database networking and provisioning configuration; remove legacy CloudBase provider/worker code and archive historical documentation.
- Retain V0.8.1 config retry protection and real database readiness. Unify platform version metadata; bind Direct Deploy to exact V0.8.1 images.
- GitHub Release update transport is not production-enabled until host-side provenance verification is complete. Existing Direct Deploy and signed OTA gates remain mandatory.

# 0.8.1 — Plugin ZIP installation fixes
- Enable encrypted configuration ingress by default unless explicitly disabled; simplify the installer configuration UI.
- Remove the legacy Native V5 readiness toggle dependency for Plugin ZIP 2.0 while retaining runtime and stateful capability policy gates.
- Atomically replace orphan configuration on retry; protect registered active and rollback releases from replacement.
- Scaffold unoptimized Next.js images; database readiness checks actual connectivity and exact runtime identity.
- Add explicit operator-approved host plugin mode setup; not automatically executed by Direct Deploy.
- Synchronize README, developer standard, Skill, version metadata and regression tests. Plugin ZIP ABI remains 0.8.x.

# 0.8.0 — Plugin ZIP 2.0 (Discuz!-style simple plugin workflow)
- Introduce Plugin ZIP 2.0 (`ailab.json`) as the default application package format: only `slug`, `name`, and `version` are required; platform automatically resolves `id`, `basePath`, `entrypoint`, resource defaults, and the host's currently approved immutable Node.js 22 runtime image (no manual `runtimeDigest` required).
- Make `sbom.spdx.json`, `licenses/`, and PWA assets optional for administrator-uploaded plugins (auto-enabled and validated when present). Accept standard ZIP layout (`ailab.json` stored or deflated at any entry position) while preserving full ZIP security checks (traversal, symlinks, overlaps, case collisions, CRC, `.env`/`.git` rejection, size/file limits).
- Support opt-in unsigned administrator-approved stateful plugins (`capabilities.database`, `capabilities.storage`, declarative `dbSchema`) gated by host policy (`allowAdminUnsignedStateful` / `adminUpload.*`) and explicit server-verified administrator capability consent in the installer UI. Public marketplace jobs continue to reject all unsigned ZIPs.
- Add cross-platform `scripts/ailab.mjs` CLI (`init`, `pack`, `inspect`) supporting macOS, Windows, and Linux with automatic standalone/static/public assembly, non-Linux native `.node` binary detection, and `--docker` Linux AMD64 container build fallback.
- Unify platform version constants across packages to `0.8.0` and reformat core installer, contract, catalog, and UI modules for maintainability. Preserve full backward compatibility for App ZIP 1.0, NPKG2/NPKG3, and platform Direct Deploy / OTA trust.

# 0.7.0 — ZIP First
- Introduce unsigned, administrator-admitted App ZIP 1.0 (`manifest.json`, `format: 1`, `platform: "0.7.x"`) for stateless Next.js standalone applications.
- Add `scripts/app-zip.mjs`, browser encrypted configuration preview for App ZIP, V0.7.0 app development standard, and AI Agent App Builder Skill.

# 0.6.0 — Fleet foundations / single-node stable scope
- Optional signed node observation and Fleet Console with real task phases. Native stateless remote executor, durable dispatch and gateway are pilot code only, disabled by default; physical two-node deployment and cross-node TLS/PWA acceptance are deferred. No production cluster availability claim.
- Preserve existing NPKG3 ABI, single-node installer, rollback and OTA trust. Exact signed feed baseline 0.5.0; all existing stable release gates remain mandatory.

# 0.5.4 — Application Marketplace
- Admin-only curated release catalog, immutable reviewed app/version descriptors, explicit withdrawal and on-demand public GitHub stable release discovery with asset digests. No automatic trust, install, paid service or arbitrary download URLs.
- Independent publisher descriptor tool verifies signed NPKG and payload. Installer streams a bounded GitHub release asset, verifies full archive SHA-256 and signed index identity, version, publisher and configuration before provisioning. Existing encrypted configuration, capacity, health, backup and rollback gates remain.
- Marketplace UI, existing installer task history and developer guide. Existing applications keep their own release lifecycle. Public marketplace checkout, private repositories and automated background discovery are out of scope.
- Require marketplace contract/transport tests, actual signed native upgrade fixture with simulated HTTP, and real Core/PostgreSQL catalog/job smoke for direct deployment. Exact V0.5.3 baseline.

# 0.5.3 — Identity & Services
- Opt-in platform account integration for published apps, exact HTTPS callback, confidential client and explicit per-user member/manager grants. Same-origin path apps require explicit trust; no platform admin privilege inheritance.
- One-time 60-second PKCE authorization codes and opaque, app-bound access tokens up to five minutes, hashed at rest. Credential rotation, account removal, lifecycle revocation and bounded catalog storage. Platform logout revokes the current server-side session. Older Core on rollback does not understand the new revocation list; rotate session secret after rollback if revocation continuity is required.
- Add identity admin panel, server-only SDK, bounded single-process Next.js session adapter and guide. Existing health, runtime identity, database and storage SDK remains. No OAuth/OIDC certification, external IdP federation, new infrastructure or general shared business-data access.
- Require identity tests and real candidate Core/PostgreSQL identity smoke for direct package; exact V0.5.2 baseline.

# 0.5.2 — Native Builder 3.0 (trusted external Next.js build and reviewed packaging)
- Native builder diagnoses explicit workspaces, npm/pnpm lockfiles and manager pins; optional clean external locked install/build, validates actual Next standalone layout, PWA resources and bounded artifact inventory.
- Separate prepare/seal phases bind review digest to exact manifest, SBOM, file index and publisher policy; verify every payload byte and internal link before creating NPKG3, never overwrite an existing package. No signing key on build host.
- Developer center includes generic packaging guide. Preserve existing runtime, NPKG3 ABI, signatures, capacity and application isolation. No arbitrary remote Git execution on the production server; no auto-grant of trust or fake license evidence.
- Add npm and pnpm workspace smoke tests as required V0.5.2 release evidence. Direct deployment baseline is exact attested V0.5.1; server upgrade not performed by the build.

# 0.5.1 — Native Runtime 3.0 (single-instance Next.js compatibility)
- Preserve the 0.5.x NPKG3 ABI, signed package admission and existing immutable Node 22 runtime.
- Bounded tag invalidation journal for the opt-in legacy incremental cache; support known route tags and lookup-only soft tags, with atomic files and conservative eviction. Stateless cache uses the existing writable `.next/cache` mount.
- Add actual Next build, signed NPKG3 install and synthetic TLS Traefik streaming checks for Cache Components / partial prerendering / tag revalidation; retain legacy Next/browser/database/rollback regression gates.
- Developer Center serves reviewed Native SDK files and updated integration guide. No new host ports, Compose/database migration, cluster or paid service. V0.5.1 direct build targets the immutable V0.5.0 baseline; production compatibility and public TLS remain host acceptance tasks.

# 0.4.0-alpha.2 — App Admin & Permanent Deletion
- Wire the optional Manifest 1.0 `entrypoints.admin` declaration to an app-owned management link, preferring attested/managed gateway paths and falling back to the registered HTTPS origin.
- Add an administrator-only hard-delete preflight and typed-ID confirmation; re-check blockers in the catalog transaction, unpublish before removal, clean app-linked catalog/job history, preserve shared OCI images and append-only audit, and make retries idempotent.
- Block deletion while installer/managed resources, gateway route reservations, or active/reconciliation jobs remain. External application business data is never deleted.
- Added regression tests for entrypoint resolution, dependency blockers, cleanup and idempotent retry. Runtime/build/real-server validation remains pending.

# 0.4.0-alpha — Unified Runtime & Application Installer
- Signed NPKG V2 streaming business payload, bounded resumable upload and authenticated installer UI.
- Opt-in dedicated installer Worker and shared static service; pinned common native image, independent containers, automatic route, lifecycle and verified failure cleanup.
- Existing V1 and brand preserved; database and update/rollback deferred.
- Actual runtime acceptance pending.

# 0.3.2-alpha — Brand & Open Source Compliance

- 对外品牌统一为 CCVV AILAB，内部代号和契约保持兼容。
- 增加版权声明、许可证准入、依赖清单与发布审查流程。
- 不新增业务运行依赖，不变更数据库及容器运行架构。

# 0.3.1-alpha — UI Refresh

- New shadcn/ui-derived, Tailwind-based homepage; responsive product hero, feature and mode cards, real catalog, developer links and deployment section.
- Shared blue-white tokens and brand icon for admin/login; preserve existing business workflows.
- Public directory projection and safe relative route handling, explicit loading/empty/error states; no fabricated metrics.
- No schema or Docker runtime contract migration. Existing installations update core only; retain backups and old immutable image.

# 0.3.0-alpha — Self-Hosted Lite

- Default production Docker Compose + PostgreSQL + Traefik. Preserved CloudBase legacy adapters.
- PostgreSQL locked catalog transactions, non-superuser role, readiness, CloudBase catalog/audit export/import.
- Opt-in single-worker stateless managed install/start/stop/uninstall, exact approval, resource limits, file routes, identity checks, reconciliation.
- External CI image build, private config, backup, optional shared static service; Docker/PostgreSQL contract extensions, Starter compatibility.
- Real builds, Docker, TLS, 2GB soak and database integration NOT_RUN in this environment.

# 0.1.0-alpha

- 新增应用门户、管理控制台、注册接入、Manifest/.npkg 声明导入、版本/配置、账号角色与审计。
- 新增 CloudBase NoSQL 目录 Repository、本地测试 Repository、独立 Notes 演示应用及两个 Dockerfile。
- 管理云写操作默认拒绝，正式 Worker 入口禁用，移除旧通配符授权，修复 Engine 完整参数幂等校验并扩展核心集合保护。
- 完整构建和真实云端验收因环境限制待执行。详见 VALIDATION.md。

---

# Changelog

## V0.0.4-alpha — 2026-12-04 (DEV-000.3 · 核心工程收敛、缺陷修复与真实自主部署闭环)

冻结架构（CloudBase First、NoSQL First、Next.js App Router、独立应用运行、Manifest + `.npkg`、Repository、Platform Data Gateway、独立 Deployment Worker、CloudBase Deployment Provider），修复 BUG-001~014，建立独立 Worker 与正式 Provider/Engine/Gateway 的连接。所有修复在本地自动化测试中验证通过；正式模块云端集成与项目代码自主部署因缺云凭证处于 BLOCKED，未用 WorkBuddy 工具或 Mock 冒充。

### Added
- `services/deployment-worker/index.mjs`：独立 Deployment Worker 主入口，`createDeploymentWorker` + `createCloudBaseEffectAdapter` + `runOnce/runLoop`，CLI `once/start`。
- `services/deployment-worker/sdk-transport.mjs`：官方 `tencentcloud-sdk-nodejs-tcbr@4.1.353` 适配为 Provider transport，支持临时凭证 token 注入。
- `services/deployment-worker/package.json`：独立 Worker 工程声明，纳入 `@cloudbase/node-sdk@4.2.1` 与 tcbr SDK。
- `packages/contracts/version.mjs`：统一版本 `0.0.4-alpha`（`PLATFORM_VERSION/releaseVersion`）。
- `tests/unit/worker.test.mjs`：5 项 Worker 单测（SDK 加载、无凭证拒绝、直调 Provider 分阶段部署、`runOnce/runLoop`、ResourceNotFound）。
- `docs/spikes/v0.0.4-defect-resolution.md`：BUG-001~014 修复对照表。
- `docs/spikes/nosql-integration-report.md`：正式 NoSQL 模块集成测试报告（分层标注本地/探针/云端）。
- `docs/spikes/worker-managed-deployment-report.md`：真实自主部署闭环报告与一次性授权清单。
- `docs/spikes/runtime-credential-isolation-report.md`：运行时凭证及权限隔离报告。

### Changed
- `packages/providers/cloudbase-deployment.mjs`：修正 `DescribeCloudRunServerDetail`/`DescribeServerManageTask`/`DescribeCloudRunProcessLog` 官方契约解析，新增构建日志、TC3 临时凭证头、超时/重试/脱敏、受限写授权、镜像白名单 + 可信摘要。
- `packages/providers/cloudbase-nosql.mjs`：事务内禁用 `where`，确定性幂等 ID，完整 `requestHash`，实例级活跃指针与租约/fencing/续期，字段白名单、分页、审计异常保护、`NEEDS_ATTENTION` 恢复。
- `services/deployment-worker/nosql-engine.mjs`：effect 接口异步化并全部 `await`，分阶段推进 `SUBMITTED→WAITING_CLOUD→VERIFY_VERSION→HEALTH_CHECK→DONE`，deadline/迟到结果/未知状态防护，实例级租约。
- `packages/gateway/data-gateway.mjs`：`PLATFORM_INTERNAL_COLLECTIONS` 补入 `np_jobs/np_instances`，平台核心集合默认禁授权禁访问，应用+实例身份强制，字段/运算符白名单，归属字段不可改，令牌撤销/过期/轮换，审计脱敏，分页限制。
- 根 `package.json`、`apps/platform-web/package.json`：版本统一 `0.0.4-alpha`，新增 `test:worker`/`worker:once`/`worker:start` 脚本。
- `pnpm-lock.yaml`：纳入两个运行时 SDK 依赖。
- `README.md`、`VALIDATION.md`、`docs/spikes/cost-report.md`：更新到 V0.0.4-alpha 状态。

### Verified（真实执行）
- `pnpm install --frozen-lockfile`、`pnpm typecheck`、`pnpm build`：PASS。
- `pnpm test:local` 99/99、`pnpm test:worker` 5/5、`pnpm test:schema` 16/16：PASS。
- 官方 SDK `tcbr.v20220217.Client` 从 workspace Worker 模块加载成功，无模块加载失败。
- **层级①真实云端部署**：用户授权选择工具通道后，`next-platform-poc-managed` 部署至版本 001（TaskId 2834294=finished，BuildId 2616262061，Status=normal，FlowRatio=100），HTTP health/首页/静态资源全 200；`xavier-lab-v3` 与 `next-platform-poc` 复核完全未变。详见 `worker-managed-deployment-report.md` 第 8 节。
- **真实云端响应驱动的二次修复**：抓取真实 `DescribeCloudRunServerDetail` 响应喂给 `Provider.getStatus()`，发现 tcbr 的 `FlowRatio:"100"`（字符串）被判为 null，已修复并补回归单测，真实响应复验 PASS。

### Blocked / Not Run（需凭证注入路径）
- 正式 NoSQL 模块云端集成验收（L3）：本机无数据库管理凭证。
- 层级②/③ 项目代码自主部署（本地 Worker / 云端 Worker）：用户本轮选择工具通道，未注入 CAM 临时凭证与受限写 grant；不主张此项成功。
- 受限客户端凭证越权 / 环境级身份泄漏验证：需授权签发受限测试身份。
- 授权清单见 `docs/spikes/worker-managed-deployment-report.md` 第 6 节；不索取明文密钥。

### 安全
- 经用户授权仅新建 `next-platform-poc-managed`（层级①工具部署）；未覆盖 `next-platform-poc`，未触碰 `xavier-lab-v3`，未修改生产业务集合，未新建环境/套餐，未输出任何密钥。
- 严格区分层级：WorkBuddy 工具部署不冒充项目代码自主部署成果。

## V0.0.3-alpha — 2026-12-04 (DEV-000.2 · NoSQL First)

按用户架构调整指令完成 **NoSQL First** 改造：复用现有 `wzlf` CloudBase NoSQL 环境，取消专用 PostgreSQL 环境采购；实现 `CloudBaseNoSQLProvider`、`PlatformDataGateway`、`NoSQLDeploymentEngine`，并把 Manifest / 规格书 / ADR 更新到 V0.2。所有 NoSQL 能力均在真实云端验证，Mock 只用于本地单元测试。

### Added
- `packages/providers/cloudbase-nosql.mjs`：NoSQL Provider，仅允许 `np_*` 集合，提供事务、唯一索引管理授权闸门、幂等入队、租约与过期恢复。
- `packages/gateway/data-gateway.mjs`：Platform Data Gateway，应用身份/令牌、集合授权、租户范围、审计与默认拒绝。
- `services/deployment-worker/nosql-engine.mjs`：NoSQL 任务引擎，effect 在事务外，任务状态/幂等/租约/审计事务内持久化。
- `tests/unit/nosql-provider.test.mjs`、`data-gateway.test.mjs`、`nosql-engine.test.mjs`：新增 20 项本地单测。
- `docs/spikes/nosql-environment-snapshot.md`：现有环境与 `xavier_cms_*` 集合只读快照。
- `docs/spikes/nosql-capability-report.md`：真实集合/索引/事务/幂等/租约/恢复证据。
- `docs/spikes/nosql-access-boundary-report.md`：匿名与 Web SDK 无凭证越权阻断证据。
- `docs/spikes/nosql-to-pgdoc-migration.md`：传统 NoSQL → pgdoc 兼容性研究与迁移 Runbook（未执行迁移）。
- `docs/adr/0013-nosql-first-and-data-gateway.md`：ADR-013 / ADR-014 决策记录。
- `tests/cloudbase/functions/np-probe/`：真实云端 NoSQL 能力探针云函数（无密钥）。

### Changed
- `DEVELOPMENT.md`：升级为开发规格书 V0.2（NoSQL First），改写架构、CB-04、集合模型、Manifest、门禁与风险表。
- `AGENTS.md`：加入 NoSQL First、`np_` 命名空间、Data Gateway、事务边界硬性约束。
- `schemas/app-manifest.schema.json` 与 `packages/contracts/manifest.mjs`：新增 `database` 声明、结构版本、集合/索引、保留集合校验。
- `examples/notes.manifest.json`、`tests/unit/test_schema.py`：新增正负样例。
- `README.md`、`VALIDATION.md`：更新为 V0.0.3-alpha 状态、命令与逐项验收。
- 云托管 `next-platform-poc` 重新部署版本 002（BuildId 2616227579，TaskId 2832888），状态 normal / FlowRatio=100。

### Verified（真实测试）
- 真实 NoSQL 环境：`RuntimeMode=nosql`、`postgresql=false`；4 个 `np_*` 集合创建并设为 `ADMINONLY`，唯一索引 `Unique=true`。
- 唯一索引冲突：重复 `idempotencyKey` 返回 E11000，回读仅 1 条。
- 并发幂等：两个并行入队同键分别 `created=true/false`。
- 多文档事务：跨 `np_jobs` / `np_audit_logs` 提交成功；主动回滚后两集合 `total=0`。
- 数据持久化：所有结论均由独立管理端回读确认。
- 租约锁：`worker-a` 获取，`worker-b` 返回 `LOCK_HELD`。
- 异常恢复：过期 RUNNING 任务转 `NEEDS_ATTENTION` 并写审计。
- 越权边界：匿名 HTTP 与 Web SDK 无凭证读写 `np_*` / `xavier_cms_*` 均被 401 `MISSING_CREDENTIALS` 阻断，写入未落库。
- 本地最终验收：Node 单测 49/49、Python Schema 16/16、typecheck/build PASS。
- 云托管版本 002 复验：health 200、SSR request-id 动态、官方 `http-smoke.mjs`=`HTTP_CHECKS_PASSED`。

### Fixed
- Node SDK 4.2.1 事务 `add/update` 平铺对象写法修正；旧写法产生的 2 条异常测试文档已按 `_id` 精确删除。
- NoSQL Provider 审计 reason 的 undefined 字段与 `findMany` 过滤方式修正。
- Manifest 语义校验补充 required database、保留集合、非法 provider 与迁移路径一致性。

### Blocked / Not Run / 残留风险
- 未签发 API Key / 客户端凭证，故“持有有效凭证的业务应用是否越权”未做真实验收，避免扩大权限。
- 未执行 pgdoc 真实迁移；兼容性研究不是迁移验收。
- Provider 端到端写链路、digest 镜像云端部署、SSO、云存储、停用全入口、多版本回滚、大文件直传仍未完成。
- 浏览器默认测试域名仍有腾讯云合规确认页（平台行为）；正式域名未配置。

### 安全
- 未修改 `xavier_cms_*` 集合或 `xavier-lab-v3`；未新建环境/套餐；未输出密钥。
- `np-probe` 云函数与云托管服务均无明文凭证；普通应用不得持有数据库管理凭证仍是硬性要求。

## V0.0.2-alpha — 2026-12-04 (DEV-000.1)

CloudBase First 技术验证第二轮：**真实环境勘察 + 本地构建闭环 + 管理 API 能力矩阵 + 真实云托管部署与 CB-01/CB-02 验收 + Provider 骨架**。用户授权后在 `wzlf` 环境部署 `next-platform-poc`，部署与云端运行验收全部 PASS。

### Added
- `docs/spikes/cloudbase-environment-audit.md`：真实 CloudBase 环境勘察（`wzlf` 环境、套餐、配额、已有服务、权限）。
- `docs/spikes/local-build-report.md`：本地构建修复与全量验收记录。
- `docs/spikes/cloudbase-api-capability-matrix.md`：20 项管理能力 A/B/C 分类矩阵（WorkBuddy 工具 / 服务端 SDK / 控制台）。
- `docs/spikes/cloudbase-deployment-report.md`：部署基线与 BLOCKED 记录。
- `docs/spikes/cloudbase-runtime-report.md`：CB-01/CB-02 云端验收状态与本地等价验证。
- `docs/spikes/auto-deployment-closed-loop.md`：自动部署闭环实现与阻塞说明。
- `docs/spikes/cost-report.md`：新增云资源与成本报告（本次为 0）。
- `packages/providers/cloudbase-deployment.mjs`：`CloudBaseDeploymentProvider`，基于真实 tcbr v2022-02-17 API 契约，内置 TC3 签名，写操作默认拒绝（授权闸门）。
- `tests/unit/cloudbase-provider.test.mjs`：10 项 Provider 单测（授权闸门/脱敏/digest 强制/API 装配）。
- `pnpm-lock.yaml`：正式锁文件（pnpm 10.11.0，lockfileVersion 9.0）。

### Changed
- `README.md`：从 V0.0.1 待验证说明更新为 V0.0.2-alpha 状态与实际命令。
- `VALIDATION.md`：按 PASS/FAIL/BLOCKED/NOT_RUN 逐项记录全部验证状态。

### Fixed
- 无应用源码缺陷；构建失败源于本机失效 pnpm stub 与残留 node_modules 状态，均通过受控 shim 与清理解决，工程配置未改。

### Verified (真实测试)
- `pnpm install --frozen-lockfile` / `pnpm typecheck` / `pnpm build`：PASS。
- Node 单测 29/29、Python Schema 12/12、Mock 生命周期演练：PASS。
- `pnpm audit`（官方源）：无已知漏洞。
- 本地 standalone HTTP smoke（health/静态资源/SSR 动态 ID）：PASS。
- 真实 CloudBase 只读查询：环境详情、用量、云托管服务列表/详情、tcbr DescribeCloudRunEnvs/Servers/EnvBaseInfo、网关路由：PASS。
- **真实云托管部署**：`next-platform-poc` 版本 001（buildId 2616219231，镜像 digest sha256:b99b29e8...），Status=normal，FlowRatio=100：PASS。
- **云端 CB-01 全部 8 项**：首页/CSS/SVG/SSR/动态请求 ID/Server Action 真实提交回显/health/冷启动恢复/日志：PASS。官方 http-smoke.mjs PASS。
- **云端 CB-02 核心项**：运行状态、Min=0/Max=1 扩缩容、冷启动 0.528s/恢复 0.17s、2 个默认域名可达、EnvParams={}：PASS。
- 云端成本实测：新增 0.83 资源点 ≈ 0.00083 元。

### Blocked / Not Run
- 以下为本阶段范围外或需额外授权：CB-03（镜像 digest 云端部署）、CB-04~CB-08（PG/SSO/存储/CAM/停用）、CB-09~CB-11（真实云中断对账/升级回滚/大文件）、CAM 最小权限实测、Provider 端到端写链路（凭证边界）。
- 浏览器访问默认测试域名会显示腾讯云合规确认页（平台行为，非应用故障）；正式域名本 PoC 未配置。

### 安全
- 新增 1 个云托管服务 `next-platform-poc` + 1 版本 + 1 镜像；未触碰生产服务 `xavier-lab-v3`，未输出任何凭证，服务 EnvParams={} 无密钥。实测新增费用 0.00083 元。

## V0.0.1-alpha — 2026-12-04 (DEV-000)
- 初始工程骨架：Next.js App Router 验证页、standalone Dockerfile、JSON Schema、Mock Provider、只读发现适配器。无 lockfile，云端全部 NOT_RUN。

## 0.2.0-alpha
- 可选 Manifest routing、共享校验与打包、人工路由管理、门户路径切换、Notes 子路径样板。
- 保留已验证 NoSQL catalog；无自动云写操作。

## V5 target candidate — Update Engine overlay

- Admin System Update Center and same-origin administrator-only API.
- Root-owned host systemd agent, HMAC IPC, signed monotonic release envelope and fixed immutable OCI repos.
- Preflight, platform write gate, bounded platform database and configuration backups, program/config rollback, durable job states.
- Signed additive catalog migration ledger; compatible historical runtime digest policy; offline-preloaded signed manifest mode.
- Full Docker archive upload and automatic database restore remain outside this candidate; real deployment acceptance pending.

## V5 integration candidate — Release Toolkit 1.0
- Private GitHub Actions candidate build and GHCR digest/SBOM collection; no automatic stable publication.
- Offline release CLI prepare, evidence-bound review template, sign with existing Ed25519 tool and actual verifier, verify, stage with append-only signed archive and source routes.
- Optional by-source feed mode preserves legacy single feed; 404 maps to no applicable release. Existing systemd agents need operator upgrade, not reinitialization.
- Existing Blue Orbit, NPKG, database/worker trust and developer quality standards retained. Full CI/registry/production verification remains pending.
