# App ZIP 1.0 — V0.7.0 package contract (Legacy Compatibility)

> **Superseded by V0.8.0:** New applications and AI Coding Agents MUST use **[Plugin ZIP 2.0 (`ailab.json`)](PLUGIN-ZIP-2.0.md)** and **[APP-DEVELOPMENT-STANDARD-V0.8.0.md](APP-DEVELOPMENT-STANDARD-V0.8.0.md)**. App ZIP 1.0 remains supported solely for backward compatibility with existing V0.7.x packages.

## Purpose
App ZIP is a deliberately simple unsigned interchange package for administrator-admitted Next.js standalone applications. It does not replace the signed NPKG2/NPKG3 supply-chain format. The admin upload action is the trust boundary: only authenticated administrators can upload, and they must explicitly acknowledge review of the code, origin, permissions, dependencies and licenses.

## ZIP layout
```text
my-app.zip
├── manifest.json          # first local file entry, stored (no compression)
├── payload/               # Next.js standalone output, including public/ and .next/static/
├── licenses/              # upstream license texts and notices
└── sbom.spdx.json         # reviewed, non-empty SPDX 2.2/2.3 document
```
No top-level source archive, node_modules cache outside the standalone payload, build scripts, shell hooks, Dockerfile, arbitrary runtime command, host mount or port declaration is accepted. ZIP entries must be regular files/directories. Symlinks, special files, encrypted entries, ZIP64, duplicate/case-colliding names, traversal, path collisions, oversized files and expansion are rejected.

## Manifest fields
- `format: 1`, `platform: "0.7.x"`
- `id`, `slug`, `version`, `name`, `description`, `basePath`
- `kind: "native"`, `runtime: "ailab-node22-v1"`, `runtimeDigest`, `arch: "linux/amd64"`
- `entrypoint`, `memoryMiB`, `cpu`, `stateless: true`
- `pwa.manifest` and `pwa.serviceWorker` must be exactly `<basePath>/manifest.webmanifest` and `<basePath>/sw.js`
- Optional `configuration` declarations use the existing `{name, required, secret}` schema. Values never belong in the ZIP; the admin UI submits them through the existing encrypted configuration ingress.
The runtime digest must match a platform-approved immutable runtime in `runtime/policy/installer-trust.json`. App ZIP cannot select an image, command, port, network, mount or host capability. Database, storage, migrations and publisher capability grants are not available in this unsigned profile.

## Admission and execution
The installer verifies the ZIP central directory and local headers, manifest schema, Next standalone files, PWA scope/icons, SPDX declaration, license presence, archive bounds and CRC. It extracts only validated regular files into the private staging directory, then uses the existing installer transaction, container ownership, capacity, route and health checks. Existing NPKG2/NPKG3 verification remains unchanged. Marketplace release jobs reject unsigned ZIP.

ZIP SHA-256 and manifest SHA-256 are recorded separately. The manifest digest binds encrypted configuration to the exact declaration set. The package SHA-256 binds the archived ZIP bytes. App code remains untrusted code and is run only after administrator review, inside the existing constrained runtime. ZIP acceptance is not a sandbox guarantee and not a publisher signature.
