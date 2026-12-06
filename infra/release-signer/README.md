# Retired: server-side Release Signer

This directory documents the superseded OIDC signer prototype only. It is not part of the production Release System V2.0 deployment.

The owner explicitly requires the Ed25519 release private key to remain on an approved offline workstation. Therefore:
- Do not build or deploy Dockerfile.release-signer.
- Do not add a release-signer service to Docker Compose.
- Do not copy the Ed25519 private key to a server, GitHub Actions, GitHub Secrets, WorkBuddy or this repository.
- The production Core receives only the matching public key for signature verification.
- CI creates a private offline-signing artifact; the owner signs it locally; the admin console uploads only signed.json; a protected publication workflow verifies and publishes it.

Use docs/RELEASE-SYSTEM-V2.md and scripts/install-release-system.sh for the supported flow. The old signer implementation is retained temporarily for historical review and must not be enabled.
