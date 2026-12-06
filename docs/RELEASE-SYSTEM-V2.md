# CCVV AILAB Release System V2.0

Release System V2.0 replaces the repeated offline handoff with an administrator-triggered CI/CD release. It keeps the existing signed manifest format and Update Agent verification contract.

## What is automated

1. The authenticated admin console dispatches the protected `release-v2.yml` workflow through a narrowly scoped GitHub App installation token.
2. GitHub Actions validates the release request, installs the locked toolchain, runs the project test/build/license gates, builds Core and optionally Worker images, pushes immutable GHCR digests, and generates SPDX SBOMs.
3. A protected `release-signing` GitHub Environment gates the signing job. The job obtains a short-lived GitHub OIDC token.
4. The isolated Release Signer validates the JWT signature and exact repository/workflow/ref/environment claims, checks candidate commit/run provenance, and delegates manifest, evidence, approval, anti-replay and Update Agent compatibility checks to the existing Release Toolkit.
5. The signer uses the existing Ed25519 private key and key ID. It does not publish artifacts and has no database or Docker socket.
6. The workflow verifies the signed envelope with the Update Agent verifier, stages the latest channel feed, source-specific `from-<sequence>.json` route and immutable archive, generates a validated `release-index.json`, includes the public Ed25519 key, then opens a release-feed PR. The PR is merged only after the protected signing environment has authorized the run and the release repository permits the configured GitHub App to merge.
7. After GitHub Pages deployment, the workflow compares the online latest feed, source route, immutable archive, release index and public key byte-for-byte with the verified local files.
8. The admin console shows the live public channel state, recent release history and recent Actions runs.

The Ed25519 private signing key is not downloaded to CI, included in a GitHub secret, copied into the public release repository, or returned by the signer. Only the matching public key is published for browser-side verification. The private key must remain mounted read-only on the isolated signer host.

## Update channels and release maturity

The Update Agent channel is the distribution feed and remains one of `nightly`, `beta` or `stable`. The release maturity is a separate approval tier: `alpha`, `beta` or `stable`.

| Dimension | Values | Purpose |
|---|---|---|
| Update channel | `nightly`, `beta`, `stable` | Selects the client update feed and source-specific route. |
| Release stage | `alpha`, `beta`, `stable` | Selects the required evidence and approval gate. |

Alpha-stage releases may record explicit `WAIVED` checks with a reason. They are never represented as PASS. Beta- and Stable-stage releases require every required check to be PASS. The protected signing environment is still required for all stages.

The two dimensions are intentionally independent. The existing platform version `0.4.0-alpha.2` is currently carried by the `stable` update feed. Therefore the first Release System V2 release should target update channel `stable` while using release stage `alpha`; this preserves the current installed updater configuration and allows any unrun integration checks to remain explicitly waived.

The current public stable feed is sequence **3**. For an installation currently at sequence 3, the next upgrade route is generated as `stable/from-3.json` and receives a new monotonically increasing sequence. Always use the installed Update Agent's actual sequence for the source input; do not guess it.

## One-time host setup

Prerequisites:
- The Self-Hosted Lite project is already deployed with Docker Compose, PostgreSQL and the existing HTTPS Traefik gateway.
- The updated Core image containing `/api/releases` is deployed.
- The existing trusted Ed25519 private key and the matching public key already trusted by the Update Agent are available on the host.
- A GitHub App is installed on both `xavier9802/ccvv-ailab` and `xavier9802/ccvv-ailab-releases`.

### 1. Create the GitHub App

Install one GitHub App on both repositories.

Minimum repository permissions:

| Repository | Permission | Access |
|---|---|---|
| `ccvv-ailab` | Actions | Read and write |
| `ccvv-ailab` | Contents | Read |
| `ccvv-ailab-releases` | Contents | Read and write |
| `ccvv-ailab-releases` | Pull requests | Read and write |

The installation ID is the installation for the owner account. Store the App ID, installation ID and RSA private key securely. The same App private key is used by the Core API to dispatch workflows and by the workflow to publish the signed feed PR. It is a separate credential from the Ed25519 release-signing key.

### 2. Prepare the host key files

On the Self-Hosted host, make the following files available through a secure administrative transfer:

