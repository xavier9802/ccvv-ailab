# CCVV AILAB

**面向 Next.js 的轻量级应用管理与运行平台**

![Version](https://img.shields.io/badge/version-V0.8.0-2563eb) ![Runtime](https://img.shields.io/badge/runtime-Node.js%2022-43853d) ![Delivery](https://img.shields.io/badge/app%20delivery-Plugin%20ZIP%202.0-64748b)

CCVV AILAB 将独立开发的 Next.js 应用集中到统一门户与管理后台，提供标准应用包、受控运行环境、应用生命周期管理及平台升级能力。面向个人开发者、团队和 AI Coding Agent，支持自托管部署。

**当前版本：V0.8.0（Plugin ZIP 2.0 · 极简插件化交付）。** 开发者或 AI Agent 可在 macOS / Windows / Linux 上使用 `ailab init` / `ailab pack` 一键生成并打包标准 Next.js 插件 ZIP（仅需 `ailab.json` 3–4 个业务字段，无需签名、无需手填 `runtimeDigest`、PWA/SBOM 按需可选），管理员在后台预览权限并确认后即可一键部署（支持通过宿主机策略开关开启免签名有状态数据库/持久存储能力）。同时完全向后兼容 App ZIP 1.0、签名 NPKG2/NPKG3 与平台 Direct Deploy / OTA 信任链。

[专业开发规范 V0.8.0](docs/APP-DEVELOPMENT-STANDARD-V0.8.0.md) · [Plugin ZIP 2.0 契约](docs/PLUGIN-ZIP-2.0.md) · [AI Agent Skill](.agents/skills/ailab-app-builder/SKILL.md) · [快速开发指南](apps/platform-web/public/developer/app-zip-guide.md) · [平台部署中心](infra/deployment-center/README.md)

## 核心能力

| 模块 | V0.7.0 能力 |
| --- | --- |
| 应用门户 | 统一入口、目录、账号与管理后台 |
| App ZIP / Plugin ZIP | **V0.8.0 Plugin ZIP 2.0**：极简 `ailab.json`，自动绑定宿主机运行时，支持 macOS/Windows/Linux 一键打包，可选 PWA/SBOM，并支持策略授权的有状态插件（同时兼容 App ZIP 1.0） |
| Native Runtime | Node.js 22 / Linux AMD64，独立容器、固定子路径、资源限制、健康检查 |
| 应用生命周期 | 安装、启动、停止、更新、上一版本回滚及卸载，按包类型和已批准能力执行 |
| PWA | 应用级 Manifest、Service Worker 与路径范围约束 |
| 服务端配置 | 声明配置变量，管理员通过加密入口提交配置值 |
| 有状态应用 | 经批准的签名 NPKG3 支持独立 PostgreSQL、持久化存储及受限迁移 |
| 部署中心 | Direct Deploy 来源证明、精确基线校验、备份、镜像切换、健康检查与回滚 |
| AI 辅助开发 | 专业开发规范、App Builder Skill、Native Builder、Runtime SDK、ZIP CLI |

## 应用开发 · ZIP First

```mermaid
flowchart LR
  A["自然语言需求 / 专业开发"] --> B["Next.js 开发与测试"]
  B --> C["外部构建"]
  C --> D["标准 App ZIP"]
  D --> E["管理员审核上传"]
  E --> F["隔离运行与健康检查"]
```

普通无状态应用不需要 GitHub 签名控制仓、发行者私钥或专用发行 Token。开发者或 Agent 在外部完成开发和构建，管理员在 AILAB 应用安装与发行中心上传 ZIP。

| 交付格式 | 用途 | 信任方式 |
| --- | --- | --- |
| App ZIP 1.0 | 默认无状态 Next.js 应用 | 管理员审核上传 |
| NPKG3 | 有状态应用、发行者能力授权 | 独立发行者签名及服务器策略 |
| NPKG2 | 历史应用兼容 | 原有签名校验 |
| Direct Deploy / OTA | AILAB 平台自身更新 | 构建来源证明或签名 Feed |

应用 ZIP 与平台部署 ZIP 不可混用。ZIP 导入不代表第三方发行者认证或代码安全认证；共享 Origin 仅适合可信应用。数据库、持久化文件、迁移等仍需获批的签名 NPKG3。

### 开发者资源

| 资源 | 说明 |
| --- | --- |
| [专业开发规范 V0.8.0](docs/APP-DEVELOPMENT-STANDARD-V0.8.0.md) | 权威应用/插件开发规范（`ailab.json`、配置、有状态、跨平台打包、安全与验收） |
| [App Builder Skill](.agents/skills/ailab-app-builder/SKILL.md) | V0.8.0 AI Coding Agent 专用 Skill（Codex / Claude Code / Antigravity / Cursor / WorkBuddy） |
| [Plugin ZIP 2.0 快速指南](apps/platform-web/public/developer/app-zip-guide.md) | 三步上手与跨平台 `ailab init/pack` 打包路径 |
| [Plugin ZIP 2.0 包契约](docs/PLUGIN-ZIP-2.0.md) | `ailab.json` 规范化、自动运行时绑定、有状态权限与安全校验 |
| [极简 `ailab.json` 示例](apps/platform-web/public/developer/ailab.example.json) | 标准插件声明示例（含配置项与能力声明） |
| [Native Builder 3.0 与签名 NPKG3](apps/platform-web/public/developer/native-builder-guide.md) | 高级外部构建与公开应用市场签名路线 |
| [Runtime SDK](sdk/native/README.md) | 运行身份、健康接口及经授权能力 |
| [质量规范](docs/QUALITY_STANDARD.md) / [AGENTS.md](AGENTS.md) | Performance First、PWA by Default、Agent 工程约束 |

### 极简插件开发（三步上线）

```sh
# 1. 初始化标准插件项目（可选 --with-storage / --with-db / --with-pwa）
node scripts/ailab.mjs init my-tool --name "我的工具"

# 2. 本地开发并一键打包（macOS / Windows / Linux 通用；含原生模块加 --docker）
node scripts/ailab.mjs pack ./my-tool

# 3. 校验插件包后，在 AILAB 后台直接上传安装
node scripts/ailab.mjs inspect ./my-tool/dist/my-tool-1.0.0.zip

# 宿主机首次一键开启 V0.8.0 免签名有状态插件模式（含数据库自动建库与目录级持久存储）
sudo bash infra/selfhost/scripts/enable-plugin-mode.sh --approve
```

兼容旧版 App ZIP 1.0（`scripts/native-builder.mjs` + `scripts/app-zip.mjs`）和签名 NPKG3 路线，详见 [快速开发指南](apps/platform-web/public/developer/app-zip-guide.md) 与 [ailab.example.json](apps/platform-web/public/developer/ailab.example.json)。

## 平台部署与升级

默认生产目标：Linux / Docker Compose / PostgreSQL / Traefik。Core、Installer Worker 与宿主 Updater 职责分离，应用构建在生产环境之外执行。CloudBase 适配器作为历史模块保留，不再是默认生产依赖。

- **已部署环境**：使用 [Deployment Center](infra/deployment-center/README.md) 检测版本或导入正式 ailab-deploy ZIP，通过预检后确认部署。包内包含 deployment.json 与 GitHub Attestation，按不可变摘要拉取镜像。
- **新环境**：按 [Self-hosted 部署手册](infra/selfhost/README.md) 配置。安装器默认关闭，必须完成备份、HTTPS、运行时及信任策略验收后启用。
- **故障恢复**：参见 [Updater 手册](infra/updater/README.md) 与 [安装器 Runbook](docs/INSTALLER-RUNBOOK.md)。保留数据库、配置、应用及 OTA 信任链；WorkBuddy 仅在首次初始化或需要服务器运维时介入。

[V0.7.0 正式 Direct Deploy 构建](https://github.com/xavier9802/ccvv-ailab/actions/runs/48079101938) · [验收清单](docs/V0.7.0-ACCEPTANCE.md)

本次发行绑定 V0.6.0 的实际 Core/Worker 不可变镜像。后续发行须绑定最新确认的生产基线，不以 Feed 发布版本代替。此次通过 Direct Deploy 交付，不宣称 OTA Feed 已更新至 V0.7.0。

## 本地开发

根工程要求 Node.js >=22.16.0 且低于 23，pnpm 10.11.0。

```sh
corepack enable
pnpm install --frozen-lockfile
pnpm dev
pnpm typecheck
pnpm test:local
pnpm test:selfhost
pnpm test:installer
pnpm test:app-zip
pnpm test:license
pnpm license:check
```

Schema、平台发行、Updater 与完整运行测试见 package.json 和 CI 工作流。Python jsonschema 用于 schema 测试。本地文件存储仅用于非生产；生产不回退至本地文件。CI fixture 和生产应用验收须分别记录。

## 工程目录

```text
apps/platform-web/        门户、后台、认证与应用接口
apps/notes/               应用样板
packages/contracts/       Manifest、App ZIP、NPKG 契约
sdk/native/               Native Runtime SDK
scripts/                  构建、打包、发行工具
services/selfhost-worker/ 隔离安装与生命周期操作
infra/selfhost/           自托管部署
infra/deployment-center/  独立部署中心
infra/updater/            宿主更新与恢复
docs/                     版本化规范
.agents/skills/            Agent 开发 Skill
```

## 许可与品牌

CCVV AILAB 为对外品牌，Next Platform 为内部开发代号。项目并非 Vercel / Next.js 官方产品，也非 nextjs/saas-starter 的完整 Fork。上游参考基线为 nextjs/saas-starter 提交 6e33e58b1e553a41fe22e6b941a7229a002de361；第三方归属以原始许可与 NOTICE 为准。

原创部分尚未选定或批准公开许可；仓库可访问不等于开源授权。请阅读 [LICENSE](LICENSE)、[NOTICE](NOTICE)、[THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md)、[COMPLIANCE.md](COMPLIANCE.md) 和 [TRADEMARK.md)。对外分发需权利人批准及真实依赖、镜像、素材权利审核。

历史版本介绍可在 Git 提交记录及相应版本文档查阅。当前开发以 V0.8.0 代码、[专业开发规范 V0.8.0](docs/APP-DEVELOPMENT-STANDARD-V0.8.0.md) 与 [Plugin ZIP 2.0 契约](docs/PLUGIN-ZIP-2.0.md) 为准。
