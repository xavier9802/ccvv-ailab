# CCVV AILAB V0.7.0 · ZIP-first App Builder

AILAB 0.7.0 introduces **App ZIP 1.0** for administrator-admitted, unsigned Next.js standalone applications. ZIP is an import format, not a publisher identity or signature. The administrator reviews and explicitly accepts the app before upload. Existing signed NPKG2/NPKG3 remains supported.

## Supported profile
- Next.js standalone, Linux AMD64, Node.js 22 pinned runtime `ailab-node22-v1`
- App-scoped `basePath=/apps/<slug>`, PWA manifest and service worker
- Stateless applications only; configuration declarations are supported and values are entered through the existing encrypted admin configuration flow
- Database, persistent storage, stateful migrations and publisher-delegated capabilities remain on signed NPKG3
- Package limits: 200 MiB ZIP, 384 MiB expanded, 96 MiB per file, 12,000 ZIP entries
- ZIP must contain `manifest.json` as its first local file entry, `payload/`, `licenses/` and a non-empty reviewed SPDX `sbom.spdx.json`

## Build workflow
1. Develop with the repository's Next.js Runtime SDK. Keep the app standalone, app-scoped and PWA-ready. Never put production credentials or secrets in source, build output, ZIP or SBOM.
2. Prepare the native stage with the existing trusted external builder. Run on Linux AMD64 / Node.js 22, non-root, in a disposable build environment with no production secrets:
   ```bash
   node scripts/native-builder.mjs doctor /path/to/workspace apps/web manifest.json
   node scripts/native-builder.mjs prepare /path/to/workspace apps/web manifest.json reviewed-sbom.json /tmp/ailab-prepared --build --install
   ```
3. Pack the stage as ZIP. This converts the reviewed NPKG3 native manifest to the App ZIP 1.0 profile and refuses database/storage profiles:
   ```bash
   node scripts/app-zip.mjs pack /tmp/ailab-prepared/stage /tmp/ailab-prepared/manifest.json /tmp/myapp.zip
   node scripts/app-zip.mjs inspect /tmp/myapp.zip
   ```
4. Inspect the ZIP, manifest, SBOM, licenses and app behavior. Keep the exact SHA-256 of the ZIP with the release record. Do not treat a non-empty SBOM as proof of license review.
5. In AILAB Admin → 应用安装与发行中心, select the ZIP, review it, acknowledge the administrator trust prompt and upload. The server re-parses the central directory, rejects traversal, symlinks, special files, duplicate/colliding paths, ZIP64/encryption and oversized expansion; verifies CRC/size, PWA scope, manifest, SPDX presence and approved runtime; extracts into a private staging area; then uses the existing isolated runtime, route ownership, capacity checks and health-gated activation.
6. For an update, select the existing app's update action and upload a higher semantic version of the same app ID/slug/base path. Keep the previous release for rollback. No unattended ZIP marketplace installation is allowed.

## App ZIP manifest
Use `apps/platform-web/public/developer/app-zip-manifest.example.json`. Replace every example value, especially `runtimeDigest`, with the exact digest already approved in the host's read-only installer policy. Do not guess a digest. The PWA paths must exactly match `basePath`.

## Trust and security boundary
Unsigned ZIP is accepted only through an authenticated administrator upload and an explicit human trust acknowledgement. It does not grant an external publisher identity. The app still executes code, so review its source, dependencies, SBOM, licenses and permissions before import. Runtime image digest remains platform-approved; application containers retain read-only rootfs, non-root UID, no capabilities, no host ports, bounded CPU/RAM/PIDs, no Docker socket and no platform database network unless a separately approved signed profile provides it. ZIP does not bypass server-side checks.

Do not use ZIP for untrusted public uploads, multi-tenant publisher distribution, database/storage-bearing apps or packages that require publisher-scoped capabilities. Use signed NPKG3 for those profiles. Never run builds on the 2 GiB production host.

## Agent workflow
Read `AGENTS.md`, this guide, `docs/APP-ZIP-1.0.md`, `docs/INSTALLER-RUNBOOK.md` and `docs/QUALITY_STANDARD.md` before changing an app package. Agents must inspect the existing code and actual SDK before coding, preserve current app behavior, implement real PWA and health paths, add tests, build outside production, package with App ZIP, inspect the resulting artifact and report exact tests. Do not claim deployment or acceptance from a successful compile alone.