- The existing Ed25519 private key whose public key is already trusted by the Update Agent.
- Its matching public key.
- The GitHub App RSA private key.

Do not generate a new release key for convenience. A key change is a trust-key rotation and requires a separate Update Agent trust migration.

### 3. Run the one-time installer

From the project root, run as root and pass paths/IDs through the environment:

```bash
sudo env \
  NP_PUBLIC_ORIGIN="https://studio.ccvv666.cn" \
  NP_RELEASE_GITHUB_APP_ID="YOUR_APP_ID" \
  NP_RELEASE_GITHUB_INSTALLATION_ID="YOUR_INSTALLATION_ID" \
  NP_RELEASE_KEY_ID="ccvv-release-1" \
  RELEASE_SIGNER_PRIVATE_KEY_SOURCE="/secure/path/release-private.pem" \
  RELEASE_SIGNER_PUBLIC_KEY_SOURCE="/secure/path/release-public.pem" \
  RELEASE_GITHUB_APP_PRIVATE_KEY_SOURCE="/secure/path/github-app.pem" \
  ./scripts/install-release-system.sh
```

The installer:
- verifies that the supplied Ed25519 private/public key pair matches;
- refuses an accidental signing-key rotation;
- installs the signer key with UID 10001 and mode 0400;
- installs the GitHub App key for Core UID 1000 with mode 0400;
- writes the signer policy and Traefik path route;
- updates only the Release System values in the existing `.env`;
- validates Compose and starts the signer, gateway and Core;
- checks signer health and confirms its public key ID and key match.

It does not print or upload private key material. It does not change the Update Agent's trust key, sequence, highest sequence or business data.

Expected signer URL:

```text
https://studio.ccvv666.cn/_release-signer
```

The signer is exposed only through the existing HTTPS gateway. Port 8080 is not published on the host.

## One-time GitHub configuration

### Source repository Actions variables

Set these repository variables in `xavier9802/ccvv-ailab`:

| Name | Value |
|---|---|
| `RELEASE_SIGNER_URL` | `https://studio.ccvv666.cn/_release-signer` |
| `RELEASE_KEY_ID` | The existing Update Agent trusted key ID, e.g. `ccvv-release-1` |
| `RELEASE_FEED_BASE_URL` | `https://xavier9802.github.io/ccvv-ailab-releases` |

Set these repository Actions secrets:

| Name | Value |
|---|---|
| `RELEASE_APP_ID` | GitHub App ID |
| `RELEASE_APP_INSTALLATION_ID` | GitHub App installation ID |
| `RELEASE_APP_PRIVATE_KEY` | The GitHub App RSA private key PEM |

### Protected signing environment

Create the GitHub Actions environment named exactly `release-signing` in the source repository. Require an authorized reviewer. Do not allow arbitrary branches to use this environment. The signer only accepts OIDC tokens from:

- repository: `xavier9802/ccvv-ailab`
- ref: `refs/heads/main`
- workflow: `.github/workflows/release-v2.yml`
- event: `workflow_dispatch`
- environment: `release-signing`
- audience: `ccvv-ailab-release-signer`

The workflow's signing job cannot receive an OIDC token until the protected environment gate is satisfied.

### Publish the public verification key once

After the signer host and GitHub Actions variables/secrets are configured, run **Actions → Publish Release Verification Key → Run workflow** on `main`.

This workflow:
- retrieves only the public Ed25519 key from the isolated signer;
- validates its key ID and Ed25519 type;
- refuses to replace an existing key ID with different key material;
- publishes the key through a narrowly scoped GitHub App PR;
- verifies that GitHub Pages serves the exact same public key.

This is not a release, does not consume a channel sequence, and never transfers the private signing key. It allows the public Release Center to verify the existing signed Stable feed without waiting for another software release.

### Release repository publishing

In `xavier9802/ccvv-ailab-releases`:
- Keep the repository public if the updater is expected to download public GitHub Pages files without bearer authentication.
- Enable GitHub Pages: Deploy from a branch, `main`, root.
- Keep `.nojekyll` and `.ccvv-release-site` at the repository root.
- Protect `main`.
- Permit the installed release GitHub App to merge the generated release PR after the source repository's protected environment approval. If branch protection blocks the merge, the workflow fails and leaves the PR open rather than reporting a published release.

