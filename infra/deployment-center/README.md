# AILAB Deployment Center V1.0

An independent Go service + existing trusted host Updater Agent. Three inputs share preflight, backup, pull, switch, health check, and rollback. No new database, Docker socket in UI, signing key or cross-repository OTA publication for direct deployments.

## One-time installation (WorkBuddy)

Use exact CI-generated Linux AMD64 install ZIP. Independently verify GitHub artifact SHA256; extract into a root-owned, non-group-writable directory. Existing AILAB Updater must be installed and active. Do not run prepare.py or reset state. Install a reviewed current GitHub CLI at /usr/bin/gh, supporting attestation verification and trusted-root. The installer verifies checksums, existing service/config and idle state, obtains trusted roots via reviewed local GitHub CLI, replaces only the host agent, and installs an independent unprivileged service. It does not recreate Core/Worker/DB, alter app volumes or update AILAB itself.

```sh
sudo python3 install.py                  # read-only preflight
sudo python3 install.py --install       # one-time installation
```

Default access is loopback HTTP ONLY via trusted SSH tunnel: `ssh -L 8787:127.0.0.1:8787 <approved-host>`, then http://127.0.0.1:8787. User admin; retrieve password locally from /etc/ailab-deployment-center/admin-token (root only), never send to chat. For independent HTTPS use `--https-origin https://<approved-domain>:8787 --listen <server-ip>:8787 --tls-cert <root-owned-cert> --tls-key <root-owned-key>`; valid trusted certificate and administrator/VPN-restricted ingress required. TLS renewal remains operator maintenance. Installer verifies local HTTPS endpoint and hostname. Do not expose default HTTP. Agent is high-trust root service; UI uses authenticated fixed IPC, not Docker/root shell. Never assign Docker group or sudo to ailab-deploy.

Repository artifact download may require a one-time read-only GitHub credential (Actions: Read, Contents: Read, Metadata: Read); anonymous access attempted by default. If necessary supply root-owned local file via --repo-token-file. No write token or signing secret. Uploaded ZIP and signed JSON do not need repository credential. Token is a systemd credential, never forwarded to storage redirects or browser. To add later, install root-owned /etc/ailab-deployment-center/repo-token and unit LoadCredential, restart independent service.

## Dedicated HTTPS subdomain (recommended)

Use existing AILAB server and existing Traefik :443. Add one DNS record for a dedicated hostname (for example deploy.example.com) pointing to the same ingress. No additional public port, server, database, Compose changes or gateway restart. The existing ACME resolver le obtains a certificate for the new host; certificate issuance needs correct public DNS and HTTP challenge reachability. The management Go service listens on the private Docker bridge with a pinned gateway source IP and still keeps the separate SSH loopback endpoint. Host-only Basic authentication, exact Origin checks, no CORS, and IP allowlist protect this independent browser origin; shared domain cookies are stripped by Traefik. Only trust direct client IPs; reverse proxies/CDNs require separately reviewed configuration.

After installing the package, WorkBuddy verifies DNS and runs:
```sh
sudo python3 enable-subdomain.py --hostname <DEDICATED_HOSTNAME> --admin-cidr <APPROVED_ADMIN_IP_OR_VPN_CIDR>
sudo python3 enable-subdomain.py --hostname <DEDICATED_HOSTNAME> --admin-cidr <APPROVED_ADMIN_IP_OR_VPN_CIDR> --apply
```
Repeat --admin-cidr for additional approved networks. The script detects host/route conflicts, existing Traefik config and private bridge, installs a dedicated dynamic route and redirects the platform /deploy/ shortcut. It requires valid TLS before declaring success, rolls back route and service env on failure, and never recreates gateway or existing application containers. It refuses customized or unrecognized route/provider layouts. Verify access from the permitted administrator network; a local 403 is expected if the host is outside the allowlist. If gateway IP changes during later infrastructure maintenance, run `enable-subdomain.py --hostname <DEDICATED_HOSTNAME> --refresh-peer --apply`; no broadened permissions, SSH recovery remains. The next Core image includes the System Update shortcut, but the direct management hostname works without a Core update.

## Normal deployment

1. GPT changes product version, release/ota-request.json (stable, worker=true, zero waivers), and release/direct-deploy.json (exact baseline version + Core and Worker immutable refs; see direct-deploy.example.json). Merge protected main. Existing build workflow runs tests, security/license checks and isolated exact-baseline smoke. Separate direct-package job emits only deployment.json and GitHub attestation in ailab-deploy ZIP. No global OTA signature or Feed publication.
2. Independent UI reads main or exact 40-character Commit. It queries fixed repo and latest exact main workflow, checks run/repo identity, artifact SHA256 and ZIP entries. Upload the exact ailab-deploy ZIP as an alternative. Package is descriptor + attestation, not Docker layers/scripts; immutable images pulled from approved registry. Legacy signed JSON and original OTA are also supported.
3. Agent verifies signature with trusted roots; fixed repository ID 1485355549, exact source commit, protected main workflow, hosted runner, SLSA provenance. Descriptor binds images, target, baseline, candidate and evidence hashes, seven machine gates and isolated smoke. Admin confirms once; existing backup, health, rollback and durable state apply. Direct packages do not perform database migrations.
4. Direct mode preserves global OTA sequence and local highest version blocks replay. OTA is blocked while direct code is not represented by signed feed. "恢复 OTA 通道" accepts only a valid signed release for the exact currently deployed version and both images, no migrations; advances OTA baseline without restart. Rollback to previous OTA baseline also restores mode.
5. Artifacts retained 30 days. Failed gates, missing/expired artifacts, unsupported verifier, stale roots, disk, active jobs, baseline mismatch, invalid provenance and failed health are visible; no bypass. Refresh roots via locally trusted gh as needed; do not accept roots from package. WorkBuddy handles one-time install/maintenance or blocked recovery only.

## Boundaries

Registry-backed deployment ZIP, not fully offline OCI archive. Direct deploy supports stable upgrades with known baseline, not arbitrary Git checkout or production compilation. Smoke tests actual images and isolated state; not actual production 2GB host/TLS certification. Production host acceptance still necessary. Existing V0.5.0 OTA Feed unchanged. No additional GitHub paid service; public runners and storage quotas apply. Do not distribute proprietary code or images beyond owner's authorization.
