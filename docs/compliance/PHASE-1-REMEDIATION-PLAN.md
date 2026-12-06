# CCVV AILAB · Phase 1 License & Release Compliance Remediation

> Status: **TECHNICAL AUDIT IN PROGRESS — PUBLIC RELEASE NOT CLEARED**
>
> This is a technical evidence review and remediation plan, not a legal opinion or a declaration that any distribution is legally cleared. No production code, image, release feed, or license gate was changed by this document-only branch.

## 1. Audited baseline and evidence

| Item | Audited value |
|---|---|
| Project version | `0.4.0-alpha.1` |
| Source commit | `37d2d6839c4c99e6cb40e123e3c3fc571e9bebdc` |
| GitHub Actions run | `47611262493`, attempt 1 |
| Syft | `1.40.0` |
| pnpm lock SHA-256 | `9c7e901dc5c4ddbbd6f6939a3985ce5e458d195c87dd1ebf150a51a8edcc86ad` |
| Core image | `ghcr.io/xavier9802/ccvv-ailab-core@sha256:1adb5811f3d1510df426bcd7f4d430d48830752a17393b26ac6326ec4125abd0` |
| Worker image | `ghcr.io/xavier9802/ccvv-ailab-worker@sha256:6f97c93a15b099aed8043ab3f8faac5ce038860f033fa885ea7e615f4a9d21e1` |
| Core Syft SPDX SHA-256 | `37683a0fab56fdf90694f6ebcab0b99bb48ccc55e6e449a0717322a331807159` |
| Worker Syft SPDX SHA-256 | `176891a9496347d747ca73254780147124719f592b8b7c8c3111fdcbc0f90ffc` |
| pnpm license report SHA-256 | `7df7132834eb7e2888b18f4cdec867ab7d0b3ea40dec113fa411b9a54275bb0a` |
| Generated npm notices SHA-256 | `58ea6f0ae463d96f0de0a7e92595b4a38aee5347154193b0dd3f8239afccc76b` |

The candidate manifest verifies the evidence-file hashes above. The image SBOMs are separate from the pnpm lock inventory.

### Gate result — interpret narrowly

The pnpm license report records:

- 162 locked package entries;
- 119 locally installed package metadata entries;
- 51 reviewed exceptions;
- 0 remaining blockers under the current internal npm-gate policy;
- internal npm gate: `PASS`;
- `publicRelease: NOT_CLEARED`.

The report explicitly states that its scope is the pnpm lock inventory and locally installed package metadata. It does **not** scan container/OS packages, bundled code, or establish legal conclusions. Therefore the internal npm gate PASS is not a complete image-distribution or public-release clearance.

## 2. Reconciliation of the 51 review records

The current `compliance/reviews.json` contains 51 records:

| Review status | Count | Technical disposition |
|---|---:|---|
| `NOT_INSTALLED` | 43 | Cross-checked against both exact image SBOMs: 0 of these exact package@version entries appears in Core or Worker. Preserve the lockfile record, but replace generic evidence with both image digests and SBOM hashes. |
| `REVIEW` | 3 | Must be individually assessed; not a generic permissive-license approval. |
| `MISSING_TEXT` | 5 | The scanner has a filename/coverage limitation; distinguish true missing notices from license text embedded in upstream README files. |
| **Total** | **51** | Existing records are not sufficient by themselves for public distribution. |

### 2.1 Three `REVIEW` packages

| Package | Lock metadata | In Core SBOM | In Worker SBOM | Finding |
|---|---|---:|---:|---|
| `@img/sharp-libvips-linux-x64@1.3.5` | LGPL-3.0-or-later | Yes | No | **P0 blocker.** The current review reason incorrectly calls this a permissive license and says notices are shipped, but the generated npm notices contain only the package heading and no license text. |
| `caniuse-lite@1.0.30001829` | CC-BY-4.0 | No | No | Build/lock inventory item, not found as a package in either final image SBOM. Its license text is in the npm notices, but the required source attribution should be explicit if any licensed data is distributed. |
| `postgres@3.4.5` | Unlicense | Yes | Yes | The exact upstream v3.4.5 source contains an `UNLICENSE` file. The scanner does not recognize the `UNLICENSE` filename, so the notice was omitted. Add the exact upstream text and fix the scanner. |

