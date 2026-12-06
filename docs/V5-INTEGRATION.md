# CCVV AILAB — V5.0 target integration candidate (NOT a complete V5.0)

Baseline: V0.4.0-alpha Self-Hosted Lite. Compatibility/version identifiers remain 0.4.0-alpha deliberately: legacy App Manifest compatibility ranges and NPKG V2 are not silently broken. This source bundle is a single integration delivery, not a new production version. Prior feature and test claims must be read with their recorded limits.

## Actual changes

- The installer archives each signed package, revalidates the current and proposed package before switching versions, and retains one previous signed archive. Higher versions of the same ID, slug and kind can replace an existing running **stateless** app. The switch has downtime. The previous signed release is reinstalled when new health fails and ownership-safe cleanup succeeds. An ambiguous external side effect becomes NEEDS_ATTENTION, not blind replay.
- Existing V0.4.0 installs require the original identical signed package through “补录原包” before upgrading. A different publisher/index, runtime or version is rejected. No upgrade or rollback of database profiles yet.
- Installation/upgrade/rollback records are bounded to 50 historical entries; capacity panel reports catalog quotas (including stopped containers), running count and actual incoming-volume free bytes, not real-time measured CPU/RAM.
- NPKG V2 accepts an experimental native profile `stateless:false, database:"postgresql"`; all other restrictions continue. Older cores will reject this new profile. Existing static/stateless NPKG V2 and NPKG V1 remain compatible. Duplicate issuer IDs are rejected. Database support requires both `allowDatabase:true` on the uniquely scoped trusted issuer and worker-only `NP_DATABASE_PROVISIONING=true`.
- Database provisioner uses a fixed deterministic DB/role name per app ID, random password, separate app-data network and one file mount for app-specific credentials; no uploaded SQL or host hooks. No application gets the administrator credential. It creates a fresh independent database and nonprivileged role, connection limit 2; refuses existing resources and any connectable database with PUBLIC CONNECT. A failed provisioning attempt after external mutation is left for operator reconciliation; no automatic DROP or adoption. Uninstall/upgrade/rollback of database profiles are deliberately blocked. The app must implement reviewed initialization/migrations and identity-aware readiness itself. The included Starter has credential-file support and readiness identity, but its Notes sample is not a real authenticated DB application.
- Added operator-only `snapshot-v5.sh` for offline cluster and installer snapshot. It checks Core/Worker/managed containers are stopped, but the operator must also quiesce any Registered apps / external writers. Snapshot contains secrets; encrypt off-host and test restore on a separate PG instance. No automatic restore.

## Upgrade / acceptance

1. Read the original `INSTALLER-RUNBOOK.md`, then this file. Do not reset the database, change the brand, alter existing routes, publish proprietary source, or enable legacy and new workers together. Preserve current `.env`, policies, routes, app data and image digests.
2. Externally install frozen dependencies and run full build/typecheck and test scripts. Generate actual image SBOM/strict license evidence. Build Core/Worker and shared runtime with the original Dockerfiles. No source builds on the 2GB host. Use private registry/authorized artifacts only.
3. Execute `prepare-installer.sh` to add the root-owned archive directory; upgrade Core and Worker using real immutable refs. Preserve `NP_INSTALLER_ENABLED=false` until reviewed. Check archive permissions; Core has no archive mount. Signed static sample pair in the outer archive: review source, add the narrowly scoped test key without replacing policy; install v1, upload v2 via the app row, verify content and route, roll back, stop/start and uninstall. If current version has no signed archive, first upload exact original package. Check actual Docker native install and switching with an externally built sample. Record downtime and disk peak, including both staged archives.
4. Optional DB test only after explicit owner approval, backup and dedicated PostgreSQL isolation review. Run `sudo bash infra/selfhost/scripts/prepare-db-provisioning.sh --approve-dedicated-instance`, check that the PUBLIC CONNECT query returns zero rows, then use `docker compose -f compose.yaml -f compose.database.yaml --profile installer ...` consistently. This override attaches PostgreSQL to the internal app-data network and mounts the root-only PG admin credential to the privileged installer (never to Core/apps); it may recreate DB container and cause downtime. Restrict policy to the actual reviewed issuer + app IDs; add `allowDatabase:true` only to that issuer. Review PG statement logging and backup access: SQL errors can contain sensitive role setup data. Build a genuine database app externally using the example manifest, implement idempotent first-time schema initialization, `/api/health`, `/api/ready` returning status ok/appId/version/basePath, independent authentication, and license audit. Verify both health endpoints, inspect DB ownership/role and app-data network, test cross-DB denial and that admin URL is inaccessible. Test failure/reconciliation and stop/start. Do not enable production DB provisioning unless these real tests pass. Never attempt to delete the app DB via this candidate.
5. Confirm actual 2GB resource use and OOM behavior; validate HTTPS, static assets, deep links, malicious package rejection, worker interruption, and UI. Full Next.js build / Docker / PostgreSQL / Traefik / browser / server tests were not performed in the authoring environment. Do not assert all gates passed.
6. For offline snapshot use `snapshot-v5.sh --confirm-quiescent` only after maintenance approval and quiescing all writers. Restore must be tested in isolation; never import cluster SQL into an active production cluster. No automatic restoration is included.

## Scope and release gates

| Goal | Candidate implementation | Gate |
|---|---|---|
| Shared runtime, package upload, static/native install | inherited | real server pending |
| Upgrade and rollback | stateless only, signed archive switch | unit/filesystem/mocked health passes; real server pending |
| DB resource assignment | experimental first provisioning, gated | SQL plan & policy tests; actual PostgreSQL and Docker pending |
| Persistent DB migrations, filesystem storage, safe DB uninstall/restore | not implemented | blocked |
| Resource scheduler | capacity display, existing limits | automatic scheduling/GC not implemented |
| Platform backup | offline snapshot script | shell syntax; actual backup/restore pending |
| Common SSO, SDK, storage API, notification, AI Gateway | not implemented | blocked |
| App marketplace, issuer portal, private registry | not implemented | blocked |
| AI factory, automated CI per business app, intelligent operations | existing App Builder tooling only; full orchestration not implemented | blocked |
| V5.0 full functionality / release | not achieved | do not mark production ready |

A source candidate can be reviewed as one bundle, but cannot satisfy the full V5.0 acceptance criteria. Preserve the existing roadmap and security constraints. No real server access or deployment in this turn.
