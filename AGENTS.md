# CCVV AILAB Repository Agent Instructions — V0.8.0

**Current baseline: CCVV AILAB V0.8.0 (Plugin ZIP 2.0).** The default application delivery format is **Plugin ZIP 2.0 (`ailab.json`)**, built cross-platform on macOS/Windows/Linux via `scripts/ailab.mjs`. App ZIP 1.0 (`manifest.json`, V0.7.x) and signed NPKG2/NPKG3 remain fully backward compatible. Historical V0.3/V0.4/V0.5 documents must not override the current contract.

## Mandatory reading

For application development, read in this order:

1. docs/APP-DEVELOPMENT-STANDARD-V0.7.0.md
2. docs/APP-ZIP-1.0.md
3. .agents/skills/ailab-app-builder/SKILL.md
4. apps/platform-web/public/developer/app-zip-guide.md
5. apps/platform-web/public/developer/native-builder-guide.md
6. sdk/native/README.md
7. docs/QUALITY_STANDARD.md

For platform installer/runtime/release code, inspect the current implementation and relevant tests before editing. Do not rely on old runbooks without checking their version and applicability.

## Current application delivery rules

- Default new Next.js applications to **Plugin ZIP 2.0 (`ailab.json`)**: only `slug`, `name`, and `version` are required; platform automatically binds the host's currently approved Node.js 22 runtime digest (do not require manual `runtimeDigest`). PWA, `sbom.spdx.json`, and `licenses/` are optional for admin-admitted plugin uploads (validated automatically when present).
- Unsigned admin-admitted stateful capabilities (`capabilities.database`, `capabilities.storage`, `capabilities.dbSchema`) are allowed **only** when the host policy explicitly enables `allowAdminUnsignedStateful` (or granular `adminUpload.*`) AND the administrator confirms the capability consent in the installer UI (`approvedCapabilities` verified by the worker). Public marketplace jobs continue to forbid all unsigned ZIPs.
- Preserve App ZIP 1.0 and NPKG2/NPKG3 backward compatibility. Do not weaken ZIP archive security checks (traversal, symlinks, CRC, `.env`/`.git`, bounds) or container hardening.
- Cross-platform packaging (`scripts/ailab.mjs init|pack|inspect`) supports macOS, Windows, and Linux; when non-Linux native `.node`/`.dylib`/`.dll` binaries are detected, require `--docker` Linux AMD64 builds.
- Keep App ZIP manifest (format 1, platform 0.7.x), NPKG3 manifest (platform 0.5.x), PWA manifest.webmanifest, catalog Manifest 1.0 and platform deployment.json distinct.
- Runtime digest must come from the real read-only host installer policy. Never invent or reuse placeholder digests.
- Build outside production on disposable non-root Linux AMD64 / Node.js 22. Do not expose production credentials, signing keys, or Docker Socket to app build scripts.
- Preserve app-scoped basePath and PWA scope; do not share Service Worker caches or sensitive data across apps.
- Keep secrets out of source, client bundles, logs, package archives and SBOM. App ZIP configuration values are entered through the encrypted admin ingress; protect the host-side config files and backups.
- Preserve non-root, read-only-rootfs, no-capability, no-new-privileges, bounded CPU/RAM/PIDs, no host ports, no arbitrary host mounts and no platform DB access for app containers.
- Preserve platform OTA signing and Direct Deploy trust. App ZIP unsigned admission does not change the platform's own update verification.

## General engineering rules

- Inspect existing source, contracts, SDK, tests, package manager and deployment behavior before changing code.
- Preserve real app IDs, routes, business data, existing behavior and UI design language. Never fabricate data or success states.
- Keep changes minimal, typed, tested and backward compatible. Update schema, docs, examples, Skill and tests together when contracts change.
- Performance First and PWA by Default: follow docs/QUALITY_STANDARD.md; record budgets and evidence.
- Do not label fixture tests as real production acceptance. Report PASS / FAIL / BLOCKED / NOT_RUN accurately.
- Do not modify live production data, DNS, firewall, trust roots, OTA keys, external publication or paid services without explicit authorization.
- Deployment-center update packages are for the AILAB platform; application ZIPs are for business apps. Do not substitute one for the other.

## Versioned documentation

docs/APP-DEVELOPMENT-STANDARD-V0.7.0.md is the canonical V0.7.0 developer contract. When implementation changes, update this file, public developer guides, the App Builder Skill, examples and relevant tests in the same change.