The upstream `@img/sharp-libvips-linux-x64@1.3.5` package manifest declares LGPL-3.0-or-later. Its version-pinned upstream `THIRD-PARTY-NOTICES.md` lists LGPLv3 components including fribidi, glib, libexif, libheif, librsvg, libvips, pango, and proxy-libintl, alongside other licenses. The package manifest's `files` list names `lib` and `versions.json`, not the repository-root notice file, so the exact published npm tarball must be inspected before claiming that the notices are included. Importantly, the sharp maintainer has publicly stated that users of sharp's prebuilt binaries do not need to consider LGPL compliance, while still needing to satisfy Apache-2.0 compliance; the same comment says the prebuilt tarballs contain third-party license details. This is relevant upstream guidance, not a legal opinion, and it must be reconciled with the exact `@img/sharp-libvips-linux-x64@1.3.5` tarball, its declared LGPL metadata, and the actual notice contents. Do not automatically assume either that a full LGPL source offer is required or that no LGPL obligations exist. Obtain a documented rights-holder/legal review of the exact distribution path.

References:
- https://github.com/lovell/sharp-libvips/blob/v1.3.5/npm/linux-x64/package.json
- https://github.com/lovell/sharp-libvips/blob/v1.3.5/THIRD-PARTY-NOTICES.md
- https://github.com/lovell/sharp/issues/3565 (upstream maintainer's prebuilt-binary licensing guidance; not a legal opinion)
- https://github.com/porsager/postgres/blob/v3.4.5/UNLICENSE
- https://github.com/browserslist/caniuse-lite/blob/main/README.md

### 2.2 Five `MISSING_TEXT` packages

| Package | In Core SBOM | In Worker SBOM | Evidence and next action |
|---|---:|---:|---|
| `agent-base@6.0.2` | No | No | Exact upstream v6.0.2 README contains the MIT notice. The current scanner only inspects files with selected license-like names and misses README license sections. Add a version-pinned notice override or README-section parser. |
| `client-only@0.0.1` | Yes | No | npm metadata declares MIT, but the published package has no README or license file and its package manifest supplies no author/repository/copyright field. Do not invent a copyright holder. Obtain an authoritative attribution from the publisher/upstream rights holder, or remove/replace the dependency only after a compatibility test. |
| `http-proxy-agent@5.0.0` | No | No | Exact upstream v5.0.0 README contains the MIT notice. The scanner misses README license sections. |
| `https-proxy-agent@5.0.1` | No | No | npm metadata declares MIT. Retrieve and hash the exact published tarball and obtain its version-pinned upstream notice; do not rely on unrelated third-party notice bundles as the final source. |
| `tr46@0.0.3` | Yes | No | Exact upstream tag package manifest declares MIT and names Sebastian Mayr as author, but the tag has no README or LICENSE file. Confirm the applicable copyright notice from authoritative package provenance before publication. |

The exact upstream v6.0.2 `agent-base` and v5.0.0 `http-proxy-agent` README files include MIT license sections. The current audit script's evidence matcher only recognizes top-level files named like LICENSE/COPYING/NOTICE/COPYRIGHT and therefore reports these as missing even when the README carries the notice.

References:
- https://github.com/TooTallNate/node-agent-base/blob/6.0.2/README.md
- https://github.com/TooTallNate/node-http-proxy-agent/blob/5.0.0/README.md
- https://www.npmjs.com/package/client-only/v/0.0.1
- https://github.com/jsdom/tr46/blob/0.0.3/package.json

## 3. Image-level findings beyond the pnpm report

### 3.1 Core and Worker contain Debian/Node operating-system components

The Core and Worker images are based on `node:22-bookworm-slim`. Build provenance records the resolved linux/amd64 base material digest:

`sha256:be979e5523c76fa4d5ca4ebd3099078f220aa47ec39c48ad5b5df9314debd6eb`

