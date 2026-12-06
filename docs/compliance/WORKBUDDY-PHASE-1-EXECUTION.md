# WorkBuddy Execution Task — CCVV AILAB Phase 1 Compliance Remediation

Repository: https://github.com/xavier9802/ccvv-ailab
Branch/PR: `compliance/phase-1-remediation-plan`
Production: keep current Core/Worker digests unchanged.

Read first:
- `COMPLIANCE.md`
- `docs/compliance/PHASE-1-REMEDIATION-PLAN.md`
- `LICENSE`
- `THIRD_PARTY_LICENSES.md`
- `scripts/license-audit.mjs`
- `compliance/reviews.json`
- Current private candidate artifacts from Actions run 47611262493.

## Mission

Execute the technical remediation in the phase plan. This is not permission to publish images or change the production server. Work on a branch and create a new **private candidate** only after fixes are complete.

## Required work

1. Download and verify the exact package tarballs for all eight non-NOT_INSTALLED review records. Record registry integrity/tarball SHA-512, package.json license metadata, exact upstream tag/commit, and the exact license/notice text source.
2. Correct the five MISSING_TEXT findings:
   - Parse README license sections or add reviewed, version-pinned overrides for agent-base 6.0.2 and http-proxy-agent 5.0.0.
   - Retrieve and verify the exact https-proxy-agent 5.0.1 notice.
   - Resolve client-only 0.0.1 copyright provenance from an authoritative publisher/rightsholder source; do not invent an attribution.
   - Resolve tr46 0.0.3 notice from exact package/source provenance.
3. Add the exact postgres 3.4.5 UNLICENSE text and update the audit script to recognize UNLICENSE.
4. Reassess sharp-libvips 1.3.5:
   - Download and hash the exact published npm tarball; inspect every file and compare the actual contents with the upstream v1.3.5 package manifest and THIRD-PARTY-NOTICES.
   - Reconcile the package's LGPL-3.0-or-later metadata and bundled LGPLv3 components with the sharp maintainer's published prebuilt-binary guidance at https://github.com/lovell/sharp/issues/3565. Record the exact scope and obtain rights-holder/legal review; do not turn that maintainer comment into an unsupported blanket legal conclusion.
   - If obligations remain, prepare the required notices/source/relink evidence. Alternatively, test removing/replacing the package and prove the final Core image does not contain it while Next.js image functionality remains acceptable.
   - Do not simply change its declared license or mark it permissive.
5. Reassess caniuse-lite:
   - Prove whether its data is build-only and absent from runtime artifacts.
   - Add caniuse.com attribution if the data is distributed or included in public notices.
6. For the exact Core and Worker image digests, extract:
   - Debian package inventory and all /usr/share/doc/*/copyright and /usr/share/common-licenses files.
   - Node.js license and bundled third-party notices.
   - npm 10.9.9 and its bundled dependency notices, or remove npm/npx/Corepack from the final images after runtime tests prove they are unnecessary.
   - Docker CLI exact version, Go build metadata, source revision, Apache-2.0 license and vendored third-party notices.
   - The exact source package mapping for libcrypt1/libxcrypt and every copyleft Debian package.
7. Generate a consolidated image-level THIRD_PARTY_NOTICES package and a source-offer manifest for the exact image digests. Preserve source package versions, archive URLs, and checksums where applicable.
8. Fix license audit logic and tests:
   - Support UNLICENSE and README license sections.
   - Distinguish lockfile-only, build-only, final-image, base-image and static-binary components.
   - Validate review evidence fields and require image SBOM digest/hash references for NOT_INSTALLED exceptions.
   - Do not let a generic REVIEW record imply public clearance.
   - Keep internal candidate gate and public/customer release gate separate.
9. Pin Docker base image references by approved digest after validating the exact current digests from build provenance.
10. Run the full test suite, generate fresh Syft SBOMs for Core and Worker, verify all evidence hashes, and create a new private candidate artifact.

## Safety and release restrictions

- Do not access or modify production data.
- Do not deploy to or restart the production server.
- Do not push public images or publish a public stable release.
- Do not upload signing private keys to GitHub or the server.
- Do not alter the current production digests.
- Do not invent license text, copyright owners, source offers, or legal approval.
- If an issue requires rightsholder/legal confirmation, mark it BLOCKED and provide the exact question and evidence.

## Deliverables

- Updated source branch and commit SHA.
- Updated `compliance/reviews.json` with accurate package-specific reasons/evidence.
- Updated license audit script and regression tests.
- Combined Core/Worker/base-image/Docker CLI notices.
- Exact source-offer manifest.
- Fresh Core/Worker Syft SPDX SBOMs and hashes.
- A concise before/after matrix for every 51 review record.
- `NOT-CLEARED` items and questions for the rights holder/legal counsel.
- New private candidate run URL and test report.

The phase is complete only when the acceptance criteria in `docs/compliance/PHASE-1-REMEDIATION-PLAN.md` are met. Keep publicRelease NOT_CLEARED until separate approval.
