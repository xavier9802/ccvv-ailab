# Deployment Center V1.0 — first implementation candidate

Independent Go UI, standard library only; reuse the persistent updater state rather than introducing SQLite and a second conflicting history. Bind 127.0.0.1:8787, access through a trusted SSH tunnel only. Do not expose this HTTP listener to the Internet. Production TLS/reverse proxy access is a separate reviewed stage. Service is unprivileged, never runs shell/Docker or accepts a command, source URL or host path. Its fixed authenticated IPC is still high-trust deployment authority; dedicated account, credential and group access are mandatory. Agent remains the sole trust, anti-replay, preflight, deployment, backup and rollback authority.

## Three inputs

- Upload an existing trusted signed release envelope (JSON, max 240 KiB). New authenticated `check-package` operation enables pulling the signed exact OCI refs. Existing `check` with uploaded envelope still means offline-preloaded and retains its no-pull behavior. No arbitrary ZIP/source execution.
- GitHub releases asset `ailab-deploy.json` from the fixed repository and chosen version tag. Same trusted signed envelope, tag/version match, fixed HTTPS hosts and bounded redirects. Currently requires an existing asset; this PR does NOT build/sign/publish repository assets or deploy an arbitrary commit. Next stage: build-only pinned commit workflow, provenance and local authorization model; no need to make signing keys accessible to untrusted CI.
- Existing signed OTA Feed. All three use the same check/apply and rollback API, no separate deployment state.

## WorkBuddy one-time installation (staging first; not executed by this PR)

1. Verify exact reviewed commit and CI binary SHA256; back up the installed agent and retain existing root-owned configuration/state/trust keys/sequence. Review only the agent patch; install the exact new agent with owner root and mode 0644 via atomic replacement, restart existing systemd updater after checking idle state. Never rerun prepare.py or overwrite the existing state. Verify current version, feed key and old agent restoration procedure.
2. Create dedicated non-root system account ailab-deploy with no shell. Confirm socket/token group is the actual IPC group (normally GID 1000), no docker group, no sudo. Inspect the parent path permissions and systemd ProtectHome compatibility; do not broaden unrelated permissions. Install binary root-owned 0755; create /etc/ailab-deployment-center (0700) and root-owned service.env (0600) containing AILAB_UPDATER_SOCKET=<actual absolute path to agent.sock>. Generate a distinct 32-byte random hex admin token locally into root-owned 0600 /etc/ailab-deployment-center/admin-token without logging it; pass via systemd LoadCredential. Install reviewed unit, verify with systemd-analyze verify before start.
3. Start service only after staging; use SSH local forwarding `ssh -L 8787:127.0.0.1:8787 <approved-host>` and browse http://127.0.0.1:8787. Username admin; enter the locally generated token as password. No public port or proxy yet. Check no Docker socket access, unauthorized/CSRF requests denied, status via actual updater, exact signed package preflight, apply and rollback on synthetic staging. Keep AILAB production unchanged until accepted.
4. Disable/remove independent service if needed. Do not reset updater state or change business data. Restore previous agent only when idle and compatible.

## Not completed in this increment

Actual production installation, independent HTTPS access, repository commit build pipeline, full offline OCI archives, browser-based real host acceptance, self-update, and automatic source signing are not included. User-visible ZIP/full offline bundle support requires safe import/digest verification and is not represented by the signed JSON descriptor. No new GitHub paid service; existing runner minutes are consumed. No production action or stable release authorized by this PR.
