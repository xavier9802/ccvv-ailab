# CCVV AILAB

**面向 Next.js 的轻量级应用管理与运行平台**

![Version](https://img.shields.io/badge/version-V0.8.0-2563eb) ![Runtime](https://img.shields.io/badge/runtime-Node.js%2022-43853d) ![Delivery](https://img.shields.io/badge/app%20delivery-Plugin%20ZIP%202.0-64748b)

CCVV AILAB 将独立开发的 Next.js 应用集中到统一门户与管理后台，提供标准应用包、受控运行环境、应用生命周期管理及平台升级能力。面向个人开发者、团队和 AI Coding Agent，支持自托管部署。

**当前版本：V0.8.0（Plugin ZIP 2.0 · 极简插件化交付）。** 开发者或 AI Agent 可在 macOS / Windows / Linux 上使用 `ailab init` / `ailab pack` 一键生成并打包标准 Next.js 插件 ZIP（仅需 `ailab.json` 3–4 个业务字段，无需签名、无需手填 `runtimeDigest`、PWA/SBOM 按需可选），管理员在后台预览权限并确认后即可一键部署（支持通过宿主机策略开关开启免签名有状态数据库/持久存储能力）。同时完全向后兼容 App ZIP 1.0、签名 NPKG2/NPKG3 与平台 Direct Deploy / OTA 信任链。

[专业开发规范 V0.8.0](docs/APP-DEVELOPMENT-STANDARD-V0.8.0.md) · [Plugin ZIP 2.0 契约](docs/PLUGIN-ZIP-2.0.md) · [AI Agent Skill](.agents/skills/ailab-app-builder/SKILL.md) · [快速开发指南](apps/platform-web/public/developer/app-zip-guide.md) · [平台部署中心](infra/deployment-center/README.md)

## 核心能力

| 模块 | V0.8.0+ 核心能力 |
| --- | --- |
| 应用门户与后台 | 统一门户入口、账号权限、统一「应用管理」（整合插件安装、启停、更新、回滚与外部登记） |
| Plugin ZIP 2.0 | 极简 `ailab.json`（可选 `adminPath`、`config`、`capabilities`），自动绑定宿主机运行时，支持 macOS/Windows/Linux 一键打包（同时兼容 App ZIP 1.0 与 NPKG2/3） |
| Native Runtime | Node.js 22 / Linux AMD64，独立容器、固定子路径、资源限制、`/api/health` + `/api/ready` 身份探针 |
| 服务端加密配置 | 声明配置变量，管理员通过自动启用的浏览器端加密通道提交配置值（支持轮换） |
| 有状态插件 | 支持独立 PostgreSQL 数据库自动建库、目录级持久化存储 `/data`、快照备份与带库安全卸载 |
| 平台一键更新 | GitHub Tag 自动构建不可变 GHCR 镜像 + GitHub Release（`ailab-release.json`），支持后台一键升级/回滚（零插件重启、失败自动回滚） |
| AI 辅助开发 | 权威 V0.8.0 开发规范、App Builder Skill、跨平台 `ailab` CLI 与 Runtime SDK |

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
| **Plugin ZIP 2.0 (`ailab.json`)** | **默认推荐**：无状态与有状态 Next.js 插件（支持独立数据库、`/data`、`adminPath`） | 管理员审核上传 + 宿主机隔离策略授权 |
| App ZIP 1.0 | 历史兼容无状态包 | 管理员审核上传 |
| NPKG3 / NPKG2 | 公开应用市场与历史签名发行包 | 独立发行者 Ed25519 签名 |
| GitHub Release + GHCR | AILAB 平台自身一键更新与回滚 | 固定仓库 + 不可变 `@sha256` 镜像摘要 |

应用插件 ZIP 与平台自身更新链路完全隔离。管理员自托管直装支持策略开启的免签名有状态能力（通过 `sudo bash infra/selfhost/scripts/enable-plugin-mode.sh --approve` 一键初始化）；公开应用市场仍要求签名 NPKG3。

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

- **平台一键更新（推荐）**：推送 `vX.Y.Z` Git Tag 自动构建不可变 GHCR 镜像并发布 GitHub Release（[release-images.yml](.github/workflows/release-images.yml)）。宿主机首次执行 `sudo bash infra/selfhost/scripts/enable-updater.sh --approve` 后，即可在管理后台「系统更新」或通过 `sudo bash infra/selfhost/scripts/upgrade-platform.sh --latest` 一键升级与回滚（不重启业务插件容器）。
- **新环境与插件模式**：按 [Self-hosted 部署手册](infra/selfhost/README.md) 完成基础部署后，执行 `sudo bash infra/selfhost/scripts/enable-plugin-mode.sh --approve` 一键开启免签名有状态插件模式。
- **故障恢复与历史归档**：参见 [Updater 手册](infra/updater/README.md)、[安装器 Runbook](docs/INSTALLER-RUNBOOK.md) 与 [历史文档归档](docs/archive/README.md)（含 [V0.7.0 验收记录](docs/archive/V0.7.0-ACCEPTANCE.md)）。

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
