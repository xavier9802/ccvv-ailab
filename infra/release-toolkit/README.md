# CCVV AILAB Release Toolkit 2.0

The Release Toolkit remains the compatibility and verification core for the V2 automated release system. It preserves the signed envelope format and delegates signature verification to the same Update Agent implementation used on the production host.

For the normal automated release path, use:

- `docs/RELEASE-SYSTEM-V2.md` — one-time deployment, GitHub App setup, protected environment, release operations and recovery.
- `.github/workflows/release-v2.yml` — automated CI/CD build, SBOM, protected OIDC signing and release-feed publication.
- `services/release-signer/server.mjs` — isolated signing endpoint.
- `scripts/install-release-system.sh` — one-time host integration.

## CLI commands

The CLI is still available for controlled offline recovery, verification and forensic inspection:

- `prepare` — create an unsigned manifest from a validated candidate.
- `review-template` — create a review record bound to candidate, manifest and evidence hashes.
- `sign` — sign only after approval gates pass; verifies the result with the Update Agent verifier.
- `verify` — verify an existing signed envelope.
- `stage` — stage the latest pointer, source-specific route and immutable archive locally.

The CLI does not publish to GitHub by itself. Normal publishing is performed by `publish-release.mjs` after the protected workflow has verified the signed envelope.

## Release channels

The Update Agent feed channels are `nightly`, `beta` and `stable`. Release maturity is a separate `alpha`, `beta` or `stable` approval tier. Only Alpha maturity may contain explicit, reasoned `WAIVED` checks. Beta and Stable maturity require every release gate to be PASS. A waiver is never converted to PASS.

## Compatibility and safety

- The manifest and Ed25519 envelope format are unchanged.
- Image references must be immutable approved OCI digests.
- Candidate evidence hashes must match the actual files.
- The Update Agent verifies the key ID, signature, sequence, source, expiry, approved image repository and anti-replay state.
- Existing source-specific `from-<sequence>.json` routes and immutable release archives are preserved.
- Rollback means publishing a new, higher sequence that points to a previously compatible program image; sequence state is never reset.

The Release System V2 workflow requires real CI evidence and protected environment authorization. The offline CLI remains a recovery tool, not the normal release process.
