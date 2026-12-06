# CCVV AILAB 0.4.0-alpha — Unified Runtime & Application Installer

Actual authoring-environment validation (Node 22.16.0):

- New installer tests: 18/18 PASS. Actual file streaming pack/sign/verify/extract, upload API with test store, static lifecycle with real temporary files and simulated gateway/health, native lifecycle with simulated Docker adapter. No real Docker/Traefik/PG exercised.
- Legacy unit suite 121/122: one known BLOCKED test importing absent `tencentcloud-sdk-nodejs-tcbr` dependency. No skips or assertion weakening; version assertion updated to 0.4.0-alpha.
- Self-host 14/14; license tools 8/8; Manifest V1 schema 16/16.
- Starter inherited tests 5/5; Builder inherited tests 13/13. New NPKG2 code byte-identical across Core, DevKit, Starter, embedded Starter.
- TS/TSX syntax transpilation PASS (4 modified files); not full TypeScript typecheck. Compose YAML parsed; not Docker Compose runtime validation.
- Real static character counter .npkg generated and signed with ephemeral demo key, index and all 3 file digests verified by extraction; exact-app public trust policy supplied, no private key distributed. No installation on actual server or full browser QA. SBOM describes sample with no external dependencies; rights still reserved, no public license grant.
- Docker base runtime build, OCI SBOM, actual npm transitive license scan, pnpm frozen install, full Next build, true PostgreSQL locking, actual upload via reverse proxy, native Next standalone build/mount, memory/CPU, disk and network metrics: NOT_RUN. Production installer defaults disabled. No claims of production readiness.

Read `docs/INSTALLER-RUNBOOK.md` and `docs/NPKG2.md`. Known limitations: trusted first-party packages only; no DB provisioning/config/data volumes/updates/rollback; one active job; latest job + audit only; ambiguous interrupted job needs manual reconciliation, no auto recovery UI. Fixed path, ASCII filenames, single-root standalone. No public distribution before license clearance.

## V5 target integration supplement (not full V5.0)
See docs/V5-INTEGRATION.md. Fresh test logs: docs/validation-v5-target/. Installer 27/27, Selfhost 14/14, Schema 16/16, Compliance 8/8, Unit 121/122 (historic tcbr SDK missing). Full dependency install, typecheck/build, browser, Docker, PostgreSQL and real server not run. New DB profile is disabled by default and requires separate operator approval and actual security/functional tests.

## Update Engine overlay

22/22 Python and 14/14 Node updater tests PASS; existing unit 121/122 (historical cloud SDK missing), installer 27/27, Selfhost 14/14, schema 16/16, license tooling 8/8. Syntax/YAML checks only. Real Next.js build, Docker, systemd, OCI registry, PostgreSQL and server acceptance NOT_RUN. See ecosystem-level `UPDATE-ENGINE-VALIDATION.md`.