The public repository contains only signed release envelopes, the static release-center page, the generated discovery index, public Ed25519 keys and public documentation. It must never contain source code, private candidate artifacts, SBOMs from private build metadata, signing keys, GitHub tokens, backups or customer data.

## Normal release operation

After one-time setup, an administrator uses **管理控制台 → 发行版本 → 平台发行中心**.

1. Enter the target version.
2. Choose the update channel. Keep `stable` for existing installations currently following `stable.json`.
3. Choose the release stage separately. The first V2 rollout should use `alpha`.
4. Enter the installed source sequence (currently 3 for the existing stable installation).
5. Choose Core-only or Core + Worker.
6. Enter release notes.
7. Explicitly attest rollback compatibility. This is a publisher declaration, not proof of a real rollback drill.
8. Click **发起自动发行**.

The workflow automatically:
- validates configuration before spending build minutes;
- runs typecheck, production build, regression, updater, release toolkit, license and dependency-audit gates;
- builds immutable Linux/amd64 Core and optional Worker images;
- records image digests and SBOMs;
- obtains protected environment approval;
- signs through the isolated signer using GitHub OIDC;
- verifies the signature and stages the correct source route and immutable history;
- regenerates the release history index from digest-addressed archives and refuses inconsistent latest pointers or source routes;
- publishes the public verification key and verifies the index/key bytes after Pages deployment;
- opens and attempts to merge the release PR;
- records the run URL and result in the admin console.

An Alpha-stage release may record a reasoned waiver for checks not executed. It cannot turn a waiver into PASS. Beta- and Stable-stage releases reject NOT_RUN and WAIVED checks. A failed merge does not count as publication.

## Sequence and rollback rules

- The workflow serializes releases by channel and calculates the next sequence from the existing feed and archive.
- It refuses to reuse a version already present in the channel history.
- Each release creates an immutable `releases/<channel>/<sequence>/<payload-sha256>.json` archive.
- Each supported source sequence gets a dedicated `<channel>/from-<source>.json` route.
- The latest channel pointer remains `<channel>.json` for legacy compatibility.
- The Update Agent still enforces source sequence, highest sequence, signature, key ID, approved image repositories and anti-replay rules.
- To roll back from sequence 4 to an older program version, publish a new sequence greater than 4 that points to the older compatible image. Never reset highest sequence or reuse an old sequence.

## Operational checks

Useful host commands:

```bash
docker compose ps
docker compose logs --tail=100 release-signer
curl -fsS https://studio.ccvv666.cn/_release-signer/healthz
curl -fsS https://studio.ccvv666.cn/_release-signer/v1/public-key
```

Useful GitHub links:

- [Source repository](https://github.com/xavier9802/ccvv-ailab)
- [Release workflow](https://github.com/xavier9802/ccvv-ailab/actions/workflows/release-v2.yml)
- [Public release repository](https://github.com/xavier9802/ccvv-ailab-releases)
- [Release center](https://xavier9802.github.io/ccvv-ailab-releases/)

## Security and limits

- The Self-Hosted Lite runtime uses PostgreSQL. The retired CloudBase Node SDK is kept only as a development dependency for historical provider adapters and is excluded from the production runtime dependency graph. The Self-Hosted Core explicitly rejects `NP_STORAGE=cloudbase`; do not configure that legacy mode on the self-hosted deployment.
- The signer is isolated from Core and Worker, has no Docker socket or database connection, runs non-root, read-only, with a read-only key mount and bounded resource limits.
- GitHub OIDC is short-lived and bound to one exact workflow identity; there is no static shared signing token. The signer also atomically records each workflow run/attempt in a persistent, permission-restricted replay ledger and refuses a second signing request from the same run.
- The Ed25519 private key remains on the self-hosted signer host. This is an isolated file-backed signer, not a hardware-backed KMS/HSM.
- The GitHub App RSA key is a separate credential used for GitHub API access. It is mounted read-only into Core and stored as a GitHub Actions secret for publication.
- The current installer requires the existing public key trusted by the Update Agent. It intentionally refuses silent key rotation.
- The existing updater protocol and signature envelope remain unchanged. No database migration or runtime component is published unless the release workflow includes its corresponding tested component and evidence.
