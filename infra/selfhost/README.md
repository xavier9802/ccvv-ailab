# V0.4.0-alpha — first read ../../docs/INSTALLER-RUNBOOK.md

Do not enable installer without actual acceptance. V0.3.2 instructions below remain relevant for existing Core deployment.

# WorkBuddy deployment runbook — 0.3.2-alpha

## 0. Safety and prerequisites
Target Ubuntu Server 24.04 LTS x86_64, Docker Engine, Compose v2, 2 vCPU, 2GB RAM, 40GB disk (actual purchase to be verified). Use SSH key already stored locally; do not request/chat/log it. Run `bash infra/selfhost/scripts/doctor.sh` first. Verify ports 80/443 unoccupied, sufficient RAM and disk, cgroups, Docker registry connectivity, DNS, existing services. Do not change existing services, firewall or DNS without approval. Do not use `docker system prune -a`, `docker compose down -v`, or broad chmod. Docker group/root access is privileged. Optional 1–2GiB swap is host-level safety margin, not RAM replacement; do not modify it without approval.

## 1. Build elsewhere (required)
Use GitHub Actions `.github/workflows/selfhost-images.yml` in an authorized repository, or another Linux/amd64-capable build host. Check `pnpm install --frozen-lockfile`, `pnpm typecheck`, `pnpm test:local`, `pnpm test:selfhost`, `pnpm test:schema`, then build:

```
docker buildx build --platform linux/amd64 -f Dockerfile.selfhost --load -t REGISTRY/OWNER/core:0.3.2-alpha .
docker buildx build --platform linux/amd64 -f Dockerfile.worker --load -t REGISTRY/OWNER/worker:0.3.2-alpha .
docker buildx build --platform linux/amd64 -f Dockerfile.notes --build-arg APP_BASE_PATH=/apps/notes --load -t REGISTRY/OWNER/notes:1.3.0 .
```
Use real pushed `registry/repo@sha256:...` references, not tags. Resolve digests using actual build results. The CI candidate workflow no longer pushes images or generates release references. After reviewing the actual candidate and obtaining explicit approval to use a private registry, publish the reviewed images; verify registry visibility. Then: set `CORE_IMAGE`, `WORKER_IMAGE`, `NOTES_IMAGE` to real digests on the build host then `node scripts/release-selfhost.mjs`. Candidate approval is not automatic authorization. Check image size, CVEs, provenance, runtime identity and real platform compatibility; base images default to major version channels, pin reviewed digests in .env for production. Private registry login only in local/host credential store. Worker deliberately has no host registry auth mount; managed application images must be pullable by its Docker client (public reviewed registry or separately designed scoped auth); private app image pull not enabled by default.

## 2. Install clean server
Copy complete platform source to `/opt/next-platform` (or approved private dir). Configure DNS A/AAAA to the server, avoid stale AAAA. Permit inbound 80/443 in cloud firewall; SSH limited to trusted IP. No host port for DB/core/worker/Docker API. Create configuration interactively:

```
python3 infra/selfhost/scripts/configure.py
bash infra/selfhost/scripts/install.sh
```
Use approved hostname and email; secrets generated locally, initial admin password entered without echo. `.env` 0600, never print compose config or commit it. HTTPS ACME HTTP challenge requires DNS resolving to this machine and reachable port 80. `configure.py` refuses overwrite. Core, DB and gateway start; Worker/static do not. Verify `docker compose ps`, `https://<domain>/api/ready` returns ready, `/`, `/admin` and login. Unmatched `/apps/foo` should be 404. Use an alternate/staging hostname until migration complete.

## 3. Migrate data or use empty catalog
Follow MIGRATION.md before creating users/apps in destination. Import never overwrites nonempty catalog. Previous cloud site must remain available for rollback until acceptance. No automatic DNS cutover or source deletion.

## 4. Registered mode
Register an HTTPS external URL and publish the portal entry. For manually deployed trusted containers on `next-platform-ingress` with `APP_BASE_PATH=/apps/slug`, reserve path in UI, create validated Traefik file mapping, test deep links/API/assets and attest. No root fallback for `/apps/`. Release version changes require re-attestation. Manual routes are operator responsibility and must be removed before releasing platform reservation. Do not create overlapping manual and managed routes. Registering or hiding an app does not stop its container.

## 5. Optional managed stateless application (enable after review)
The only socket mount is in the optional Worker; it is effectively host-admin. Review source and local tests; verify core, gateway and ordinary apps have no socket or DB network access. Do not run untrusted apps on shared ingress or same browser origin.

