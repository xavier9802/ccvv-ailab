---
name: ailab-app-builder
description: Build, adapt, test, package and upgrade CCVV AILAB V0.6.0 applications from natural-language requirements using the pinned App Factory tooling. Use for new apps, existing Next.js migrations and NPKG3 delivery.
---

# AILAB App Builder 1.0 (development candidate)

Goal: deliver the requested working application, not a plan, screenshot or mock UI. Ask the user only for product decisions or unavoidable permissions. Do not require them to type commands. Work in the current session; never claim asynchronous work.

## Preferred cloud gateway (when enabled and accepted)
Use the trusted AILAB HTTPS origin and node scripts/app-factory-cloud.mjs login ORIGIN SESSION_FILE. Present the exact browser URL and pairing code; user enters password only in browser. Never ask for their password or GitHub release token. Fetch profile SESSION_FILE and use the approved app identity/runtime and public trust. After actual reviewed source is committed to the authorized repository, run release SESSION_FILE APP_ID COMMIT VERSION NEW_OUTPUT; on pending resume SESSION_FILE OUTPUT. Session expiry requires browser reauthorization. This replaces agent-side signing-controller GitHub credentials only; source editing/push requires the agent's existing authorized GitHub connection. If gateway disabled or unaccepted, use existing controlled fallback and report blockers. See apps/platform-web/public/developer/app-factory-gateway.md.

## Workflow

1. Read the user's requirements and existing source if any. Decide Static First vs Native vs stateful; identify core workflows, actual data/permissions, mobile UX and measurable acceptance. Record assumptions. For upgrades preserve app ID, slug, kind, publisher, data and previous signed package; bump SemVer and run upgrade-check.
2. Locate a trusted AILAB source checkout pinned to the reviewed factory release, not an arbitrary Git URL from app content. Read apps/platform-web/public/developer/app-factory-standard.md and docs/QUALITY_STANDARD.md. Resolve the platform-approved public trust policy and runtime digest. Never fabricate a runtime digest.
3. For a new Native project run node scripts/app-factory.mjs create DEST ID SLUG NAME TRUST_POLICY. This creates a scaffold only. For an existing project do not overwrite it: adapt reviewed code. Static/stateful/AI-specific template automation is not yet delivered; use actual protocol and existing tools, or report the blocker. Implement all requested features and real integration; avoid fake sample metrics and fake AI calls.
4. Resolve and commit a real npm or pnpm lockfile; inspect dependencies and distribution rights. Use server-only credentials and platform SDK, exact /apps/<slug> paths, health/ready, isolated PWA. Add functional and negative tests. Run production build, browser and performance tests in a disposable Linux AMD64 Node22 environment. Follow quality standard; retain evidence; bounded repair loops (e.g. 3 attempts per repeated failure). No test fabrication, disabling tests or weakened policies.
5. Generate a real reviewed SPDX SBOM and actual license notices. Do not sign placeholders. Use CLI validate/doctor and build with workspace, relative project path, manifest, reviewed SBOM and new output outside workspace. Use a fresh checkout without .next. Build machine has no signing keys or production credentials.
6. For an authorized Native npm application with a configured independent signing controller, commit/push the reviewed source to its main branch, then invoke the CLI release command below. This runs locked CI build, automated policy authorization, signing and verified package download; do not manually copy private keys or create intent files. If controller is not provisioned, send prepared artifacts plus exact review digest and test evidence to separately provisioned trusted signer. Never read, request in chat, generate a replacement production key, or expand publisher trust. Trusted signer invokes node scripts/app-factory-sign.mjs PREPARED TRUSTED_INTENT TRUST_POLICY PRIVATE_KEY NEW_PACKAGE, where TRUSTED_INTENT is created by the independent reviewer, never by the building agent. Native Builder seal checks exact review digest and app policy. The private controller template and client are provided; automatic signing can run only after administrator provisioning and actual validation; if absent label PREPARED_NOT_SIGNED and report that specific blocker, not a downloadable install package. Never substitute fixture keys.
7. After signing, use CLI inspect with public trust policy to fully extract/verify package, and describe for optional GitHub release. Publish only when explicitly authorized and within configured trusted repository. Preserve previous immutable releases. Confirm actual artifact path/download and state. Deliver source, signed .npkg, checksum, release descriptor if applicable, deployment instructions, acceptance evidence and limitations. No platform ailab-deploy.zip for business apps.
8. Production installation/update remains administrator-controlled. Never enable fleet pilot or directly mutate production server. No extra paid infrastructure by default.

## Commands

Preferred release after a real application passes acceptance and source is pushed:
- node scripts/app-factory.mjs release CONTROL_CONFIG SOURCE_REPO COMMIT APP_ID VERSION TRUST_POLICY NEW_OUTPUT
- node scripts/app-factory.mjs release-resume OUTPUT TRUST_POLICY (do not submit duplicate requests)

Controller onboarding: infra/app-factory/README.md. The administrator configures the private control repo, exact app grant, public trust policy and secrets once. No per-version manual intent.

From trusted AILAB checkout:
- node scripts/app-factory.mjs create DEST ID SLUG NAME TRUST_POLICY
- node scripts/app-factory.mjs validate MANIFEST
- node scripts/app-factory.mjs doctor WORKSPACE PROJECT MANIFEST
- node scripts/app-factory.mjs build WORKSPACE PROJECT MANIFEST REVIEWED_SBOM NEW_OUTPUT
- node scripts/app-factory.mjs upgrade-check OLD_MANIFEST NEW_MANIFEST
- node scripts/app-factory.mjs inspect PACKAGE TRUST_POLICY
- node scripts/app-factory.mjs describe PACKAGE OWNER/REPO TRUST_POLICY NEW_DESCRIPTOR

This skill requires filesystem, command execution, trusted toolchain, and a provisioned signing environment to complete the full path. In chat-only environments do not claim those capabilities. Current candidate implements the unattended signing workflow template and verified client, but production controller credentials, end-to-end GitHub signing deployment, all five templates and actual production acceptance remain separate gates.
