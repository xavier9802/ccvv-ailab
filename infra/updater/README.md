# AILAB Update Engine — V1.0.x

## Recommended Mode: GitHub Release + Immutable Public GHCR + Host SLSA Attestation Verification

Self-hosted instances upgrade directly from official public GitHub Releases (`xavier9802/ccvv-ailab`) and public GHCR images (`ccvv-ailab-core`, `ccvv-ailab-worker`, `ailab-node22-v1`) without offline Ed25519 private keys, monotonic feed sequences, or manual `direct-deploy.json` baseline maintenance, while preserving full cryptographic provenance verification:

1. **Publish**: Pushing a Git tag (`vX.Y.Z`) or triggering `workflow_dispatch` on `refs/heads/main` runs `.github/workflows/release-images.yml`, which pushes immutable `linux/amd64` `core` & `worker` images to public GHCR (`@sha256:...`), reuses (or builds when changed) the pinned stable `ailab-node22-v1` plugin runtime digest, generates `ailab-release.json` (format 2 with `core`/`worker`/`runtime`), signs SLSA Build Provenance via `actions/attest-build-provenance`, verifies it in CI, and uploads both `ailab-release.json` and `ailab-release.attestation.jsonl` to the public GitHub Release.
2. **Host cryptographic verification**: Before accepting any release (online or offline), `agent.py` verifies `ailab-release.json` against `ailab-release.attestation.jsonl` using root-owned `/usr/bin/gh attestation verify` and `/var/lib/ailab-updater/direct-trusted-root.jsonl` — pinning exact repository ID (`1485355549`), exact signer workflow (`.github/workflows/release-images.yml`), exact `sourceCommit`, restricted `sourceRef` (`refs/heads/main` or `refs/tags/<tag>`), hosted runners only, and approved GHCR image repositories.
3. **One-time host setup (fresh server or migration)**:
   - Fresh server: `sudo bash infra/selfhost/scripts/ailab-host.sh init` enables the updater automatically (see `infra/selfhost/README.md`).
   - Existing host migration:
     ```sh
     sudo bash infra/selfhost/scripts/enable-updater.sh --approve
     ```
   This verifies `/usr/bin/gh`, reuses or initializes `/var/lib/ailab-updater/direct-trusted-root.jsonl`, switches `/var/lib/ailab-updater/config.json` to `github-release`, enables `ailab-updater.service`, sets `NP_UPDATE_ENABLED=true`, and recreates `core`.
4. **Upgrade or Rollback**:
   - **Admin UI**: Open **管理控制台 → 系统更新** → **检查最新版本** → **立即更新** (or **恢复上一版本**).
   - **Host CLI**:
     ```sh
     sudo bash infra/selfhost/scripts/upgrade-platform.sh --latest --check-only
     sudo bash infra/selfhost/scripts/upgrade-platform.sh --latest
     sudo bash infra/selfhost/scripts/upgrade-platform.sh --rollback
     ```

---

## Legacy OTA Signed Feed Mode (Historical Compatibility Reference Only)

> **Historical note**: The section below documents the pre-V0.8.6 offline Ed25519 signed-feed OTA workflow kept strictly for backward compatibility with older hosts. Current production releases (`v0.9.0+` / `v1.0.x`) use the public GitHub Release + SLSA Provenance mode above.


This overlay preserves the V5 Blue Orbit/NPAS 2.1 baseline. Core, Worker and an approved runtime can be upgraded through **管理控制台 → 系统更新**. The agent is a dedicated **host systemd service**, not the container agent mentioned in the earlier implementation record. It is a high-trust root service (Docker administration is host-equivalent). Only a read-only Unix socket directory is mounted into Core. The updater itself, Compose definitions, PostgreSQL major versions, Traefik, and OS packages still require reviewed operator maintenance.

## One-time installation (WorkBuddy, staging first)

1. Back up the existing server using its actual verified procedure. Record existing Compose project name, exact paths and active optional profiles. This implementation is for the included Compose `name: next-platform`; custom project names, nonstandard `.env` syntax, unrecognized overlays, and non-AMD64 installations require operator review. Preserve existing volumes, routes, domain, configuration and business apps. Do not run `configure.py` against an existing install.
2. (Legacy manual build path) Build Core and Worker on an external Linux/amd64 builder using frozen dependencies. Run `pnpm typecheck`, `pnpm build`, `pnpm test:local`, `pnpm test:selfhost`, `pnpm test:installer`, `pnpm test:updater`, `pnpm test:schema`, and license gates. For the current automated public release workflow, use `.github/workflows/release-images.yml` described at the top of this document.
3. Update the existing deployment's `compose.yaml` with the new Core environment and read-only IPC mount; retain the existing database overlay if enabled. Do not overwrite an independently customized Compose blindly. Deploy the reviewed Core and Worker image refs once with `NP_UPDATE_ENABLED=false`. Verify existing apps, DB, HTTPS, login, and installation. If a Worker is active, update it to the reviewed current source as part of the one-time transition, using the existing maintenance procedure.
4. On an approved offline signing machine, generate an Ed25519 keypair (private key never on the server):

