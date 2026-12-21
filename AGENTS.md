# CCVV AILAB Repository Agent Instructions — V0.8.0

**Current canonical baseline: CCVV AILAB V0.8.0 (Plugin ZIP 2.0).**  
The default application delivery format is **Plugin ZIP 2.0 (`ailab.json`)**, built cross-platform on macOS, Windows, and Linux via `scripts/ailab.mjs`. Legacy App ZIP 1.0 (`manifest.json`, V0.7.x) and signed NPKG2/NPKG3 remain backward compatible for existing apps and public marketplace publishing, but **must NOT be used as the default workflow for new apps**. Historical V0.3/V0.4/V0.5/V0.7.0 documents must never override the current V0.8.0 contract.

## Mandatory reading

For application/plugin development, read in this order:

1. `docs/APP-DEVELOPMENT-STANDARD-V0.8.0.md` (canonical V0.8.0 developer standard)
2. `docs/PLUGIN-ZIP-2.0.md` (canonical Plugin ZIP 2.0 package contract)
3. `.agents/skills/ailab-app-builder/SKILL.md` (AI Coding Agent workflow & anti-regression guardrails)
4. `apps/platform-web/public/developer/app-zip-guide.md`
5. `apps/platform-web/public/developer/ailab.example.json`
6. `sdk/native/README.md`
7. `docs/QUALITY_STANDARD.md`

For platform installer/runtime/release code, inspect the current implementation and relevant tests before editing. Do not rely on old runbooks without checking their version and applicability.

## Current application delivery rules (V0.8.0)

- **Default to Plugin ZIP 2.0 (`ailab.json`)**: only `slug`, `name`, and `version` are required. The host automatically binds the approved immutable Node.js 22 runtime image (do NOT require manual `runtimeDigest` in `ailab.json`, and preserve `pinnedImage` compatibility across runtime rotations).
- **Optional compliance & PWA (proactively confirm PWA)**: `sbom.spdx.json`, `licenses/`, and PWA (`manifest.webmanifest` + `sw.js`) are optional for admin-admitted Plugin ZIP 2.0 (validated automatically when present). Never block packaging on missing SBOM/licenses/PWA for standard admin plugins; however, when creating or packaging an app without an explicit preference, **always proactively ask the user whether to include PWA**.
- **Cross-platform CLI**: use `scripts/ailab.mjs init|pack|inspect` on macOS, Windows, and Linux. Automatically detect non-Linux `.node`/`.dylib`/`.dll` native binaries and use `--docker` (`linux/amd64` Node 22 container) when native addons are present. Never build apps on the production server.
- **Admin-approved stateful plugins**: unsigned admin-admitted stateful capabilities (`capabilities.database`, `capabilities.storage`, `capabilities.dbSchema`) are allowed **only** when the host policy explicitly enables `allowAdminUnsignedStateful` (or granular `adminUpload.*`; plus optional `allowAdminUnsignedStorageDirectory` for directory-backed storage) AND the administrator confirms capability consent in the installer UI (`approvedCapabilities` verified by the worker). Public marketplace jobs continue to forbid all unsigned ZIPs.
- **Backward compatibility**: preserve App ZIP 1.0 (`format: 1`, `platform: "0.7.x"`), NPKG2/NPKG3, and distinct manifest contracts (`ailab.json`, legacy `manifest.json`, PWA `manifest.webmanifest`, catalog Manifest 1.0, and platform `deployment.json`).
- **Hard security boundaries (never weaken)**:
  - Keep strict ZIP archive verification (traversal, symlinks, overlaps, case/path collisions, CRC, `.env`/`.git` blocking, size/file bounds).
  - Keep secrets out of source, client bundles, `.env`, logs, and package archives; enter config values only through the encrypted admin ingress.
  - Keep container hardening: non-root (`1000:1000`), read-only rootfs, `--cap-drop ALL`, `no-new-privileges`, bounded CPU/RAM/PIDs, no host ports, no arbitrary host mounts, and no platform DB access.
  - Preserve app-scoped `basePath` (`/apps/<slug>`) and PWA scope when PWA is enabled.
  - Preserve platform OTA signing and Direct Deploy trust; business Plugin ZIPs and platform deployment packages must never be confused.

## General engineering rules

- Inspect existing source, contracts, SDK, tests, package manager, and deployment behavior before changing code.
- Preserve real app IDs, routes, business data, existing behavior, and UI design language. Never fabricate data or success states.
- Keep changes minimal, typed, cleanly formatted, tested, and backward compatible. Update schema, docs, examples, Skill, and tests together when contracts change.
- Follow `docs/QUALITY_STANDARD.md` for performance and UI quality; record budgets and evidence honestly.
- Do not label fixture tests as real production acceptance. Report `PASS` / `FAIL` / `BLOCKED` / `NOT_RUN` accurately.
- Do not modify live production data, DNS, firewall, trust roots, OTA keys, external publication, or paid services without explicit authorization.

## Versioned documentation

`docs/APP-DEVELOPMENT-STANDARD-V0.8.0.md` and `docs/PLUGIN-ZIP-2.0.md` are the canonical V0.8.0 developer contracts. When implementation changes, update these files, `.agents/skills/ailab-app-builder/SKILL.md`, public developer guides, examples, and relevant tests in the same change.
