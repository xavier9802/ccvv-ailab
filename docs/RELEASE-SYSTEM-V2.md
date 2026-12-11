# CCVV AILAB Release System V2.0 — Offline Signing (Legacy Compatibility)

> **Historical Compatibility Note**: Current CCVV AILAB (`v0.9.0+` / `v1.0.x`) uses the public repository `xavier9802/ccvv-ailab`, public GHCR images (`core` / `worker` / `ailab-node22-v1`), and `.github/workflows/release-images.yml` with host-side SLSA Build Provenance verification (see [infra/updater/README.md](../infra/updater/README.md) and [infra/selfhost/README.md](../infra/selfhost/README.md)). This document is retained only for legacy offline-signing OTA deployments.

Release System V2.0 automates build, evidence collection, signature verification and public-feed publication while preserving the existing Update Agent envelope. The Ed25519 release private key remains on the approved offline signing workstation. It is never copied to GitHub, CI, the production server, WorkBuddy or the public release repository.

## Release flow

1. The authenticated admin console dispatches the build workflow through a narrowly scoped GitHub App installation token.
2. GitHub Actions runs the locked build, test, dependency and license gates; builds immutable Linux/amd64 Core and optional Worker images; records OCI digests and SBOM evidence.
3. The workflow creates a private offline-signing artifact containing the candidate, evidence, unsigned manifest, approval record and signing toolkit. It does not receive or use the Ed25519 private key.
4. The owner downloads the artifact to the approved offline signing workstation and runs sign-offline.sh with the existing private key and matching public key. The CLI verifies candidate evidence, approval gates, manifest, permissions and the resulting signature using the same Update Agent verifier.
5. The owner uploads only signed.json in Management Console → 发行版本 → 平台发行中心. The Core API verifies the Ed25519 signature using the trusted public key before dispatching publication.
6. A separate protected GitHub workflow re-verifies the signed envelope and existing signed history, stages the latest pointer, source-specific route, immutable archive and channel history index, then opens and attempts to merge a PR in the public release repository.
7. The workflow checks that GitHub Pages serves the exact staged bytes. The admin console displays recent build and publish runs.

The private signing key never enters the CI runner or production host. The production host holds only the public Ed25519 verification key and a separate GitHub App RSA credential used for GitHub API access.

## Channels and maturity

The Update Agent channel is the distribution feed: nightly, beta or stable. Release maturity is a separate approval tier: alpha, beta or stable.

| Dimension | Values | Purpose |
|---|---|---|
| Update channel | nightly, beta, stable | Selects the client update feed and source-specific route. |
| Release stage | alpha, beta, stable | Selects the required evidence and approval gate. |

Alpha releases may record explicit WAIVED checks with a reason. They are never represented as PASS. Beta and Stable require every required gate to be PASS. A successful build is not a production acceptance test.

The current public stable feed is sequence 3. For an installation currently at sequence 3, the next upgrade route is stable/from-3.json and receives a new monotonically increasing sequence. Use the installed Update Agent's actual sequence, not a guessed value.

## One-time production host setup

Prerequisites:
- Self-Hosted Lite is already deployed with Docker Compose, PostgreSQL and the existing HTTPS gateway.
- The updated Core image containing the release API is deployed.
- The matching Ed25519 public key already trusted by the Update Agent is available on the host or can be transferred from the approved signing workstation.
- A GitHub App is installed on both xavier9802/ccvv-ailab and xavier9802/ccvv-ailab-releases.

### GitHub App permissions

| Repository | Permission | Access |
|---|---|---|
| xavier9802/ccvv-ailab | Actions | Read and write |
| xavier9802/ccvv-ailab | Contents | Read |
| xavier9802/ccvv-ailab-releases | Contents | Read and write |
| xavier9802/ccvv-ailab-releases | Pull requests | Read and write |

The GitHub App RSA private key is separate from the Ed25519 signing key. It is used by the Core API to dispatch workflows and by the publish workflow to create the release-feed PR. It may be stored in the protected host application-key directory and as the GitHub Actions secret required by the publishing workflow. Do not confuse this credential with the offline Ed25519 release key.

### Prepare public-key and App credential files

On the host, prepare:
- The existing Ed25519 public key already trusted by the Update Agent.
- The GitHub App RSA private key.

Do not copy the Ed25519 private key to the server. Do not generate a replacement key as part of this installation. A key change is a separate trust migration.

### Run the one-time installer

From the project root, run as root:

```bash
sudo env \
  NP_PUBLIC_ORIGIN="https://ailab.example.com" \
  NP_RELEASE_GITHUB_APP_ID="YOUR_APP_ID" \
  NP_RELEASE_GITHUB_INSTALLATION_ID="YOUR_INSTALLATION_ID" \
  NP_RELEASE_KEY_ID="ccvv-release-1" \
  RELEASE_PUBLIC_KEY_SOURCE="/secure/path/release-public.pem" \
  RELEASE_GITHUB_APP_PRIVATE_KEY_SOURCE="/secure/path/github-app.pem" \
  ./scripts/install-release-system.sh
```

