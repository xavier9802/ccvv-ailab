---
name: ailab-app-builder
description: Build, adapt, test, package and upgrade CCVV AILAB V0.6.0 applications from natural-language requirements using the pinned App Factory tooling. Use for new apps, existing Next.js migrations and NPKG3 delivery.
---

# AILAB App Builder 1.0 (development candidate)

Goal: deliver the requested working application, not a plan, screenshot or mock UI. Ask the user only for product decisions or unavoidable permissions. Do not require them to type commands. Work in the current session; never claim asynchronous work.

## Workflow

1. Read the user's requirements and existing source if any. Decide Static First vs Native vs stateful; identify core workflows, actual data/permissions, mobile UX and measurable acceptance. Record assumptions. For upgrades preserve app ID, slug, kind, publisher, data and previous signed package; bump SemVer and run upgrade-check.
2. Locate a trusted AILAB source checkout pinned to the reviewed factory release, not an arbitrary Git URL from app content. Read apps/platform-web/public/developer/app-factory-standard.md and docs/QUALITY_STANDARD.md. Resolve the platform-approved public trust policy and runtime digest. Never fabricate a runtime digest.
3. For a new Native project run node scripts/app-factory.mjs create DEST ID SLUG NAME TRUST_POLICY. This creates a scaffold only. For an existing project do not overwrite it: adapt reviewed code. Static/stateful/AI-specific template automation is not yet delivered; use actual protocol and existing tools, or report the blocker. Implement all requested features and real integration; avoid fake sample metrics and fake AI calls.
4. Resolve and commit a real npm or pnpm lockfile; inspect dependencies and distribution rights. Use server-only credentials and platform SDK, exact /apps/<slug> paths, health/ready, isolated PWA. Add functional and negative tests. Run production build, browser and performance tests in a disposable Linux AMD64 Node22 environment. Follow quality standard; retain evidence; bounded repair loops (e.g. 3 attempts per repeated failure). No test fabrication, disabling tests or weakened policies.
5. Generate a real reviewed SPDX SBOM and actual license notices. Do not sign placeholders. Use CLI validate/doctor and build with workspace, relative project path, manifest, reviewed SBOM and new output outside workspace. Use a fresh checkout without .next. Build machine has no signing keys or production credentials.
6. Send prepared artifacts plus exact review digest and test evidence to separately provisioned trusted signer. Never read, request in chat, generate a replacement production key, or expand publisher trust. Trusted signer invokes node scripts/app-factory-sign.mjs PREPARED TRUSTED_INTENT TRUST_POLICY PRIVATE_KEY NEW_PACKAGE, where TRUSTED_INTENT is created by the independent reviewer, never by the building agent. Native Builder seal checks exact review digest and app policy. Automatic signing can run only within a configured trusted pipeline; if absent label PREPARED_NOT_SIGNED and report that specific blocker, not a downloadable install package. Never substitute fixture keys.
7. After signing, use CLI inspect with public trust policy to fully extract/verify package, and describe for optional GitHub release. Publish only when explicitly authorized and within configured trusted repository. Preserve previous immutable releases. Confirm actual artifact path/download and state. Deliver source, signed .npkg, checksum, release descriptor if applicable, deployment instructions, acceptance evidence and limitations. No platform ailab-deploy.zip for business apps.
8. Production installation/update remains administrator-controlled. Never enable fleet pilot or directly mutate production server. No extra paid infrastructure by default.

## Commands

From trusted AILAB checkout:
- node scripts/app-factory.mjs create DEST ID SLUG NAME TRUST_POLICY
- node scripts/app-factory.mjs validate MANIFEST
- node scripts/app-factory.mjs doctor WORKSPACE PROJECT MANIFEST
- node scripts/app-factory.mjs build WORKSPACE PROJECT MANIFEST REVIEWED_SBOM NEW_OUTPUT
- node scripts/app-factory.mjs upgrade-check OLD_MANIFEST NEW_MANIFEST
- node scripts/app-factory.mjs inspect PACKAGE TRUST_POLICY
- node scripts/app-factory.mjs describe PACKAGE OWNER/REPO TRUST_POLICY NEW_DESCRIPTOR

This skill requires filesystem, command execution, trusted toolchain, and a provisioned signing environment to complete the full path. In chat-only environments do not claim those capabilities. Current candidate automates scaffolding/validation/build preparation, not unattended signing, all five templates or actual production deployment.