```sh
umask 077
openssl genpkey -algorithm ED25519 -out release-private.pem
openssl pkey -in release-private.pem -pubout -out release-public.pem
```

5. Copy `config.example.json` to a private operator config file and replace every placeholder with the actual absolute project path, public HTTPS origin, approved HTTPS feed URL, channel, key ID, and exact allowed OCI repository names. Set `databaseOverlay` to the actual Compose mode. The feed must not redirect; a static private/authenticated-access arrangement may require operator adaptation (this candidate uses an HTTPS endpoint without bearer token). Registry access uses the server's Docker credential context (`/root/.docker/config.json`), with narrowly scoped read-only credentials. Never use production keys in test fixtures. Release publication needs owner-approved registry and feed.
6. Run from the reviewed source directory, on the server as root:

```sh
python3 infra/updater/prepare.py --config /secure/path/approved-config.json --public-key /secure/path/release-public.pem --current-version ACTUAL_RELEASE_VERSION --current-sequence ACTUAL_RELEASE_SEQUENCE
systemctl daemon-reload
systemctl enable --now ailab-updater
```

Replace the last two placeholders with the actual externally assigned release version and integer sequence, e.g. `5.0.0-rc.1` and `1` only if that is your verified release. The initializer refuses to overwrite existing updater state/key/service. The installed service is `/usr/local/lib/ailab-updater/agent.py`, private state and backups are `/var/lib/ailab-updater`, IPC is `<project>/runtime/updater-ipc`. Verify root-only state, `token` 0440 root:GID1000, socket 0660 root:GID1000, no public listener. If service setup fails, inspect `journalctl -u ailab-updater` (redact secrets), do not bypass checks.
7. Set exactly one `NP_UPDATE_ENABLED=true` in existing `.env`, preserve other settings; recreate Core with the exact active Compose files and reviewed image (`docker compose ... up -d --no-deps --force-recreate --pull never core`). Keep this feature disabled until staging tests pass. Check `/api/ready`, administrator login, and the new System Update panel. Confirm the IPC mount is read-only and Core has no Docker socket. No automatic nightly upgrade: administrators explicitly confirm every release.

## Routine release publication

Build and test a new Core (and Worker if changed) externally; retain old digest and old runtime images. All newer Core releases must retain the update API, IPC mount contract, maintenance gate and existing data compatibility. Publish only to approved repositories. `release.example.json` is a schema illustration and intentionally invalid for deployment. Fill actual version, monotonic sequence, exact current `fromSequence`, channel, Unix issued/expires timestamps (≤30 days), immutable single-platform OCI digests, notes, and `rollbackCompatible: true` only after verification. The release source must be approved; version sequences are local to this installation/channel. No downgrade by replay: rollback retains the highest accepted sequence; issue a new greater sequence for the next upgrade with the restored `fromSequence`.

Sign on the offline workstation:

```sh
python3 infra/updater/release-sign.py release.json release-private.pem stable.json --key-id owner-release-1
```

Publish `stable.json` to the configured HTTPS feed. The signed envelope uses raw UTF-8 manifest bytes encoded as base64 and an Ed25519 signature (no ambiguous canonicalization). The private key remains offline. All update requests use fixed operations, pinned feed/key/repository and exact digest. Browser never supplies a Docker command, host path, or arbitrary URL.

In the admin panel: **检查在线更新 → 查看已签名版本与预检 → 确认维护窗口 → 确认升级**. Core may briefly disappear while restarting; refresh the panel once it returns. The independent agent persists progress across the Core restart. It checks project/overlay identity, running Core/DB, local current digest, disk reserve, and active application jobs; pulls missing OCI layers before maintenance, then checks again. It prevents new platform/installer mutations via a maintenance marker, stops only Core and active Worker/Installer services, checks again for pending jobs, backs up, switches, and probes exact container image ID, running state, Docker health and public HTTPS `/api/ready`. PostgreSQL, Traefik, static services and business containers are not intentionally restarted. There is no promise of zero downtime.

## Database migration and backup boundary

Signed `migrations` may contain **only** declarations of additive nullable columns on `np_catalog` or `np_catalog_audit`, with unique id, safe identifier and one of the allowed types: text/bigint/boolean/jsonb/timestamptz. Example:

```json
{"id":"add_status_hint","table":"np_catalog_audit","column":"status_hint","type":"text"}
```

