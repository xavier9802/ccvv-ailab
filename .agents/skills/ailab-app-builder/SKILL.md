# AILAB App Builder Agent Skill

## Mission
Build applications for CCVV AILAB as real, deployable Next.js applications. Prefer the App ZIP 1.0 workflow for administrator-managed, stateless apps. Keep signed NPKG3 for database, persistent storage, migrations and publisher-scoped distribution.

## Mandatory reading
- `AGENTS.md`
- `docs/APP-ZIP-1.0.md`
- `apps/platform-web/public/developer/app-zip-guide.md`
- `apps/platform-web/public/developer/native-builder-guide.md`
- `docs/INSTALLER-RUNBOOK.md`
- `docs/QUALITY_STANDARD.md`
- `sdk/native/README.md`

## Workflow
1. Inspect the existing app, repository, SDK, runtime and platform version before changing code. Preserve app identity, routing, data and existing features.
2. Produce a short implementation plan with affected files, data changes, security boundaries and tests. Do not stop for routine approval; ask only when a destructive or external action needs owner authorization.
3. Use the platform SDK, app-scoped base path and real PWA support. Do not invent server APIs or platform capabilities.
4. Keep secrets out of source, client bundles, build logs, package files and SBOM. Declare configuration names only; values enter through the authenticated encrypted admin flow.
5. Build in a disposable external Linux AMD64 / Node.js 22 environment, never on the production Lite host. Do not expose production credentials, signing keys or Docker socket to app build scripts.
6. Run the relevant unit, type, schema, license and runtime tests. Package with `node scripts/app-zip.mjs pack`; inspect with `node scripts/app-zip.mjs inspect`; record ZIP SHA-256, manifest SHA-256 and test results.
7. Upload only after an administrator reviews the source, dependency tree, SPDX evidence, license notices and app behavior. ZIP is unsigned; it is not proof of publisher identity.
8. Report exact commit, artifact digest, tests PASS/FAIL/BLOCKED/NOT_RUN, deployment steps and remaining integration checks.

## Package boundary
App ZIP 1.0 is limited to Next.js standalone, stateless native apps, platform-approved Node 22 runtime digest, PWA, and optional declared configuration. Do not add database, storage, migrations, custom runtime image, arbitrary commands, ports, Docker options or host mounts. For those capabilities use the signed NPKG3 publisher approval workflow. Never weaken package validation to make a broken app install.