1. Review `release-output/notes.manifest.json`, actual OCI image digest, runtime identity, exact manifest digest, resource and ownership policy. Copy `approval-candidate.json` into `runtime/policy/approved.json` only after explicit operator approval. Empty policy denies installs. To produce another record without node on host, copy manifest to `runtime/migration` and execute `docker compose --profile tools run --rm --no-deps migrator node services/selfhost-worker/approve.mjs /migration/reviewed.json`. Add reviewed record to approved array, do not overwrite unrelated approvals.
2. Set `NP_MANAGED_ENABLED=true` in private `.env` after security acceptance. `docker compose --profile managed pull worker && docker compose --profile managed up -d core worker`. Only one Worker, no replica scaling. Logs `docker compose logs --tail=100 worker`.
3. In UI import released `notes-1.3.0.npkg` (NOT repository placeholder), register app with valid HTTPS planned address, do not manually reserve a route for this app, then Deploy tasks -> Install. Worker validates approved manifest and image, checks resources, pulls, starts container with fixed hardened parameters and no host ports, validates internal health, writes route file, verifies public HTTPS identity, commits task. Publish portal via App management visibility when task succeeds. Verify `/apps/notes`, `/apps/notes/about`, `/apps/notes/api/health`, `/apps/notes/mark.svg` and real Next.js static chunks, deep refresh, correct same-domain origin; open/CRUD browser note. Runtime `health` is identity/liveness only, not a full browser test.
4. Stop: UI submits stop; route removed before container stops; verify public path returns 404 and container stopped. Start: route recreated after private health; verify. Uninstall: route and exact owned container removed, browser notes/external data not deleted by Worker. No update/rollback, arbitrary DB/config, app storage or third-party sandbox support.
5. `NEEDS_ATTENTION`: pause Worker (`docker compose --profile managed stop worker`), inspect exact task ID, matching container labels/immutable image and route file. Do not edit DB or replay writes blindly. After operator repairs the exact resources, `docker compose --profile managed run --rm --no-deps worker node services/selfhost-worker/index.mjs reconcile JOB_ID` verifies actual state. `MANUAL_REPAIR_REQUIRED` means incomplete/ambiguous resource state; leave blocked. Restart Worker only after reconciliation. Removing approval does not prevent stop/uninstall of owned resources. Rollback to registered-only: stop Worker and set `NP_MANAGED_ENABLED=false`, recreate core; do not assume this stops existing apps.

## 6. Optional static apps
`docker compose --profile static up -d static` creates one shared Nginx service (no public port). Build trusted static export externally (Next.js `output:'export'`, basePath `/apps/<slug>`, trailingSlash recommended, no SSR/Server Actions/dynamic APIs). Put exported files inside `runtime/static/apps/<slug>/` including `_next` assets, ensure read permissions. Reserve unique path in UI via appropriate application registration; use `templates/static-route.yml.example` to create a unique matching route file, no prefix strip, manually test and confirm. No arbitrary uploads/extraction from web. Remove route/file under operator control before releasing reservation. Do not enable static profile if no static sites. Remote apps simply register HTTPS URL.

## 7. Validation and recovery
- `docker compose exec -T db psql -U postgres -d next_platform -c '\\du np_core'` verify non-superuser; core role lacks create role/db and audit update/delete. Check data network isolation, no Docker socket in core or ordinary apps, no public 5432/3000/8080/2375. Use a disposable test DB for concurrency/rollback verification.
- Test admin/login, non-admin mutation denied, CSRF, catalogue/release/config/audit, restart persistence, public URL. Test unauthorized digest, wrong app/manifest, over-budget resource, route collision, private health mismatch and interruption. Do not perform destructive test on real production apps.
- Monitor `docker stats --no-stream`, `free -h`, `df -h /`, `docker system df`, cgroup memory/OOM, 20 concurrent lightweight requests (gradual ramp), 30–60min soak. Stop if memory pressure or instability. Container caps are targets; not evidence 2GB can hold two apps. Check ACME and route reload.
- `bash infra/selfhost/scripts/backup.sh` creates a 0600 pg_dump custom-format + checksum. Copy encrypted off-host. Back up `.env` (encrypted), approval/route configuration separately. Test `pg_restore` into a SEPARATE PostgreSQL instance/DB as authorized DBA with required `np_core` role; never use `--clean` against current DB. Test login and row counts on restored isolated instance. Rotate session secrets as needed.
- Upgrade by backup and replacing pinned core/worker image refs, keeping old digests and config. Do not run destructive schema changes automatically. Current DB model is compatible with migrated catalog; cloud rollback means restore old DNS only after data reconciliation, no bidirectional sync.

## 8. Report to project owner
Provide actual host audit, commit and image digest refs, build/test logs (redacted), compose service health, migration counts + checksum (no export content), domain and TLS results, screenshots, route and lifecycle results, resource peak/RSS/OOM metrics, and errors. PASS/FAIL/BLOCKED/NOT_RUN per item. Do not declare production readiness if real tests fail. Return patched complete source, not just a report.
