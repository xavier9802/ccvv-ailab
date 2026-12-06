# 0.3.1-alpha — UI refresh validation

Base: user-specified V0.3.0-alpha Self-Hosted Lite archive. Product UI patch only; no live server or CloudBase access. Previous V0.3.0 evidence in docs/validation-v030 is historical.

| Check | Result | Scope |
|---|---|---|
| Existing + new Node tests | 121/122 passed, 1 BLOCKED | Historical SDK test missing tencentcloud-sdk-nodejs-tcbr; 4 new public-directory tests passed. |
| Self-host tests | 14/14 PASS | Existing simulated Docker/SQL safety and routing tests. |
| Schema | 16/16 PASS | No schema changes. |
| TypeScript syntax transpile | 20 files PASS | Syntax only, not semantic typecheck. |
| UI dependency lock | static PASS | Added four upstream pinned dependencies and lock snapshots, frozen install not executed. |
| Tailwind CSS generation | PASS with local 4.1.10 | CI regenerates using locked 4.1.7. |
| Desktop/mobile/admin preview | 6 checks PASS in isolated browser harness | Actual transpiled components + Preact and hook/class stubs, synthetic API fixtures. Not real Next.js runtime. |
| Full pnpm frozen install / typecheck / Next build | BLOCKED | npm registry DNS unavailable here. |
| Real deployment / PostgreSQL / Docker / TLS / 2GB acceptance | NOT_RUN | WorkBuddy deployment/acceptance. |

Logs: docs/validation-v031. UI screenshots use synthetic fixtures for visual inspection only, not production data. No changes to DB schema, route or Worker effect logic; no autonomous deployment enablement. Follow docs/ui/UPGRADE.md for existing installations. Retain prior core digest for rollback.
