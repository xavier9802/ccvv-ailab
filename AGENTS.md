# OpenInfinite Repository Agent Instructions — V1.2.1

**Current canonical baseline: OpenInfinite V1.2.1 (Plugin ZIP 2.0 · Dual-Engine Static AI + Next.js Standalone + Built-in Remote MCP).**  
The default application delivery format is **Plugin ZIP 2.0 (`ailab.json`, ABI `1.2.x` / `1.0.x`)**, supporting both **zero-memory static/SPA AI plugins** (`runtime: "static"`, 0 MiB incremental RAM, deployable in one call via built-in Remote MCP `/api/mcp` or `scripts/ailab.mjs`) and **full-stack Next.js 16 standalone plugins** (`runtime: "node22"`). Legacy App ZIP 1.0 (`manifest.json`, V0.7.x) and signed NPKG2/NPKG3 remain backward compatible for existing apps and public marketplace publishing, but **must NOT be used as the default workflow for new apps**. Historical V0.3/V0.4/V0.5/V0.7.0 documents must never override the current V1.2.1 contract.

> **Compatibility note**: Repository slug (`xavier9802/ccvv-ailab`), GHCR image repos (`ccvv-ailab-core`, `ccvv-ailab-worker`, `ailab-node22-v1`), `ailab-release.json` (`product: "ccvv-ailab"`), `ailab.json`, `scripts/ailab.mjs`, and `AILAB_*` env vars are intentionally preserved for zero-downtime upgrades on existing hosts. All public-facing branding uses **OpenInfinite**.

## Mandatory reading

For application/plugin development, read in this order:

1. `docs/APP-DEVELOPMENT-STANDARD-V0.8.0.md` (canonical V1.2.1 developer standard; filename kept for link stability)
2. `docs/PLUGIN-ZIP-2.0.md` (canonical Plugin ZIP 2.0 package contract — static & native)
3. `.agents/skills/ailab-app-builder/SKILL.md` (AI Coding Agent workflow, Remote MCP & anti-regression guardrails)
4. `apps/platform-web/public/developer/app-zip-guide.md`
5. `apps/platform-web/public/developer/ailab.example.json`
6. `sdk/native/README.md`
7. `docs/QUALITY_STANDARD.md`

For platform installer/runtime/release code, inspect the current implementation and relevant tests before editing. Do not rely on old runbooks without checking their version and applicability.

## Current application delivery rules (V1.2.1)

- **Prefer Zero-Memory Static AI (`runtime: "static"`) for lightweight AI apps & personal tools**: 0 MiB incremental RAM on shared `installer-static` Nginx, zero-config Traefik HTTP 200 SPA fallback (`spa: true`), Same-Origin Browser AI Gateway (`/api/ai/browser/v1/*`), and Light BaaS (`/api/app-sdk/{me,data,files}` + `/sdk/openinfinite.js`). Deploy directly via built-in Remote Streamable HTTP MCP (`/api/mcp` → `openinfinite_deploy_static`) or `scripts/ailab.mjs init --static` / `pack` / `verify`.
- **Default to Plugin ZIP 2.0 (`ailab.json`) for Next.js full-stack plugins**: only `slug`, `name`, and `version` are required. The host automatically binds the approved immutable Node.js 22 runtime image (do NOT require manual `runtimeDigest` in `ailab.json`, and preserve `pinnedImage` compatibility across runtime rotations).
- **Optional compliance & PWA (proactively confirm PWA)**: `sbom.spdx.json`, `licenses/`, and PWA (`manifest.webmanifest` + `sw.js`) are optional for admin-admitted Plugin ZIP 2.0 (validated automatically when present). Never block packaging on missing SBOM/licenses/PWA for standard admin plugins; however, when creating or packaging an app without an explicit preference, **always proactively ask the user whether to include PWA**.
- **Cross-platform CLI & Remote MCP**: use Remote Streamable HTTP MCP (`/api/mcp` with scoped `oi_mcp_*` platform Agent key created in Admin →「MCP 与开发」) or `scripts/ailab.mjs init|pack|inspect|verify|deploy|status|logs` on macOS, Windows, and Linux. Automatically detect non-Linux `.node`/`.dylib`/`.dll` native binaries and use `--docker` (`linux/amd64` Node 22 container) when native addons are present. Never build apps on the production server.
- **Admin-approved stateful plugins**: unsigned admin-admitted stateful capabilities (`capabilities.database`, `capabilities.storage`, `capabilities.dbSchema`) are allowed **only** when the host policy explicitly enables `allowAdminUnsignedStateful` (or granular `adminUpload.*`; plus optional `allowAdminUnsignedStorageDirectory` for directory-backed storage) AND the administrator confirms capability consent in the installer UI (`approvedCapabilities` verified by the worker). Public marketplace jobs continue to forbid all unsigned ZIPs.
- **Backward compatibility**: preserve App ZIP 1.0 (`format: 1`, `platform: "0.7.x"`), NPKG2/NPKG3, and distinct manifest contracts (`ailab.json`, legacy `manifest.json`, PWA `manifest.webmanifest`, catalog Manifest 1.0, and platform `deployment.json`).
- **Hard security boundaries (never weaken)**:
  - Keep strict ZIP archive verification (traversal, symlinks, overlaps, case/path collisions, CRC, `.env`/`.git` blocking, size/file bounds).
  - Keep strict Remote MCP isolation: `/api/mcp` rejects `Cookie` headers (`403 MCP_NO_COOKIE`), `/api/mcp/keys` enforces admin session + `Origin` + `X-OpenInfinite-Admin: 1` + `/admin` `Referer`, `oi_mcp_*` keys can never access admin/user/AI-key/WeChat/update/uninstall APIs, cannot overwrite native containers, cannot escalate scopes, and obey rate limits + global kill-switch (`mcpDisabled`).
  - Keep secrets out of source, client bundles, `.env`, logs, and package archives; enter config values only through the encrypted admin ingress.
  - Keep container hardening: non-root (`1000:1000`), read-only rootfs, `--cap-drop ALL`, `no-new-privileges`, bounded CPU/RAM/PIDs, no host ports, no arbitrary host mounts, and no platform DB access.
  - Preserve app-scoped `basePath` (`/apps/<slug>`) and PWA scope when PWA is enabled.
  - Preserve platform OTA signing, GitHub Release SLSA provenance verification, and Direct Deploy trust; business Plugin ZIPs and platform deployment packages must never be confused.

## General engineering rules

- Inspect existing source, contracts, SDK, tests, package manager, and deployment behavior before changing code.
- Preserve real app IDs, routes, business data, existing behavior, and UI design language. Never fabricate data or success states.
- Keep changes minimal, typed, cleanly formatted, tested, and backward compatible. Update schema, docs, examples, Skill, and tests together when contracts change.
- Follow `docs/QUALITY_STANDARD.md` for performance and UI quality; record budgets and evidence honestly.
- Do not label fixture tests as real production acceptance. Report `PASS` / `FAIL` / `BLOCKED` / `NOT_RUN` accurately.
- Do not modify live production data, DNS, firewall, trust roots, OTA keys, external publication, or paid services without explicit authorization.

## Versioned documentation

`docs/APP-DEVELOPMENT-STANDARD-V0.8.0.md` and `docs/PLUGIN-ZIP-2.0.md` are the canonical V1.2.1 developer contracts. When implementation changes, update these files, `.agents/skills/ailab-app-builder/SKILL.md`, public developer guides, examples, and relevant tests in the same change.
