# OTA Trust Migration — production alpha.5

**GitHub Free:** follow [OTA-FREE-CONTROL.md](OTA-FREE-CONTROL.md) for sections 1–2 (reuse the already-generated rotation key); section 3 host migration remains valid. First release authorization now occurs in the independent public control repo after the private candidate build.

This is an owner-authorized, out-of-band recovery, not an OTA update signed by the lost key. The existing trust root cannot authorize its successor because the original private key is unavailable. An authenticated repository administrator and a root administrator on the existing host must independently authorize the same new public key. Never use an unverified key obtained from an online feed as a new trust root.

## Fixed production baseline

- Private source: xavier9802/ccvv-ailab, protected main.
- Public feed: xavier9802/ccvv-ailab-releases, Stable.
- Host /opt/next-platform, agent /var/lib/ailab-updater, service ailab-updater.
- Installed 0.4.0-alpha.3, sequence/highest 4. Current old key ID ccvv-release-1, exact PEM SHA256 45eed1825014038afc73a7609b3c031876cd04c3902cb8a7dda138d6d64c72f8 (reported by the production operator). New ID ccvv-release-2.
- This migration deliberately refuses a changed baseline, another installation/channel, an active job, a changed feed or unmatched key fingerprints. It must not reset state.json.

## 1. Administrator workstation, not production

Use Python 3.12+, Git, OpenSSL 3 and GitHub CLI authenticated to the private repository with admin authorization. macOS /usr/bin/openssl may be LibreSSL; select OpenSSL 3 in PATH first. WorkBuddy's previous GitHub MCP did not have private repository access, so the owner must authorize this CLI or do equivalent settings through GitHub's authenticated UI. Do not ask the assistant to retrieve or display credentials.

Export only the existing **public** PEM from /var/lib/ailab-updater/release-public.pem via an authenticated server channel; verify its SHA256 above. Clone the public release repository to a trusted local directory. On the workstation, from the reviewed source root:

```bash
python3 infra/release-toolkit/trust-bootstrap.py prepare --old-public /secure/path/old-public.pem --site /secure/path/ccvv-ailab-releases --out "$HOME/.ccvv-ota-rotation-2"
```

The script creates a new Ed25519 private key (0600) in a fresh 0700 directory. It verifies every old signed archive and pointer, freezes exact envelope SHA256 values and generates public-migration/trust.json and release-public.pem. Keep a secure encrypted backup of the private key. **Only the public-migration directory may be transferred to production.** Never transmit the private key, directory containing it, or CLI token through chat, issue, repo, artifact or WorkBuddy remote server.

## 2. One-time GitHub configuration

On GitHub Settings, protect main with required CI/review according to the approved policy. Create environment ota-signing and configure Selected branches and tags with exactly the main branch, no tag rules. The release-publishing environment and release GitHub App must continue to protect publication and be able to merge the feed PR. To achieve routine no-click release, the owner may explicitly configure environment policies to rely on reviewed protected-main changes rather than per-run approval. Do not weaken branch protections to force a pass.

Freeze old release operations, verify no active workflows and no release/ota-request.json exists. Run:

```bash
python3 infra/release-toolkit/trust-bootstrap.py configure --out "$HOME/.ccvv-ota-rotation-2" --confirm CONFIGURE-CCVV-OTA-SIGNER
```

It checks repo admin permission, protected main, exact environment allowlist and active workflow state, then uploads only the private key to the protected environment secret OTA_ED25519_PRIVATE_KEY through gh stdin, and sets OTA_TRUST_REGISTRY (public historical registry), RELEASE_KEY_ID, RELEASE_PUBLIC_KEY_SHA256, RELEASE_FEED_BASE_URL. Never print or paste the secret. If a configuration step fails, stop and resolve it before publication. The inconsistent intermediate configuration fails closed. The source repository and GitHub environment still require human administrative setup; code cannot create authorization.

Run the active ota-readiness.yml from main once and require success. This tests the new key, old historical snapshot and current sequence; it does not publish. Check the reported new public key fingerprint against the workstation, not against an untrusted feed. Record the registry SHA256 printed by prepare via an authenticated independent channel to the production root operator.

## 3. Production maintenance window