The installer:
- verifies that the supplied public key is Ed25519;
- refuses to proceed if a release private key is found under the old server-side signer directory;
- installs only the public key into runtime/release-app/release-public.pem;
- installs the separate GitHub App RSA key with restrictive permissions;
- backs up the existing .env before changing only Release System variables;
- validates Docker Compose, recreates only Core, and checks /api/ready;
- does not restart PostgreSQL or reset application data.

The public key path inside Core is /run/release-app/release-public.pem. The private signing key remains on the offline workstation.

## One-time GitHub configuration

In the source repository xavier9802/ccvv-ailab (currently public), set Actions variables:

| Name | Value |
|---|---|
| RELEASE_KEY_ID | Existing Update Agent trusted key ID, e.g. ccvv-release-1 |
| RELEASE_PUBLIC_KEY_SHA256 | SHA256 of the exact public-key PEM file printed by the host installer |
| RELEASE_FEED_BASE_URL | https://xavier9802.github.io/ccvv-ailab-releases |

Set these Actions secrets:

| Name | Value |
|---|---|
| RELEASE_APP_ID | GitHub App ID |
| RELEASE_APP_INSTALLATION_ID | GitHub App installation ID |
| RELEASE_APP_PRIVATE_KEY | GitHub App RSA private key PEM |

Create a GitHub Actions environment named exactly release-publishing in the source repository. Require an authorized reviewer and restrict deployment branches to main. The publication workflow cannot publish until this environment approval is satisfied.

In xavier9802/ccvv-ailab-releases:
- Keep the repository public so clients can fetch feeds without bearer authentication.
- Enable GitHub Pages: deploy from branch main, root.
- Keep .nojekyll and .ccvv-release-site at repository root.
- Protect main, and permit the installed release GitHub App to merge the generated signed release PR after the source environment approval. If branch protection blocks the merge, the workflow fails and does not claim publication.

The legacy feed repository contains only signed envelopes, the release-center static page, indexes and public documentation. Never publish private candidate artifacts, signing keys, App tokens, backups or customer data there.

## Normal release operation

Use Management Console → 发行版本 → 平台发行中心.

### Build the private signing package

1. Enter the target version.
2. Choose the update channel. Existing installations currently follow stable.json.
3. Choose release maturity separately. The first V2 rollout should use alpha.
4. Enter the installed source sequence (currently 3 for the existing stable installation).
5. Choose Core-only or Core + Worker.
6. Enter release notes.
7. Explicitly attest rollback compatibility. This is a publisher declaration, not proof of a rollback drill.
8. Click 发起构建并生成离线签名包.

The build workflow validates configuration, runs typecheck/build/regression/updater/release/license/dependency gates, builds immutable images and creates the private offline-signing-bundle artifact. The artifact is retained for 14 days. It includes the toolkit and instructions but no private key.

### Sign offline

1. Download the offline-signing-bundle artifact from the completed build run.
2. Transfer it to the approved offline signing workstation.
3. Keep the private key at $HOME/.ccvv-signing/release-private.pem and its matching public key at $HOME/.ccvv-signing/release-public.pem, or set CCVV_SIGNING_DIR.
4. Run bash sign-offline.sh.
5. Confirm that signed.json is created and the command reports that the Update Agent verifier accepted it.

The signing CLI checks the private-key permissions. On POSIX, group/other access is rejected. Do not upload the private key or the entire signing directory.

### Publish the signed release

1. Return to the admin console.
2. Upload only signed.json in 上传离线签名文件.
3. The Core API verifies the Ed25519 signature and key ID with its trusted public key before dispatch.
4. The release-publishing environment requires its configured reviewer approval.
5. The publication workflow re-verifies the signed manifest and all existing channel archives, stages the latest feed, source route, immutable archive and history index, then creates and merges a release PR.
6. The workflow verifies that GitHub Pages serves the exact bytes for latest, source and archive files.

A PR that is not merged is not a published release. A workflow that cannot verify the public feed bytes is not a successful release.

## Sequence and rollback rules

- Releases are serialized by channel and sequences are monotonically increasing.
- Existing signed archives and source-specific routes are verified before publishing.
- Each release creates releases/<channel>/<sequence>/<payload-sha256>.json.
- Each source sequence gets a dedicated <channel>/from-<source>.json route.
- The latest pointer remains <channel>.json for legacy compatibility.
- The channel history index is derived only from signature-verified immutable archives.
- The Update Agent continues to enforce key ID, signature, source sequence, highest sequence, expiry, approved image repositories and anti-replay.
- To roll back program code, publish a new higher sequence pointing to the previously compatible image. Never reset the sequence or reuse an old sequence.

## Security and limitations

- The Ed25519 private key remains offline at all times. The server-side release signer and OIDC signer architecture are not used.
- The production Core receives only the public verification key. The GitHub App RSA credential is a separate credential and does not sign release manifests.
- The publication workflow receives only signed.json and the public key. It re-verifies both the signature and history before creating a release PR.
- The current offline signing CLI uses OpenSSL and Python 3.12+ on the signing workstation.
- Alpha-stage WAIVED checks remain visibly waived; they are not proof of staging upgrade, performance, PWA, security review, image license review or backup/restore acceptance.
- The release system does not itself prove a real production upgrade, runtime rotation, backup restore or rollback drill. Those remain separate acceptance items.