The Syft SBOMs contain Debian packages with GPL/LGPL/GFDL and other multi-license expressions. Both image SBOMs record Debian copyright files under `/usr/share/doc/*/copyright` and common license files under `/usr/share/common-licenses`. The current consolidated `THIRD_PARTY_NOTICES.txt` is generated from the pnpm workspace inventory; it is not a complete consolidated notice/source package for all OS and base-image components.

Specific unresolved image-level entries:

- `node@22.23.5`: Syft reports `NOASSERTION`. Map the exact Node distribution to its official Node.js license and bundled third-party notices; verify the corresponding files are present in the final image.
- `npm@10.9.9`: Syft identifies Artistic-2.0 and the npm dependency tree in both images. npm is not needed merely to execute the Core/Worker Node processes; test removing npm/npx/Corepack from final runtime images. If retained, include its full notice inventory.
- `libcrypt1@1:4.4.33-2`: Syft reports `NOASSERTION` for the Debian copyright file. Debian maps this binary package to source package `libxcrypt=1:4.4.33-2`; manually inspect the exact `debian/copyright` file and preserve the exact source-package mapping.
- Numerous Debian packages have GPL/LGPL or multi-license expressions. Generate a source-package inventory from the exact image digest and provide corresponding source or an approved written source-offer mechanism as applicable.

References:
- https://github.com/nodejs/node/blob/main/LICENSE
- https://packages.debian.org/bookworm/libs/libcrypt1
- https://www.debian.org/doc/manuals/debian-faq/debian-faq.en.html

### 3.2 Worker contains Docker CLI as a copied static binary

`Dockerfile.worker` copies `/usr/local/bin/docker` from `docker:28-cli`. Worker build provenance records the base material digest:

`sha256:625d9431a9f54c5a2bc90f24f0e1c3d55b1349fd857dd85035f98c2c9acbdd4d`

Syft identifies `github.com/docker/cli/cmd/docker` in the Worker SBOM with unknown version/license metadata. The current npm notice generator cannot cover this copied Go binary or its vendored dependencies.

Required: determine the exact CLI version from the built image, inspect Go build metadata, map the exact Docker CLI source revision and dependencies, include Docker's Apache-2.0 license and third-party notices, and record the source/provenance evidence.

Reference:
- https://github.com/docker/cli/blob/master/LICENSE

### 3.3 Project-owned code and product licensing

The repository's `LICENSE` explicitly says the rights holder has not selected a public license for original project material. The SBOM consequently reports project workspace packages as `NOASSERTION`/unlicensed. This is not a third-party dependency defect, but it is a release decision:

- Keep the source repository private until the rights holder chooses the intended source license.
- Before customer distribution, select and approve the proprietary product terms/EULA or another intended license.
- Do not replace the current rights statement with MIT/Apache merely to satisfy an automated scanner.
- Keep brand/trademark clearance separate; `TRADEMARK.md` already says registration and target-market clearance have not been established.

## 4. Required remediation

### P0 — must be resolved before any public image or customer distribution

1. **sharp/libvips decision:** inspect the exact npm tarball and its notice contents; compare it with the version-pinned upstream notices and the sharp maintainer's published guidance. Obtain documented legal review of the exact package and distribution model. If obligations remain, include the required license/attribution material and source/relink provisions; alternatively test removing/replacing the package and prove image functionality is unaffected. No release clearance based only on a generic internal-use review or on an unqualified interpretation of the upstream comment.
2. **Debian OS source and notices:** export the exact package list from both image digests; map binary packages to source package names/versions; preserve all relevant copyright files; prepare source archives/URLs or an approved written offer for copyleft components.
3. **Node/npm:** map Node's license and bundled third-party notices. Remove unused npm/npx/Corepack from final images if runtime tests prove they are unnecessary; otherwise include their full notices.
4. **Docker CLI:** map the exact copied CLI binary to its source version, Apache-2.0 license, and vendored third-party dependencies; add an explicit component entry to the release SBOM/notice bundle.
5. **client-only:** obtain authoritative copyright/permission notice from the package publisher/rightsholder or remove/replace only after a Next.js production compatibility test.
6. **Product distribution terms:** rights holder decides proprietary EULA/customer terms and the intended public/private release model. Keep public distribution disabled pending that decision.

