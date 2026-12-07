# OTA Engine 3.0 (alpha integration)

**GitHub Free production path:** [OTA-FREE-CONTROL.md](OTA-FREE-CONTROL.md) supersedes the private-repository signer setup below. Never configure the new signing private key in the unprotected private source repository.

The routine path is a reviewed change to `release/ota-request.json` on protected main. The version must match package.json. The sample is deliberately not accepted as a live request until the owner replaces all example waiver reasons with real decisions. No request file is shipped by default; merging the implementation does not publish an update.

## One-time trust configuration

Use the existing Ed25519 key trusted by the deployed Update Agent. Configure the existing repository variables RELEASE_KEY_ID, RELEASE_PUBLIC_KEY_SHA256 and RELEASE_FEED_BASE_URL. Create a dedicated GitHub Environment `ota-signing`, restrict it to protected main, and put the existing key in its environment secret OTA_ED25519_PRIVATE_KEY via a secure administrative workflow. Never paste the key in chat, source, issue, artifact or logs. The separate GitHub-hosted signing job temporarily materializes the key in a mode-0600 file, checks the derived public PEM fingerprint and removes the temporary directory. Ordinary build jobs and the separate publishing job do not receive this secret. This is an online signing implementation, not hardware-backed signing or an offline key guarantee. Keep a secure backup and plan rotation. If the original key cannot be recovered, use the owner-authorized, baseline-pinned recovery in [OTA-TRUST-MIGRATION.md](OTA-TRUST-MIGRATION.md); do not silently regenerate or replace it.

Protect main, restrict environment deployment branches, and configure the existing release-publishing environment and scoped GitHub App. To avoid per-release clicks, configure the approved protected-branch policy and environment rules accordingly (no mandatory manual reviewer on routine releases only if explicitly approved by the owner). The reviewed release request is the authorization record. No environment settings are changed by this code.

## Daily operation

Developer changes the source, package version and reviewed release request (copy from the example; no placeholder waivers). Merge once to main. The OTA workflow builds, runs all existing CI and license gates, verifies the signed historical feed, allocates the next sequence, signs, re-verifies and publishes the source route, latest pointer and immutable archive. The public feed is checked byte-for-byte including the history index. The legacy offline workflow remains an emergency recovery option; publication is serialized across both modes.

The normal console checks for updates on entry and every five minutes while idle with no visible update plan. The online update button directly authorizes the maintenance window, with the agent still rechecking signatures, source sequence, digest and preflight before queueing. Blue Orbit retains its existing backup, health and recovery mechanism. Offline controls remain in advanced recovery.

## Initial scope and operational limits

- Candidate version 0.4.0-alpha.5 includes the alpha.4 fixes. This is not an issued release. The next sequence is derived from verified live history, never hard-coded.
- This automatic path is restricted to advancing Alpha releases on an existing initialized channel, Core or Core + Worker, no migrations or Runtime changes. It requires explicit waiver reasons for unrun manual gates. It cannot issue Beta/Stable maturity builds without full evidence.
- Existing format-1 clients accept only one exact source sequence per signed manifest. For Core-only updates with a reviewed, explicit direct-upgrade compatibility attestation in catchupCompatibility (null disables catch-up), the pipeline derives up to 15 older source sequences from a chain of verified Core-only, migration-free historical releases, then generates fresh exact-source signatures for the same target sequence and publishes them atomically. Worker/Runtime or migration boundaries are not crossed automatically. Worker releases use only the immediate predecessor. Long idle periods with all new routes expired, new-channel bootstrap and full key rotation remain separate recovery work. No bypass of expiry or anti-replay is added.
- Agent updates and server-side background notifications beyond the open update page are not introduced.
- The old offline flow remains available until a real OTA issuance and installation succeed. GitHub CI, protected signing environment, real GHCR/Pages publication, and production update must each be independently verified. No local signing secret is required for automated test fixtures.

## Readiness check (one time)

The OTA readiness workflow can be manually run once from protected main. It verifies the signing secret against the existing trusted public-key fingerprint, validates the signed channel history, and reports the actual version and sequence without building an image, writing a signature, or publishing a feed. Its success does not attest GitHub App publication permissions, Pages deployment, or real upgrade behavior. The production release request is deliberately absent until activation is approved.
