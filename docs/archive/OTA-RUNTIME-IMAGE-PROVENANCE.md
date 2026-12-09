# Runtime image provenance — release 0.5.0 remediation

Scope: linux/amd64 only. Pin exactly the base manifests and binary hashes observed in private candidate run 47838527976, artifact 16067243221. No new paid service. The candidate has NOT passed image licensing or platform acceptance.

| Binary | Image manifest digest | SHA256 of installed file | Review state |
|---|---|---|---|
| Node.js 22.23.5 | node:22-bookworm-slim@sha256:be979e5523c76fa4d5ca4ebd3099078f220aa47ec39c48ad5b5df9314debd6eb | 2f822d544601dfff107f57d945b649d15c5bf6302595735a6bd9cdc7ee9669bd | Exact upstream LICENSE retained; build checks version and binary hash |
| Docker CLI 28.5.2 | docker:28-cli@sha256:625d9431a9f54c5a2bc90f24f0e1c3d55b1349fd857dd85035f98c2c9acbdd4d | 6820392e4066adec6915f5e70bba0d287242dd13cae80f401d9a9eaa6361f3c9 | Pinned-image CI confirmed version/build and binary hash; exact upstream LICENSE and NOTICE retained; bundled dependency obligations still require review |

Node upstream source: https://github.com/nodejs/node/blob/60553651579ec33ca1aef9e1eedab2c3855f1f7e/LICENSE (v22.23.5 tag resolves to this commit). Full upstream notice retained in licenses/Node-v22.23.5-LICENSE.txt. Do not replace the combined license with a bare MIT assertion.

Docker CLI upstream source: https://github.com/docker/cli/tree/ecc694264de6b34e4b59d16245603382f22fa813 (v28.5.2 tag resolves to this commit). LICENSE and NOTICE are retained in licenses/Docker-CLI-v28.5.2-LICENSE.txt and licenses/Docker-CLI-v28.5.2-NOTICE.txt. Private CI run 47852737198, job 146745443075, confirmed Node v22.23.5 and Docker version 28.5.2 build ecc6942 with both installed binary hashes OK. These checks establish the pinned binary identities, not full distribution-license clearance.

The prior SBOM had three unresolved core records and eight worker records: six first-party manifest occurrences, two Node binary occurrences, one Docker CLI binary, and two OCI document roots. The root is an aggregate image, not a third-party package with a single license. First-party private UNLICENSED metadata is not a public grant. Both cases require explicit evidence and consistent source/controller validation, not a blanket exception. Preserve all Debian copyright files, review package-specific obligations and do not expose private product images publicly.

Do not create a protected stable release intent until all exact-candidate release gates and platform-level evidence are complete. The existing license gate remains fail-closed.