Applied in a single PostgreSQL transaction with lock timeout and ledger `np_update_migrations`. No arbitrary SQL, destructive DDL, application-database migration, PostgreSQL major upgrades or automated database rewind. Signed compatibility is not proof: publisher must test old code against expanded schema and new data. Failed program rollback leaves committed additive migrations/data intact. Keep DB restore an independently approved operation.

Private backup directory contains platform `pg_dump -Fc`, `pg_dumpall --globals-only`, original `.env`, Compose copies, bounded routes/policy snapshot, policy file if present, SHA256 metadata and original active service list. It is NOT a complete business database/file snapshot. DB archive TOC is checked, not restored automatically. Protect role hashes and credentials; copy encrypted backups off-host and test restoration on a separate DB instance. Do not publish backup logs or contents. Retain backups and old image digests; no automatic destructive GC. Monitor filesystem capacity; 5GiB reserve is a preflight floor, not a guarantee that arbitrary image pulls/backups will fit.

## Runtime rotation

A runtime update requires a signed compatible Worker image in the same release (built from the updated code with runtime-history support) plus a new immutable runtime digest. The engine checks all installed and previous native application release specs, retains the old approved digest in `runtimeHistory` (max 8 historical refs), and marks the new digest as default. Existing apps still use their original digest; they are not automatically rebuilt or rebased. Native package specs/starts accept the exact approved current or historical digest. Never delete old images still referenced by apps/archives. Old runtime code security review and app rebuild/upgrade remain necessary before retiring a digest. Automatic failed-upgrade recovery restores the prior runtime policy; manual one-click rollback of a completed runtime rotation is blocked because newer apps may now depend on it. Operator must audit catalog references and preserve compatible policy before reverting.

## Offline fallback and recovery

Admin can upload the signed JSON release manifest. This **offline-preloaded mode** does not fetch the feed or pull registry images; it requires every exact OCI digest already present locally (e.g. pre-staged from an approved registry/mirror). An arbitrary `docker save/load` archive may not preserve repository digests; this implementation intentionally does not accept a self-contained Docker tar upload or downgrade verification to mutable tags. Full no-registry archive import is not implemented. Do not label this a complete offline installer.

On health failure, attempt to restore old image references and, if this failed release rotated the runtime, its old policy, then health-check old Core/Worker. Manual recovery of the latest successful program version is supported if no completed runtime rotation and old backup/digests still exist. Current non-image `.env` settings are preserved; Compose changes are rejected rather than overwritten. No business DB rollback. Failed rollback or agent interruption becomes `NEEDS_ATTENTION`. Do not edit state or delete maintenance marker blindly. Stop the updater to prevent new work, inspect `/var/lib/ailab-updater/state.json`, the job backup checksums, actual `.env`, running service image IDs, DB ledger, catalog and runtime policy. Restore known-good program/config only after confirming database compatibility and current app references; verify service health. WorkBuddy must record the corrected verified version/digest and sequence before resetting the blocked job and removing maintenance marker. Keep old `highest` to prevent replay. No unattended resume of unknown external effects.

## Required real acceptance before production

- Actual frozen dependency installation, typecheck and full Next.js build; license inventory/gate and image SBOM.
- Staging systemd service and Unix IPC permission tests; admin and origin negative tests; unsigned/altered/expired/wrong channel/wrong repository/mutable tag rejected; replay rejected; release signing key off-server.
- Successful signed online update, actual pull/space measurements, old image retained, Core login and current application access verified; test deliberate bad health then old image restoration.
- Trigger active installer job, disk low, incorrect Compose overlay, failed backup and agent interruption; prove fail-closed and no data loss. Validate maintenance gate on actual browser/API.
- Real additive PostgreSQL migration, idempotent ledger and failed transaction, backup restore to isolated database; no business data modification.
- Runtime rotation: old and new digest packages install/launch independently; previous app release still starts; verify auto rollback and manual rollback block.
- Signed offline manifest with preloaded image succeeds; missing image fails without network pull. No claim of full offline image archive support.
- 2GB host resource/peak memory, disk/CPU, browser/mobile UI, app PWA and performance constraints per NPAS. Keep Update Engine disabled if any release gate fails.

## Release Toolkit 1.0 integration

Read `infra/release-toolkit/README.md`. Optional `feedMode: "by-source"` derives the HTTPS path `<channel>/from-<current sequence>.json` from the configured `<channel>.json` URL; missing mode preserves legacy behavior. Signatures, key/repository trust, exact source sequence and highest anti-replay are unchanged. Existing installed host agents require one reviewed operator replacement (no updater self-upgrade, no state reset). Pages publication and private GHCR access must be provisioned by the owner. The toolkit does not make incomplete platform services production-ready.