Only after readiness passes, transfer the two public-migration files and the reviewed deployment source to a protected root staging directory. Verify the source commit and public registry digest independently. Verify current Core image, exact installed version/sequence/highest, database/application/agent backup checksums and service health. Freeze admin update operations and drain all pending requests; confirm no upgrade, rollback, app install or management tasks are active. Stop only Core using the actual existing compose overlays, check that the agent has no in-flight IPC connections or active job, then stop ailab-updater. Do not stop/recreate DB, worker, gateway or applications. Never stop an active update. Check state.json remains unchanged during quiescing. If the platform uses a different project layout or any assertion fails, stop for review.

From the trusted source root run as root:

```bash
sudo python3 infra/updater/migrate-trust.py apply --bundle /root/ota-public-migration --registry-sha256 VERIFIED_REGISTRY_SHA256 --confirm ROTATE-CCVV-RELEASE-KEY-2
```

The script refuses a running agent or Core, verifies the live old signed feed, the old agent/Core public PEM and image baseline, preserves the original state bytes, and backs up the old config, env and public keys in root-only /var/lib/ailab-updater/trust-migrations/ccvv-release-2. It installs a systemd startup guard for the migration interval, switches the single active key and Core release API configuration, validates compose config and removes the guard on success. It hardens release-app directory ownership to root:1000 (Core keeps group read access; existing GitHub App credential is not modified). No private signing material or image replacement is involved. If interrupted, do not start Core/agent until recovery is complete.

Restart the existing agent and recreate only Core using the existing digest and actual compose files, e.g. on the reported installation:

```bash
sudo systemctl start ailab-updater.service
cd /opt/next-platform
sudo docker compose -f compose.yaml -f compose.database.yaml up -d --no-deps --force-recreate --pull never core
sudo python3 /path/to/reviewed/source/infra/updater/migrate-trust.py status --bundle /root/ota-public-migration --registry-sha256 VERIFIED_REGISTRY_SHA256
```

Verify /api/ready, container image digest unchanged, agent service healthy, authenticated /api/updates GET returns unchanged sequence 4, and the Core release UI sees ccvv-release-2. No application/database changes are expected. Check backup and receipt. **This maintenance operation is not the alpha.5 OTA upgrade.**

If setup fails before any new-key publication and state is still byte-identical, quiesce again and run the same command with op recover and --confirm RESTORE-CCVV-PRE-ROTATION-TRUST. This restores old configuration/public keys (not state or DB), guarded by the old live feed and backup digests. If feed or state changed, do not restore trust automatically. Retain all evidence and perform a separately authorized recovery. The retained systemd guard drop-in and backup prevent accidental repeat application.

## 4. First OTA issuance

Only after the root operator confirms migration and readiness, create a real reviewed release/ota-request.json for alpha.5 on main (Core only, no migration, catchupCompatibility null). Record actual owner waiver decisions; do not represent any unexecuted staging, PWA, performance, backup restore, image-license or security review as PASS. This triggers automated build, sign and publish. Expected target sequence 5 only if verified feed remains 4. Confirm all jobs pass and exact stable/from-4.json is signed by ccvv-release-2, old archive bytes remain unchanged and history index lists correct old/new key IDs.

On production use the existing update page to check and approve alpha.5. The old UI may still require its existing confirmation checkbox for this first upgrade. The new UI provides normal one-click updates thereafter. Validate agent job SUCCEEDED, state version/sequence/highest, image digest, service readiness, application access/data, and subsequent no-update response. Test a later real OTA release separately to prove the new one-click interface. Do not mark production acceptance complete from a source package or fixture.

## Boundaries

- Existing clients not migrated to the new key cannot accept new signatures. The post-rotation publisher restricts catch-up routes to sources at or above the migration baseline; any other installations need their own authorized migration plan. The existing agent still trusts exactly one active key. Retired public keys are used only by the publisher for frozen historical bytes; no live dual-trust loophole is introduced.
- Old and new public keys, snapshot and sequence boundaries are checked; old key cannot create new history and new key cannot rewrite old sequence. Historical index preserves true key IDs. This implementation covers the specific recovery from key 1 to key 2 on Stable at sequence 4, not arbitrary future rotations or other channels. It is a protected CI secret implementation, not hardware-backed KMS.
- GitHub App/branch protection, live publication, maintenance window, and first production OTA are not proven by unit tests. Preserve evidence; do not reset sequence, bypass signature validation or manually replace a new Core image to claim OTA success.
