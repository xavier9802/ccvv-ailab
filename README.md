# CCVV AILAB V0.4.0-alpha — Lightweight Application Installer

**Candidate; installer defaults OFF.** Start with [installer runbook](docs/INSTALLER-RUNBOOK.md), [NPKG V2](docs/NPKG2.md), and [actual validation](VALIDATION.md). Existing V0.3.2 deployment and V1 descriptor protocol preserved. AILAB common runtime image is pinned and preloaded once; signed static/native packages contain only production files, no image. No automatic DB provisioning or update/rollback yet. Older instructions below are retained for historical/manual registration use.

# CCVV AILAB · Next Platform Core · 0.3.2-alpha

对外品牌 CCVV AILAB；Next Platform 为内部开发代号。当前新增开源合规门禁，原有运行协议保持兼容。参见 COMPLIANCE.md 和 TRADEMARK.md。

# Next Platform 0.3.2-alpha — Self-Hosted Lite

统一应用门户、管理后台与单域名应用分发。由 V0.2.0-alpha 原工程迁移，默认生产目标为 Linux / Docker Compose / PostgreSQL / Traefik。保留 CloudBase 历史适配器和测试，不再作为默认生产依赖。

**本版为可部署工程候选版。** 本地专项和原有业务测试见 VALIDATION.md；尚未在实际服务器执行完整构建、容器部署、PostgreSQL 真事务、TLS 或 2GB 压测。不要跳过实机验收。

## UI 更新
新版首页采用 CCVV AILAB 深墨绿与薄荷绿 shadcn/ui 设计语言与独立首页组件，保留真实应用目录。现有部署只需更新 Core 镜像，参见 `docs/ui/UPGRADE.md`；详细视觉规范见 `docs/ui/DESIGN_SYSTEM.md`。

## 开始
1. 阅读 `infra/selfhost/README.md`（WorkBuddy 部署操作手册）。
2. 在外部 CI 构建 core、worker、notes 镜像，使用不可变 digest。`.github/workflows/selfhost-images.yml` 是手动触发的候选镜像构建流水线，默认不推送任何镜像。完成许可及容器审查、取得权利人批准后由运维在授权的私有仓库发布实际 digest；也可在另一台构建机生成镜像。不要在 2GB 服务器构建。
3. 将源码部署目录及发布产物送至授权服务器，执行 `python3 infra/selfhost/scripts/configure.py`，再执行 `bash infra/selfhost/scripts/install.sh`。
4. 若迁移旧账号、应用和审计，先导出、验证及导入，参照 `infra/selfhost/MIGRATION.md`。新环境也可空库启动。
5. 只有通过安全验收后才启用 optional managed Worker；默认关闭。管理后台「部署任务」可请求受控的 install/start/stop/uninstall，具体限制参照部署手册。

## 本地开发
根 `package.json` 与 `pnpm-lock.yaml` 使用 Node 22.16+、pnpm 10.11.0。`pnpm install --frozen-lockfile`；`pnpm typecheck`；`pnpm test:local`；`pnpm test:selfhost`；`pnpm test:schema`（Python jsonschema）。本地文件存储仅在非生产可用，参考 `infra/cloudbase/env.example` 的本地段。生产不会 fallback 到本地文件。

## 三个接入模式
- registered：手工部署的本地应用或远端应用；仅管理入口、声明、版本及配置。可手工确认 Traefik 路由。隐藏与解绑不代表停止远端服务。
- managed（可选）：明确批准的可信、自有、无状态 OCI 镜像，单实例、固定 3000 端口、路径构建。安装、启动、停用、卸载通过 Worker；未支持数据库自动分配、配置注入、升级与回滚。失败或中断须对账。
- static（可选）：一个共享 Nginx 服务托管已构建的可信静态站点，运维手动布置目录和路由，再登记至平台。无自动静态包上传执行。

所有主域名路径应用均同源，不能将它当作第三方应用的浏览器安全隔离机制。

## 工程目录
- apps/platform-web：原有产品门户、后台、认证、目录 API；新增 PostgreSQL Repository、readiness、部署任务 UI。
- apps/notes：无状态浏览器笔记样板，支持 `/apps/notes` 构建；真实镜像引用由发布流程生成。
- packages/contracts：唯一 Manifest 与 .npkg 契约。
- services/selfhost-worker：独立 Docker 操作、Traefik 文件路由、任务对账及迁移。
- services/deployment-worker、packages/providers：历史 CloudBase / 本地验证模块，Self-Hosted 默认不启动。
- infra/selfhost：Compose 初始化脚本、数据库初始化、网关和静态模板、备份及部署文档。

上游 Next.js SaaS Starter 参考基线为 nextjs/saas-starter `6e33e58b1e553a41fe22e6b941a7229a002de361`；本平台并非该开源工程的完整 Fork。新增加的 Postgres.js 3.4.5 锁定版本及完整性值源自该提交的锁文件。完整安装及构建仍须在 CI 验证。

## V5 target integration candidate
See [V5 integration scope](docs/V5-INTEGRATION.md). Not a complete V5.0 or production release.

## V5 Blue Orbit · Update Engine

This candidate adds a disabled-by-default host Update Agent, Blue Orbit System Update Center, signed releases, backups, controlled additive migrations, runtime history and program rollback. Read `infra/updater/README.md`, `docs/UPDATE-ENGINE.md`, and the package-level update validation before using it. Existing database/route/application data must be preserved. A one-time reviewed host setup and an approved HTTPS feed + OCI registry are required. Full offline image archive import, arbitrary DB migrations and updater self-upgrade are not provided.
