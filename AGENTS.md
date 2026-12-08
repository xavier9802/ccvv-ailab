# V0.4.0-alpha override

Read docs/NPKG2.md and docs/INSTALLER-RUNBOOK.md first. Preserve current branding, data and V1 registration. Never enable installer or public publication without actual acceptance and license review. Do not add arbitrary host commands, database admin credentials or Docker socket to Core.

# Next Platform 0.3.2-alpha — Current instructions

Self-Hosted First / Lite. Read README.md, DEVELOPMENT.md, infra/selfhost/README.md, VALIDATION.md. Earlier CloudBase-first documents under docs/history and docs/spikes are historical; do not treat them as current deployment requirements.

- Preserve actual product, existing account/catalog/release/config/audit semantics; no synthetic success data.
- Minimum target 2 vCPU / 2 GiB / 40 GB; not a measured capacity. Keep Redis, MinIO, Kubernetes and builds off target. PostgreSQL shares one instance, each future business application needs its own DB/role, never platform credentials.
- Core and gateway must never mount Docker socket. Only explicitly enabled independent privileged Worker can access it. Host-equivalent authority, trusted operator only. No third-party code, shell commands or arbitrary volume/port/entrypoint passed from package. Exact approved digest + manifest identity. No public Docker/PG API.
- Retain bounded PostgreSQL catalog JSONB migration model; row-lock mutation/audit; no long external effects in DB row transaction. Single Worker advisory lock, uncertain results NEEDS_ATTENTION; no blind replay. Managed mode default false. Stop/remove allowed for previously owned resources even if image approval revoked.
- Route by Host + segment Path/PathPrefix; preserve base path, no arbitrary upstream URL. Only trusted apps share Origin. No claim that Cookie path creates isolation.
- Change canonical schema, validator, samples, DevKit and Starter together. Manifest 1.0 additive extensions docker/postgresql; registered legacy declarations remain importable. Managed scope explicitly stateless; no database auto-provision, upgrades or rollback until implemented and verified.
- Keep secrets out of logs, builds, archives and Git. Require explicit authorization before changes to live cloud data, DNS, server firewall, credential scope, purchase or external publication. Export old catalogue read-only; import only empty destination with digest confirmation; old route claims discarded and revalidated. Preserve business data.
- Report actual tests, blockers and deployment acceptance separately. Do not call a candidate production-ready before real Docker/PG/TLS/memory checks.

- UI baseline: docs/ui/DESIGN_SYSTEM.md. Homepage consumes only public catalog projection; sample data must be explicitly marked, never invent metrics. Preserve relative /apps paths and actual backend interactions.


## CCVV AILAB / 开源合规
对外品牌固定为 CCVV AILAB；保留 next-platform 内部标识。新增依赖先核查来源、版本及许可，保留上游声明。完整安装后执行许可门禁；未通过扫描、容器审计、权属确认不得标记为公开发行。不得自动授予项目 MIT 或 Apache 许可证。

## NPAS V2.1-alpha 强制质量约束（优先于旧版描述）
- MUST Performance First：开发前定量预算，迁移先测旧系统同条件基线；生产构建、核心业务、弱网和资源压测，性能回退先修复再验收。
- MUST PWA by Default：新建及迁移用户界面默认独立可安装 PWA，按 app 子路径配置 Web Manifest 和 SW，安全离线、更新、缓存隔离、多设备验证；豁免须审批。
- 详细门禁见 docs/QUALITY_STANDARD.md。正式发布须执行 应用工程内的 `pnpm quality:check` 并人工审核真实证据；候选测试包可先构建用于验收。不得将报告结构检查视为实际性能/PWA 测试通过。


## CCVV AILAB V0.7.0 App Builder
- Default application delivery is App ZIP 1.0 for admin-reviewed, stateless Next.js standalone apps. Read `docs/APP-ZIP-1.0.md` and `apps/platform-web/public/developer/app-zip-guide.md`.
- ZIP is unsigned and is admitted only by authenticated administrator upload plus explicit trust acknowledgement. Do not describe it as publisher-signed or use it for marketplace distribution.
- Database, persistent storage, migrations and publisher-delegated capabilities remain on signed NPKG3. Keep the approved runtime digest, PWA path isolation, resource caps and existing container hardening.
- Build outside production on disposable Linux AMD64 / Node.js 22; never place production secrets or signing keys in a build job. Run the actual tests, inspect the final ZIP and report exact SHA-256 and acceptance gaps.
- Preserve OTA platform signing and its trust chain. Ordinary ZIP app import does not change platform self-update verification.
