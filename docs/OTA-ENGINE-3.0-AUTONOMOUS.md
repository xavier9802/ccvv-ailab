# OTA Engine 3.0 — Autonomous Release & One-Click Deployment

## Product contract

- GPT or another authorized developer commits a code change and the matching release request version/notes to protected private main in one reviewed change.
- The private ota-release workflow runs locked tests, builds immutable Core/Worker images, generates SPDX SBOMs, and derives seven release gates from exact private evidence. A failed gate fails the candidate job and leaves a diagnostic artifact; it never produces a signed release.
- The public control repository polls the private Actions workflow on a five-minute schedule using the existing read-only SOURCE_ACTIONS_READ_TOKEN. It accepts only a completed successful run, the exact candidate artifact digest, exact source commit, zero-waiver stable request, and seven PASS gates whose evidence hashes are rechecked.
- The public control repository alone accesses the existing ota-signing Environment Secret. It signs the exact candidate, checks the pinned signed feed history, and publishes using the separate existing release-publishing feed-only credential.
- AILAB discovers the signed stable feed. The administrator clicks Apply once; the host agent performs backup, compatibility preflight, immutable image pull, health checks and automatic rollback on failure.

## Routine developer action

The release request is the release trigger and must be changed in the same commit as the code:
- version must match root package.json and advance beyond the signed feed.
- stage and channel must both be stable.
- worker selects whether the compatible Worker image is rebuilt.
- notes are the user-visible release note.
- waivers must be empty and catchupCompatibility must be null for stable.
No separate manual candidate download, authorization PR, private-key operation, signature upload or feed PR is part of the routine path.

## Automated final gates

The candidate workflow derives, never invents, seven gates: real combined database/filesystem upgrade, failed-health and explicit rollback, bounded per-app cgroup resource limits, Chrome PWA smoke, dependency/security and container-boundary checks, image SBOM/license metadata, and actual database/storage backup restoration. Evidence is bound to source commit, workflow run, candidate SHA-256 and the exact evidence file hashes. Unknown or missing image license metadata blocks stable publication. Performance evidence is a per-app cgroup sample and is not a whole-host 2GB capacity certification; production-domain TLS is not claimed by local Chrome smoke.

## Failure repair contract

Transient workflow failures can be retried without rebuilding successful jobs. Deterministic failures produce a private release-gates.json / test artifact and a machine-readable failure summary for GPT diagnosis. GPT can inspect the exact run, patch source and push a new reviewed change in the active development session. There is no unattended ChatGPT process in GitHub Actions: autonomous code modification would require a separately configured model runtime/API credential and sandbox; no such paid model integration is enabled by this change. No gate is bypassed to force a release.

## Cost and trust

- Reuses existing GitHub repositories, GitHub Actions, GHCR, GitHub Pages, GitHub App and environment secrets. No new paid GitHub resource or package is configured.
- No private signing key in source repository, public control repository files, artifacts, logs, GPT context or production host.
- The public control repository never executes private artifact content; it parses a strict allowlisted archive and signs only digest-pinned images.
- Five-minute polling is read-only until a complete valid candidate is discovered; concurrency and feed sequence pins prevent duplicate/replayed publication.

## Free authority correction
The private main branch is not protected on GitHub Free. Instead of requiring paid branch protection or trusting an arbitrary source write, the public protected controller uses a short-lived exact-commit release intent submitted by GPT through its protected PR process. The intent pins the canonical request hash, version, source commit and preceding signed feed digest/sequence. The user does not manually authorize each package. This is a single-owner protected-control model, not independent two-person approval. Without exact intent and passing evidence, no publication is allowed. A candidate's per-app tests do not replace the platform-level acceptance requirements in docs/V0.5.0-ACCEPTANCE.md.
