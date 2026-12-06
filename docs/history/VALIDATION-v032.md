# CCVV AILAB 0.3.2-alpha — Brand & Open Source Compliance

Base: Next Platform V0.3.1-alpha Self-Hosted Lite. Internal development codename and existing protocol/runtime identifiers retained. No live deployment or actual customer data operation. Previous validation is historical under docs/history and docs/validation-v031.

| Check | Result | Evidence / scope |
|---|---|---|
| Existing Node tests | 121/122 passed, 1 BLOCKED | unit.log: missing tencentcloud-sdk-nodejs-tcbr in this environment |
| Self-host | 14/14 PASS | selfhost.log; simulation, not Docker/PG runtime |
| JSON Schema | 16/16 PASS | schema.log |
| New license-tool tests | 8/8 PASS | license.log; synthetic fixtures; not legal approval |
| Installed license audit | BLOCKED, 162 lock records, 0 installed | inventory.log, gate.log, gate-exit.txt; expected exit 1 |
| Browser preview | 6/6 PASS | preview.log; transpiled real JSX/CSS, Preact, lightweight adapters, synthetic API data; not Next runtime |
| Contract consistency | 7/7 PASS | compatibility.txt, byte compare of 4 copies |
| Runtime compatibility | PASS (static byte comparison) | compatibility.txt; DB, Compose, runtime APIs and Worker implementation unchanged within compared scope |
| Full frozen install, semantic typecheck, Next build | BLOCKED/NOT_RUN | pnpm unavailable, registry DNS lookup failed; not a verified build |
| OCI/OS SBOM & license review | NOT_RUN | Docker not available; scan actual digests on external build host |
| Public licensing & trademark clearance | NOT_CLEARED | rights holder has not approved a project license; trademark search not performed |
| Server upgrade, HTTPS, DB persistence, 2GB capacity | NOT_RUN | WorkBuddy only |

The SPDX output is a lock-package inventory with NOASSERTION where not verified, not a complete runtime SBOM. Candidate CI builds without pushing. Deployment requires separate authorized private registry and actual digest; no public release is approved. UI preview uses test fixtures and is not a deployed screenshot. No new runtime dependency or protocol migration. See COMPLIANCE.md, TRADEMARK.md, docs/ui/BRAND_SYSTEM.md, docs/ui/UPGRADE.md.
