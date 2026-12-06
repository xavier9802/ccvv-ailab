# CCVV Release Signer

The signer is a small, isolated service. It is not part of the Next.js Core process and has no Docker socket, database connection, application credentials, or release-repository write token.

## Trust model

- Accepts only GitHub Actions OIDC tokens issued for the exact private repository, workflow file, `main` ref, `workflow_dispatch` event, and protected `release-signing` environment.
- Verifies the JWT signature against GitHub's published OIDC JWKS, issuer, audience, expiry, repository, workflow, ref, environment, source commit and run identity.
- Accepts a bounded allowlist of candidate bundle files and delegates candidate, evidence, approval, sequence, repository and manifest checks to the existing Release Toolkit and Update Agent verifier.
- Uses the existing Ed25519 key ID and envelope format. The private key remains mounted read-only in this service and is never returned to the caller.
- The service signs only; it cannot publish to GHCR or the public release repository.
- Public-key discovery is read-only. The health endpoint exposes no key metadata.

The signer endpoint is public HTTPS because GitHub-hosted runners need to reach it. Authentication is the short-lived OIDC bearer token, not a static shared secret. Keep the endpoint behind Traefik TLS, do not expose port 8080 directly, and do not add CORS.

## One-time host provisioning

Create the private runtime directory outside the repository:

```sh
install -d -o root -g 10001 -m 0750 runtime/release-signer
install -o 10001 -g 10001 -m 0400 release-private.pem runtime/release-signer/release-private.pem
install -o root -g root -m 0444 release-public.pem runtime/release-signer/release-public.pem
```

The private key must be the already trusted Ed25519 key whose public key is configured in the Update Agent. Do not generate a replacement key without a planned trust-key rotation. Create `runtime/release-signer/policy.json` with the exact key ID and approved immutable OCI repository names:

```json
{
  "keyId": "ccvv-release-1",
  "repositories": {
    "core": ["ghcr.io/xavier9802/ccvv-ailab-core"],
    "worker": ["ghcr.io/xavier9802/ccvv-ailab-worker"],
    "runtime": ["ghcr.io/xavier9802/ccvv-ailab-runtime"]
  }
}
```

Set the GitHub Actions environment variable `RELEASE_SIGNER_URL` to the public URL, for example `https://YOUR-PLATFORM-HOST/_release-signer`, and `RELEASE_KEY_ID` to the trusted key ID. Copy `traefik.example.yml` to `runtime/routes/release-signer.yml`, replace the host, and deploy the optional profile:

```sh
docker compose --profile release-signer up -d --build release-signer
```

Check `https://YOUR-PLATFORM-HOST/_release-signer/healthz` and `/v1/public-key`. Do not test the sign endpoint with a production key using synthetic release data.

## GitHub setup

Create a GitHub App installed on both `xavier9802/ccvv-ailab` and `xavier9802/ccvv-ailab-releases`.

Minimum permissions:
- `ccvv-ailab`: Actions read/write.
- `ccvv-ailab-releases`: Contents read/write and Pull requests read/write.

Store its App ID, installation ID and private key as the source repository Actions variables/secrets used by the workflow. Mount the same App private key read-only for Core's release-dispatch API. This is a GitHub App credential, not the Ed25519 release-signing key.

Create the `release-signing` GitHub Environment and require an authorized reviewer. The workflow signing job requests OIDC only after this environment gate. Set the workflow environment variables `RELEASE_SIGNER_URL` and `RELEASE_KEY_ID`. The signer validates the exact workflow identity, so do not rename the workflow or move it off `main` without updating the host allowlist and redeploying.

## Limits

This service is not a KMS/HSM. It isolates the Ed25519 key from GitHub-hosted build runners and from the Core application, but the key is still a protected file on the host. For stronger hardware-backed protection, replace the file-backed signing operation with a KMS/HSM adapter while preserving the same Ed25519 envelope bytes and key ID.
