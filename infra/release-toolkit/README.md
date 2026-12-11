# CCVV AILAB Release Toolkit 2.0 (Legacy Offline-Signing Compatibility)

> **Status: Legacy Compatibility Toolchain.** Current CCVV AILAB (`v0.9.0+` / `v1.0.x`) publishes official releases directly from the public repository `xavier9802/ccvv-ailab` via `.github/workflows/release-images.yml` to public GHCR (`core` / `worker` / `ailab-node22-v1`) and public GitHub Releases with SLSA Build Provenance verification (see `infra/updater/README.md` and `infra/selfhost/README.md`). This toolkit is retained solely for backward compatibility with legacy Ed25519 signed-feed deployments.

The Release Toolkit is the compatibility and verification core for Release System V2.0. It preserves the signed manifest format and delegates signature verification to the same Update Agent implementation used on the production host.

## Legacy signed-feed path

- .github/workflows/release-v2.yml builds and tests Core/Worker images, records immutable digests and SBOMs, then creates an offline-signing artifact.
- The owner signs that artifact on the approved offline workstation with the existing Ed25519 private key.
- The admin console accepts only signed.json and verifies it with the trusted public key.
- .github/workflows/publish-signed-release.yml verifies the envelope and existing signed history, stages the public feed and creates the release-repository PR.
- docs/RELEASE-SYSTEM-V2.md describes the one-time GitHub App, protected environment and host configuration.

The Ed25519 private key must remain offline. It is never copied to the production host, GitHub Actions, GitHub Secrets, WorkBuddy or the public release repository. The production host stores only the public verification key and a separate GitHub App RSA credential.

## CLI commands

- prepare — create an unsigned manifest from a validated candidate.
- review-template — create a review record bound to candidate, manifest and evidence hashes.
- sign — sign on the offline workstation only after approval gates pass; verifies the result with the Update Agent verifier.
- verify — verify an existing signed envelope.
- stage — stage the latest pointer, source-specific route, immutable archive and channel history index locally.

The CLI does not publish to GitHub by itself. Normal publishing is performed by the protected publish-signed-release workflow after the signed envelope has been verified.

## Channels and maturity

The Update Agent channels are nightly, beta and stable. Release maturity is a separate alpha, beta or stable approval tier. Only Alpha maturity may contain explicit, reasoned WAIVED checks. Beta and Stable require every release gate to be PASS. A waiver is never converted to PASS.

## Compatibility and safety

- The manifest and Ed25519 envelope format are unchanged.
- Image references must be immutable approved OCI digests.
- Candidate evidence hashes must match the actual files.
- The Update Agent verifies key ID, signature, sequence, source, expiry, approved image repositories and anti-replay state.
- Existing source-specific routes and immutable release archives are preserved.
- Rollback means publishing a new, higher sequence that points to a previously compatible program image; sequence state is never reset.