### P1 — correct the npm inventory and notice generation

1. Fix `scripts/license-audit.mjs` to recognize `UNLICENSE`/equivalent names and to collect version-pinned license sections from README files or approved source overrides. Add regression tests for `UNLICENSE`, README license sections, missing copyright provenance, and nested license files.
2. Replace the generic `Permissive license accepted for private internal use` review reason. It is inaccurate for LGPL and CC-BY and does not establish public redistribution rights.
3. For all 43 `NOT_INSTALLED` records, preserve evidence that each exact package@version is absent from both Core and Worker SBOMs. Record both image digests and SBOM hashes in the review evidence; do not claim that the pnpm lock report itself proves image absence.
4. Add explicit `caniuse.com` attribution for `caniuse-lite` wherever its CC-BY data is actually distributed. If it is strictly build-only and absent from final artifacts, document that scope and keep its build provenance.
5. Add the exact `postgres@3.4.5` Unlicense text from its version-pinned upstream source.
6. Add verified notices for `agent-base@6.0.2`, `http-proxy-agent@5.0.0`, `https-proxy-agent@5.0.1`, and `tr46@0.0.3`; separate build-only dependencies from shipped image components.

### P2 — reproducibility and attack-surface reduction

1. Pin `node:22-bookworm-slim` and `docker:28-cli` base images by the exact approved digest in Dockerfiles/workflows; do not rely on mutable tags alone.
2. Evaluate a minimal final runtime image and removal of build-only tools. Compare image size, memory, health checks, app behavior, PWA asset serving, and update/rollback behavior before adoption.
3. Ensure every candidate artifact carries: image SBOMs, npm/build inventory, combined notices, source-offer manifest, base-image digests, Docker CLI provenance, and evidence hashes.

## 5. Acceptance criteria for Phase 1

Phase 1 is not complete until all of the following are true:

- The 51 review rows have precise, package-specific evidence and no generic or inaccurate permissive-license statement.
- Every package actually shipped in Core/Worker has an authoritative license/attribution notice or a documented rights-holder resolution.
- Every `NOASSERTION` in the final Core/Worker SBOM is either resolved with evidence or explicitly accepted in a signed legal review; no unexplained `NOASSERTION` remains.
- Debian OS components and Docker CLI have complete notice and source-provision records appropriate to the distribution model.
- The sharp/libvips LGPL path is either removed and proven absent, or fully documented and approved for the intended distribution.
- The exact Node/npm and Docker CLI licenses and bundled dependencies are accounted for.
- Project-owned source licensing and customer distribution terms are explicitly approved by the rights holder.
- CI separates internal candidate eligibility from public/customer release clearance.
- A new private candidate build and SBOM are generated and reviewed. No public image is pushed and no production image is replaced as part of this phase without separate approval.
- `publicRelease` remains `NOT_CLEARED` until the evidence and required legal approval are complete.

## 6. Execution guardrails

- Do not modify the currently running production image or its database during this compliance phase.
- Do not publish Core/Worker/Runtime images publicly.
- Do not change a package's declared license to a more permissive value.
- Do not fabricate copyright holders, source links, notices, or legal approvals.
- Do not turn `publicRelease` to PASS by changing a hard-coded flag or by editing review reasons.
- Any dependency removal, image-base change, or runtime optimization must pass staging functional/performance/PWA/update/rollback tests first.
- Treat legal interpretation and the final distribution model as a rights-holder/legal-counsel decision.

## 7. Evidence sources

- Private candidate run: https://github.com/xavier9802/ccvv-ailab/actions/runs/47611262493
- Private source repository: https://github.com/xavier9802/ccvv-ailab
- Core image SBOM: `core.spdx.json` in the run's `private-release-candidate` artifact.
- Worker image SBOM: `worker.spdx.json` in the run's `private-release-candidate` artifact.
- pnpm inventory and notices: `license-report.json` and `THIRD_PARTY_NOTICES.txt` in the run's `private-test-evidence` artifact.
