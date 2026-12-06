# Release Signer deployment

The isolated signer is part of CCVV AILAB Release System V2.0. Use the root deployment runbook:

- `docs/RELEASE-SYSTEM-V2.md`
- `scripts/install-release-system.sh`

The signer accepts only a short-lived GitHub Actions OIDC token for the exact `release-v2.yml` workflow, `main` ref and protected `release-signing` environment. It verifies the candidate commit and run identity, then invokes the existing Release Toolkit and Update Agent verifier before producing the existing Ed25519 envelope format.

## Runtime isolation

- Docker Compose profile: `release-signer`
- Container user: UID/GID 10001
- Read-only root filesystem
- No Docker socket, database connection, GitHub App key or release-repository write token
- Private Ed25519 key mounted read-only at `/run/release-signer/release-private.pem`
- Public key and key policy mounted read-only
- Exposed only through the existing Traefik HTTPS path `/_release-signer`
- No host port is published
- A separate persistent, mode-0700 replay ledger records consumed workflow run/attempt IDs; the signer refuses a second signature request from the same run

## Trust boundary

The Ed25519 key must be the existing key already trusted by the Update Agent. The installer verifies that the supplied private/public pair matches and refuses silent rotation. Do not upload the private key to GitHub, CI, WorkBuddy logs, the public feed repository or this source repository.

The GitHub App RSA key is a separate credential. Core uses it to dispatch the workflow; the workflow uses it to publish the signed release-feed PR. It is never mounted into the signer.

This is a file-backed isolated signing service, not a KMS/HSM. For hardware-backed signing, replace only the private-key operation while preserving the Ed25519 envelope format and trusted key ID.
