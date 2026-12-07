# Native Runtime 2.0 — V0.5.0 development
Baseline: 0.4.0-alpha.5 / 56f42a431c4eec85750eccd25431f63b19b739d2. Development only; no stable feed change.
## Scope
Target supported Next.js self-hosted Node features with explicit compatibility tests, not Vercel-only service parity. Preserve static and single-root NPKG V2 packages, immutable shared runtime, read-only code, isolation, PWA requirement, OTA signing and zero additional GitHub spend.
## First increment
Optional signed native manifest field `entrypoint` (e.g. `apps/web/server.js`); omission retains legacy `server.js` and stored spec shape.
Build command: `node scripts/stage-native.mjs PROJECT /tmp/new-stage REVIEWED_SBOM apps/web/server.js`. PROJECT is the Next app directory; use standalone output, appropriate outputFileTracingRoot and basePath. The stage preserves the traced workspace and copies assets beside the nested server. Destination must be outside PROJECT.
Installer uses validated entrypoint, matching working directory and bounded temporary cache. No arbitrary command, mount, port or privilege. Old cores reject the new manifest field; deploy compatible Core AND installer worker before using it.
Fixture tests cover staging, package signature round trip, rejected paths and Docker arguments. Real Next build, Docker and browser tests remain necessary.
## Next engineering gates
1. Real App/Pages Router, SSR/SSG, RSC, Server Actions, API, Proxy/Middleware, streaming, image, PWA and deep-link tests.
2. Versioned NPKG 3 runtime configuration, scoped secret injection, resource policies; retain V2 reader.
3. Persistent cache/ISR, quota-controlled app storage, isolation, restart and restore.
4. PostgreSQL provisioning, migrations, compatible upgrades/rollback and backup/restore; keep experimental DB profile gated.
5. Builder/SDK, signed fixture installs, regression tests, Core/worker OTA compatibility and release/server acceptance.
The 2 GB Lite host remains capacity limited. No production release until gates and release authorization pass.

## Second increment: NPKG3 configuration profile (development)
- NPKG3 uses a separate magic and signed index format 3. V2 reading and writing remain unchanged. The initial V3 profile supports only stateless Native applications with nonempty configuration declarations; platform compatibility identifier remains 0.4.x during development. Old workers reject NPKG3.
- Manifest configuration entries: {name, required, secret}. Only APP_* (excluding reserved names) and explicitly permitted provider API keys. No defaults/values in signed metadata. Trusted publisher must explicitly have allowConfiguration:true in installer policy.
- Pack with node scripts/npkg2.mjs pack3 STAGE MANIFEST KEY_ID PRIVATE OUT. Before installing, privileged operator provisions values via stdin using node scripts/provision-app-config.mjs PACKAGE TRUST_POLICY INSTALLER_HOST_ROOT < /secure/values.json. Do not place values in a repo, package, chat, logs or command arguments. Use a root-protected input file; remove safely after provisioning. Per-app/per-package digest file, root:1000 mode 0440 in root-only 0700 directory. No overwrite, no automatic adoption or deletion. No encryption-at-rest claim; backups require protection. The application and host administrator can read its own secrets.
- Worker fails closed for missing/invalid configuration, mounts only the exact read-only configuration file, and Node 22 --import loads declared values into the application process before server.js. Docker inspect arguments and catalog contain names, not values. NEXT_PUBLIC_* and privileged runtime keys are forbidden. Configured-app upgrades/rollback are deliberately blocked pending transactional secret rotation/lifecycle. Stop/start checks existing config; no hot rotation or admin UI value entry yet. Uninstall retains config for operator review; no automatic reuse across releases.
- Tests added for format mismatch, old packages, publisher gate, signed declarations, reserved names and constrained runtime arguments. Actual root permissions, Docker execution and Next compatibility remain pending CI/integration acceptance.
