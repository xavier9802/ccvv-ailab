# CCVV AILAB Repository Agent Instructions — V0.7.0

**Current production baseline: CCVV AILAB V0.7.0.** The current application delivery default is App ZIP 1.0. Historical V0.3/V0.4/V0.5 documents describe older behavior and must not override the current V0.7.0 contract.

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

- Default new stateless Next.js applications to unsigned App ZIP 1.0, administrator-admitted through the authenticated installer UI and explicit trust acknowledgement.
- Do not claim ZIP is publisher-signed, publisher-authenticated, or suitable for public marketplace release.
- Keep PostgreSQL, persistent storage, schema migrations, stateful lifecycle and publisher-delegated capabilities on the existing signed NPKG3 route with exact approved policy.
- Preserve NPKG2/NPKG3 backward compatibility. Do not weaken package validation to make an app install.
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
