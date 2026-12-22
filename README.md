# OpenInfinite

**AI Native Application Platform · 面向轻量静态 AI 与 Next.js 全栈应用的自托管应用平台（CCVV 出品）**

![Version](https://img.shields.io/badge/version-V1.2.1-2563eb) ![Runtime](https://img.shields.io/badge/runtime-Node.js%2022%20%2B%20Static%200MB-43853d) ![Delivery](https://img.shields.io/badge/app%20delivery-Plugin%20ZIP%202.0-64748b)

OpenInfinite 将独立开发的 Next.js 全栈应用与零内存静态 AI 应用集中到统一门户、独立应用中心与管理后台，提供标准插件包、受控运行环境、统一 AI 网关、轻 BaaS（身份/轻数据/轻文件）、统一身份认证、新服务器一键装机及 SLSA 验签在线更新能力。面向个人开发者、团队与 AI Coding Agent，支持自托管部署。

**当前源码版本：V1.2.1 · Plugin ZIP 2.0（ABI 1.0.x / 1.2.x）。** 为保证老节点平滑升级与现有工具链兼容，代码仓库、GHCR 镜像与 CLI 保留历史工程名 `ccvv-ailab` / `ailab`。借鉴 Discuz! 插件开发体验：开发者在自己的环境中开发、构建并打包 Next.js 全栈插件或零内存静态 AI 插件，管理员在后台上传 ZIP（或通过内置远程 MCP `/api/mcp` / `ailab deploy` 一键直发上线）。

[新服务器一键部署](infra/selfhost/README.md) · [专业开发规范](docs/APP-DEVELOPMENT-STANDARD-V0.8.0.md) · [Plugin ZIP 2.0 契约](docs/PLUGIN-ZIP-2.0.md) · [快速开发指南](apps/platform-web/public/developer/app-zip-guide.md) · [App Builder Skill](.agents/skills/ailab-app-builder/SKILL.md) · [开发者入口](apps/platform-web/public/developer/guide.md) · [更新日志](CHANGELOG.md)

## V1.2.1 更新内容

- **内置远程 Streamable HTTP MCP（`/api/mcp`）—— 零本地路径、配一次管全部**：OpenInfinite Core 原生暴露标准 MCP Streamable HTTP 端点，无需 clone 仓库或修改本地脚本路径；内置 `openinfinite_deploy_static` 支持 AI Agent 一句话新建/更新零内存静态 AI 插件（服务端自动打包 Plugin ZIP 2.0、升级自动递增 Patch 版本号、默认按登录门禁上线），同时提供 `openinfinite_list_apps`、`openinfinite_status`、`openinfinite_logs` 与 `openinfinite_sdk_guide`。
- **后台「MCP 与开发」一键接入与多层安全护栏**：支持签发细粒度限权平台 Agent 密钥（`oi_mcp_*`，仅存 SHA-256 摘要，可选静态直发/AI 网关/轻存储/只读日志/容器升级权限与应用白名单）、一键生成纯本地写入命令自动配置 Antigravity / Cursor / Claude Code（无远程脚本下载）、紧急一键全局熔断开关（`mcpDisabled`）、`/api/mcp` 严格禁 Cookie 防 CSRF、`/api/mcp/keys` 强校验管理员会话 + `Origin` + `Referer:/admin` 防同域插件越权，以及宿主机限流与防覆盖容器应用护栏。

## V1.2.0 更新内容

- **零内存轻量 AI 插件（`runtime: "static"` + `spa: true`）**：Plugin ZIP 2.0 新增静态/SPA 运行时，由平台共享 `installer-static` Nginx 直接托管，**单个应用增量常驻内存为 0 MiB**（不占 2C2G 容器内存预算）；声明 `spa: true` 时由 Traefik 自动生成双层无刷新回退路由，老宿主机一键升级后免改 `nginx.conf` 即刻生效。
- **同域浏览器 AI 网关（`/api/ai/browser/v1/*`）**：静态与前端插件声明 `capabilities.ai: true` 后，通过同域登录会话（`np_session` + `Origin` 校验 + `X-OpenInfinite-App` 权限校验）直接调用统一模型别名、主备降级与 SSE 流式对话，真实上游 API Key 永不进入前端。
- **OpenInfinite 轻 BaaS 4 件套（`/api/app-sdk/*` + `/sdk/openinfinite.js`）**：为静态与全栈插件内置统一身份（`/api/app-sdk/me`）、按 `(appId, userId)` 强隔离的云端轻文档库（`/api/app-sdk/data`）与沙箱轻文件存储（`/api/app-sdk/files`，强制 `CSP: sandbox` + `nosniff`），搭配零依赖 `/sdk/openinfinite.js` 与 `ailab init --static --with-ai --with-data --with-files` 脚手架。
- **Agent 闭环部署 MCP（`scripts/openinfinite-mcp.mjs`）与单应用只读观测 API**：为单应用限权发布令牌（`ailab_dep_*`）补齐严格单应用隔离的实时状态、HTTP 健康/就绪探针（`probe`）与脱敏容器日志（`diagnostics`），同时阻止令牌静默扩权（`DEPLOY_TOKEN_CAPABILITY_ESCALATION_BLOCKED`）；内置零依赖标准 stdio MCP Server（暴露 `init / pack / verify / deploy / status / logs` 6 个闭环工具）与 CLI `ailab status` / `ailab logs`，管理后台一键生成 Cursor / Claude Code / Antigravity MCP 配置片段。

## V1.1.0 / V1.1.1 / V1.1.2 更新内容

- **独立加密密钥环与 AI 网关韧性（V1.1.2）**：引入 `NP_DATA_ENCRYPTION_KEY`（与登录会话密钥解耦）和 `v2:<kid>` 密钥指纹密文，支持零停机一键重加密迁移、启动密文健康检查与备用服务商自动故障切换。
- **2C2G 无上限应用数、软超卖内存治理与登录门禁（V1.1.0 / V1.1.1）**：取消默认容器数量硬上限，改由 `MemAvailable` 硬红线 + 软超卖上限 + `--oom-score-adj 300` + V8 堆限制与冷备安装治理；新增应用级登录门禁（`public / authenticated / granted / admin`）与零闪烁 `/admin` SSR 鉴权。

## V1.0.4 更新内容

- **正式对外发布名调整为 OpenInfinite**：门户、页面元数据、管理控制台、统一 SSO 登录页及 GitHub Release 标题统一启用 **OpenInfinite**（CCVV 出品）；底层仓库、镜像地址、更新清单 `product` 字段与 `1.0.x` 插件协议保持 100% 向后兼容。
- **全新 OpenInfinite 门户页（`/`）与独立应用中心（`/applications`）**：完整适配 `OpenInfinite-Website-V1.1` 极简工程视觉体系（CCVV 横式矢量标志、等轴测系统结构图、6 项核心能力矩阵、5 步交互式 Agent 工作流终端、分层架构图与自托管一键安装命令），并在 `/applications` 路由接入实时 `/api/platform` 公开应用目录（支持卡片/列表双视图、实时检索、分类筛选、路径复制与图标兜底），与 `/admin` 控制台样式完全隔离且兼容现有宿主机 Traefik 路由规则。

## V1.0.1 / V1.0.2 / V1.0.3 更新内容

- **新服务器两行命令一键部署（`ailab-host.sh init`）**：统一 `preflight` / 幂等 `init` / 增强 `doctor` / `backup` 宿主入口，自动识别 `2C2G / 4C8G / 8C16G` 规格档位，通过 [resolve-release.py](infra/selfhost/scripts/resolve-release.py) 复用 `agent.py` 校验 GitHub Release SLSA 来源证明并自动拉取 `Core / Worker / Runtime` 不可变摘要，彻底告别手填镜像摘要；支持交互向导与非交互 `--password-file` 自动化部署，中断后修正网络/DNS 可直接重跑续装且绝不覆盖已有 `.env`。
- **固定底座 Runtime 自动发版且跨版本零磁盘膨胀**：[Dockerfile.runtime](Dockerfile.runtime) 锁定 Node.js 22 审核底座摘要，[release-images.yml](.github/workflows/release-images.yml) 每次发版先检查 GHCR 指纹，底座未变时直接复用同一 `ghcr.io/xavier9802/ailab-node22-v1@sha256:...` 摘要写入 `ailab-release.json`（format 2），新机开箱即可直装动态插件，老机日常升级零额外 Runtime 磁盘占用且永不触发 `runtimeHistory` 上限。
- **宿主机规格档位透传与 V1.0.2 热修**：[compose.yaml](compose.yaml) 补齐 `NP_HOST_PROFILE` 透传至 `core` 与 `installer` 容器；V1.0.2 移除 `installer-panel.tsx` 中 5 处误嵌套的 `useEffect`（修复升级 V1.0.x 后点击「应用管理」崩溃问题）并补充全量 TSX 静态防回归检测。

## V1.0.0 更新内容

- **统一 AI 大模型网关（`capabilities.ai: true`）**：后台配置一次 OpenAI 兼容大模型服务商（API Key 使用 AES-256-GCM 加密存储），支持 `default` / `fast` / `strong` / `embedding` 场景别名路由、主备自动降级、SSE 流式透传、分应用每日预算熔断与用量统计；插件容器只读挂载 `/run/ailab-ai/client.json`（`AILAB_AI_FILE`），真实上游 API Key 永不进插件容器。
- **统一身份认证接入微信登录（`capabilities.auth: true` 自动继承）**：同时支持微信公众号网页授权（微信内一键登录）与微信开放平台 PC 扫码登录，支持 UnionID 自动合并账号、`MP_verify_*.txt` 域名校验文件后台一键托管、首次自动注册及按应用自动开通 `member` 权限（`manager` 仍严格人工授权）。
- **宿主机规格档位、实时水位与免重启调配额**：支持 `NP_HOST_PROFILE`（`lite-2c2g` / `standard-4c8g` / `pro-8c16g`），工作台实时展示运行配额与宿主机可用内存/磁盘水位，管理抽屉支持免重启在线调整单应用内存与 CPU 上限。
- **网关自动压缩、审计分页、门户可见范围与市场查更新**：Traefik 路由自动开启 `compress` 中间件（兼容旧路由平滑升级）；操作审计支持关键词/动作筛选与分页；门户应用支持「公开 / 仅登录可见 / 仅管理员」可见范围；团队插件市场支持一键检测全部更新。
- **CLI 与运维闭环**：新增 `ailab init --full`、`ailab verify <zip>`（本地 standalone 探针自检）、单应用限权发布令牌 + `ailab deploy` 一键推送升级，以及统一宿主机脚本 `infra/selfhost/scripts/ailab-host.sh`。

## V0.9.0 / V0.9.1 / V0.9.2 更新内容

- **统一应用管理抽屉**：列表行统一对齐「访问应用」「应用后台」「管理」；右侧 4 标签抽屉集成启停、升级回滚、只读脱敏实时容器日志与 CPU/内存统计、非敏感配置回显与保留原密钥的增量轮换、快照备份与恢复。
- **后台入口与门户自定义图标**：`ailab pack` 自动探测 `/manage` 或 `/admin` 写入 `adminPath` 并支持后台手工覆写；支持自定义 `icon` 与全新应用中心优先门户首页。
- **卸载保留数据治理**：有状态插件卸载后安全保留独立库与 `/data` 目录，支持重装复用（原子轮换密码）或输入完整 `appId` 二次确认销毁。
- **一键统一 SSO（`capabilities.auth: true`）**：自动创建/复用 OAuth2+PKCE 机密客户端并只读挂载至 `/run/ailab-auth/client.json`，支持 `ailab init --with-auth` 脚手架。
- **团队插件源市场**：支持 Plugin ZIP 2.0（`format: 2`，`ailab release-manifest`）团队 GitHub Release 审核上架与在线升级。
- **V0.9.1 稳定性修复**：全链路使用递归规范化 `canonicalEqual()` 免疫 PostgreSQL `JSONB` 嵌套键序重排导致的 `ARCHIVE_SPEC_MISMATCH` / `INSTALLER_SPEC_MISMATCH`，并修复宿主机更新代理跟随 GitHub Release 302 跳转携带旧 `Host` 头问题。

## V0.8.6 更新内容

- GitHub Release 更新通道新增宿主 SLSA Build Provenance 强制验证：固定仓库 ID、工作流、提交、来源 ref 及不可变镜像摘要；在线与离线包均须验签，执行更新前复验。
- 保留部署中心 Direct Deploy 与签名 OTA；新通道需先按宿主手册完成 gh、本地信任根、更新代理迁移及真实环境验收，不会因更新 Core / Worker 而自动启用。
- 本版本仍使用 Plugin ZIP 2.0 应用契约。

## V0.8.5 更新内容

- 构建兼容修复：为 Sharp/libvips Linux 可选二进制锁定 glibc/musl 平台条件，保留许可证检查和原有依赖完整性摘要。

- **统一应用管理**：整合安装、外部登记、应用信息编辑、启停、更新及回滚，管理台界面重构。
- **插件管理入口**：Plugin ZIP 2.0 新增可选 `adminPath`，限定在应用自身路径；应用运行时提供独立管理入口。
- **有状态应用卸载**：数据库插件卸载要求明确确认数据库保留；Compose 与数据库网络配置调整，需按生产实际配置核验。
- **系统更新**：新增 GitHub Release / GHCR 更新界面和工具链原型。宿主尚缺少强制来源证明验证，V0.8.5 保持该通道禁用；继续使用已存在的 Direct Deploy 或签名 OTA。
- **工程清理**：移除历史 CloudBase provider、旧 deployment-worker 及相应依赖/测试，归档历史文档。
- **兼容修复**：保留 V0.8.1 的真实数据库就绪检查、配置原子写入和已登记版本配置保护。

## V0.8.1 安装体验修复

- 配置加密通道默认启用（尊重已有显式关闭设置），优化安装表单。
- Plugin ZIP 2.0 不再要求旧 Native V5 就绪开关；运行时与有状态权限校验不变。
- 失败重装配置原子写入，并保护已登记的当前与回滚版本配置。
- 新插件骨架默认关闭 Next 图片优化，减少不必要的 sharp 原生二进制；需要原生模块时仍使用 Docker 构建。
- 数据库就绪接口真实探测连接并返回与 health 相同的应用身份。
- 增加宿主机插件模式初始化辅助脚本；涉及数据库权限、持久存储策略、.env 和服务重启，须单独授权并在备份后执行，Direct Deploy 不会自动运行。

[完整更新日志](CHANGELOG.md)

## V0.8.0 奠定的插件开发能力

- **Plugin ZIP 2.0**：默认使用极简 `ailab.json`，只要求 slug、name、version 三个业务字段；接受标准 ZIP（包括 Deflate 压缩的 Manifest）。
- **跨平台 CLI**：新增 `scripts/ailab.mjs init / pack / inspect`，支持 macOS、Windows、Linux，自动组装 Next.js standalone、静态资源及 public 目录。
- **运行时自动绑定**：安装时选择宿主机已批准的不可变 Node.js 22 镜像；开发者无需手填 runtimeDigest。已安装版本复核与回滚使用仍受信任的历史固定镜像，支持受控运行时轮换。
- **有状态插件**：在宿主策略允许、管理员明确同意的条件下，免签名插件可使用独立 PostgreSQL、持久化文件及声明式数据库迁移。
- **按需能力**：PWA、SPDX SBOM、licenses/ 不再是 Plugin ZIP 2.0 管理员直装的强制包结构；提供时按契约校验，依赖与许可审核责任仍保留。
- **兼容性**：保留 App ZIP 1.0、签名 NPKG2/NPKG3 和平台自身 Direct Deploy / OTA 信任链；统一版本元数据并整理核心代码。

## 核心能力

| 模块 | V1.2.1 能力 |
| --- | --- |
| 应用门户与目录 | 统一门户首页（`/`）、实时应用中心（`/applications`）、可见范围与管理后台（`/admin`） |
| 零内存静态 AI 插件 | Plugin ZIP 2.0 `runtime: "static"`（0 MiB 增量常驻内存）+ 零配置 Traefik 双层 SPA 回退 |
| 内置远程 MCP | 原生 Streamable HTTP `/api/mcp`、`openinfinite_deploy_static` 一句话新建/更新静态 AI 应用、平台级限权密钥与一键本地接入 |
| OpenInfinite 轻 BaaS | 同域身份（`/api/app-sdk/me`）、按用户强隔离轻数据（`/api/app-sdk/data`）、沙箱轻文件（`/api/app-sdk/files`）与 `/sdk/openinfinite.js` |
| 统一 AI 大模型网关 | 服务端（`/api/ai/v1/*`）与同域浏览器（`/api/ai/browser/v1/*`）双通道、模型别名、主备降级、SSE 流式与预算熔断 |
| Native Runtime（Next.js） | Node.js 22 / Linux AMD64，独立只读容器、固定子路径、资源限制与健康检查 |
| 插件安装与生命周期 | Plugin ZIP 2.0（ABI `1.2.x` / `1.0.x`）直装与启停、升级、回滚、强制卸载及保留数据治理 |
| 独立数据库与文件存储 | 策略授权独立 PostgreSQL（支持增量迁移与快照）与 `/data` 持久化存储 |
| 服务端加密配置 | `config` 声明与浏览器端公钥加密录入、独立加密密钥环与零停机重加密轮换 |
| 统一身份与门禁 | OAuth2+PKCE、微信公众号/开放平台扫码登录、应用级 `forwardAuth` 访问门禁 |
| 宿主资源治理 | 无硬应用数上限、`2C2G` 软超卖 + `MemAvailable` 红线、冷备待机与免重启调配额 |
| 平台在线更新 | GitHub Release SLSA 来源证明强制验签、自动备份、零插件重启与失败自动回滚 |

## AI Agent 一键直发 · 内置远程 MCP（V1.2.1 推荐）

面向日常个人与团队轻量 AI 应用，无需本地 clone 仓库或手动打包 ZIP：

1. 登录 OpenInfinite 管理后台 → **「MCP 与开发」**，签发一把平台级限权 Agent 密钥（`oi_mcp_*`，默认仅允许零内存静态沙箱直发与只读观测，支持随时吊销与一键全局暂停）。
2. 复制后台生成的**纯本地一条配置命令**（支持 Antigravity / Cursor / Claude Code，不下载任何远程脚本，完整保留已有 MCP 配置）在终端运行一次。
3. 直接用自然语言让 AI 调用 `openinfinite_deploy_static`、`openinfinite_list_apps`、`openinfinite_status` 与 `openinfinite_logs` 闭环新建、迭代并上线 0 内存静态 AI 应用。

## 应用开发 · Plugin ZIP 2.0（静态 AI & Next.js 全栈）

```mermaid
flowchart LR
  A["自然语言需求 / 专业开发"] --> B["静态 AI + 轻 BaaS 或 Next.js 全栈"]
  B --> C["远程 MCP 直发 / ailab pack"]
  C --> D["Plugin ZIP 2.0"]
  D --> E["安全校验与权限确认"]
  E --> F["0 MiB 静态托管 / 容器隔离运行"]
```

### 1. 初始化

从 OpenInfinite 工具仓库根目录执行（建议使用 Node.js 22）：

```sh
# 零内存静态 AI 插件（0 MiB 增量常驻内存，支持 SPA + AI 网关 + 轻数据/轻文件）
node scripts/ailab.mjs init paper-cards --static --spa --with-ai --with-data --with-files --name "论文精读卡片"

# Next.js 全栈容器插件
node scripts/ailab.mjs init my-tool --name "我的工具"
```

按需添加 `--with-db`、`--with-storage`、`--with-auth`、`--with-ai`、`--with-pwa`；`--full` 启用 DB + Auth + AI + PWA。初始化生成项目骨架；业务功能仍由开发者或 Agent 完成，不代表已生成完整业务系统。

最小 `ailab.json`：

```json
{
  "slug": "my-tool",
  "name": "我的工具",
  "version": "1.0.0"
}
```

平台默认推导应用 ID（app.ailab.my-tool）、basePath（/apps/my-tool）、standalone 入口及 256 MiB / 0.25 CPU 配额，并绑定宿主机当前批准的运行时。应用仍须使用正确的 Next.js standalone 配置和 /api/health 接口；数据库插件还须提供真实探测数据库连接且返回相同身份的 /api/ready。

### 2. 开发、构建与打包

```sh
cd my-tool
npm install
npm run dev
```

完成开发和实际测试后，在 OpenInfinite 工具仓库根目录执行：

```sh
node scripts/ailab.mjs pack ./my-tool
node scripts/ailab.mjs inspect ./my-tool/dist/my-tool-1.0.0.zip
```

本地 pack 执行项目 build 脚本并打包现有构建结果，须先安装依赖。它不会自动完成业务测试或授权审查。纯 JS/TS 项目可本地打包；检测到不兼容的原生二进制时，使用已安装 Docker 的外部构建环境：

```sh
node scripts/ailab.mjs pack ./my-tool --docker
```

Docker 路线以 Linux AMD64 / Node.js 22 构建。不同 CPU 架构及原生依赖仍需真实运行验收。生产服务器不执行应用构建脚本。

### 3. 管理员上传与更新

在 OpenInfinite 管理后台的「应用管理」上传 ZIP，审查来源、权限、配置、依赖及行为后确认。安装器执行包校验、容量预检、隔离启动和健康检查。声明配置时在后台录入值，禁止将密钥写入 ZIP。后续保持应用 ID、slug 与路由一致，提升版本号后重新打包；涉及数据迁移时必须满足对应升级与回滚门禁。

标准包结构：

```text
my-tool-1.0.0.zip
├── ailab.json
├── payload/              Next.js standalone 运行产物
├── licenses/             可选（实际许可与 NOTICE）
└── sbom.spdx.json        可选（真实 SPDX 清单）
```

建议使用官方 CLI，保持依赖锁定并审查真实许可证。Plugin ZIP 支持标准 ZIP 结构，但仍拒绝路径穿越、包内符号链接、敏感文件、重复或冲突路径、非法压缩结构及超限数据。当前大小上限：压缩包 200 MiB、展开 384 MiB、单文件 96 MiB、12,000 条目。

### CLI 验证、部署与状态观测
```sh
# 可按需初始化完整骨架（DB + Auth + AI + PWA；存储另加 --with-storage）
node scripts/ailab.mjs init my-tool --full
# 打包后运行本地探针校验（支持静态插件与 Next.js standalone）
node /path/to/ccvv-ailab/scripts/ailab.mjs verify ./dist/my-tool-1.0.0.zip
# 预先安全设置 OPENINFINITE_DEPLOY_TOKEN（单应用令牌或开启容器升级的 oi_mcp_* 密钥）
node /path/to/ccvv-ailab/scripts/ailab.mjs deploy ./dist/my-tool-1.0.0.zip --server https://openinfinite.example.com
node /path/to/ccvv-ailab/scripts/ailab.mjs status --server https://openinfinite.example.com
node /path/to/ccvv-ailab/scripts/ailab.mjs logs --server https://openinfinite.example.com --lines 120
```
本地 verify 不替代真实数据库、微信、AI 网关、宿主策略和生产健康验收。使用 HTTPS，令牌通过环境变量提供，不进入源码、命令示例真实值或日志。发布令牌与 MCP 密钥均不得用于平台升级或管理员操作；管理员上传 ZIP 仍是标准备选路径。

## 有状态插件与权限

V0.8.0 不再把发行者签名作为管理员直装有状态插件的唯一途径，但数据库和存储不会默认开放。

| 能力 | 应用声明 | 准入条件 |
| --- | --- | --- |
| 独立数据库 | capabilities.database | 宿主策略授权数据库，管理员确认，提供 /api/ready |
| 数据库迁移 | capabilities.dbSchema / dataVersion | 相应 schema、升级授权及兼容性检查 |
| 持久化存储 | capabilities.storage | 宿主策略授权存储，管理员确认，满足存储预检 |
| 自动目录存储 | capabilities.storage | 额外开启 allowAdminUnsignedStorageDirectory |
| 统一身份及微信 | capabilities.auth | 平台配置与应用授权 |
| AI 网关 | capabilities.ai | 平台配置、应用凭据（或同域登录会话）及用量预算 |
| 轻数据 / 轻文件（轻 BaaS） | capabilities.appData / appFiles | 平台内置 `/api/app-sdk/*`，按 `(appId, userId)` 隔离与配额保护 |

宿主机 installer-trust.json 可使用 allowAdminUnsignedStateful 或细粒度 adminUpload.allowDatabase、allowStorage、allowDbSchema、allowStatefulUpgrade 开关。安装 Worker 还会校验管理员提交的 approvedCapabilities；插件声明本身不能授权。

默认文件存储使用预分配的独立配额文件系统。可选目录模式使用应用专属目录及宿主剩余空间检查，**不等同于硬磁盘配额**，应按实际风险启用。数据库与文件存储需要独立备份及真实升级、回滚测试。公开应用市场仍禁止 unsigned ZIP。

宿主初始化辅助脚本：[enable-plugin-mode.sh](infra/selfhost/scripts/enable-plugin-mode.sh)。须审查实际运行时、数据库、目录存储策略和备份后，由运维单独批准执行。已有宿主 .env 显式关闭的配置通道不会被 Direct Deploy 自动改写。

## 开发者资源

| 资源 | 用途 |
| --- | --- |
| [Plugin ZIP 2.0 快速指南](apps/platform-web/public/developer/app-zip-guide.md) | V1.2.1 零内存静态 AI、远程 MCP 与 Next.js 全栈开发流程 |
| [ailab.json 完整示例](apps/platform-web/public/developer/ailab.example.json) | 配置、后台入口、图标与可选能力声明 |
| [跨平台 CLI 源码](scripts/ailab.mjs) | init / pack / inspect / verify / deploy / status / logs / release-manifest |
| [内置远程 MCP 引擎](apps/platform-web/lib/remote-mcp.mjs) / [本地 stdio MCP](scripts/openinfinite-mcp.mjs) | Streamable HTTP `/api/mcp` 远程接入与本地闭环工具 |
| [专业开发规范 V1.2.1](docs/APP-DEVELOPMENT-STANDARD-V0.8.0.md) | 当前权威应用与插件开发规范（ABI 1.2.x / 1.0.x） |
| [Plugin ZIP 2.0 契约](docs/PLUGIN-ZIP-2.0.md) | 静态/全栈插件包结构、Manifest、权限与安全校验 |
| [App Builder Skill](.agents/skills/ailab-app-builder/SKILL.md) | V1.2.1 Agent 开发工作流、远程 MCP 与反回退约束 |
| [新服务器一键部署手册](infra/selfhost/README.md) | `ailab-host.sh` 预检、一键装机、恢复与运维 |
| [Plugin ZIP / App ZIP 实现](packages/contracts/app-zip.mjs) | 包格式、校验与能力声明的实际代码 |
| [Runtime SDK](sdk/native/README.md) | 应用身份、健康接口及批准能力 |
| [Native Builder 3.0](apps/platform-web/public/developer/native-builder-guide.md) | 传统构建与签名 NPKG3 路线 |
| [V0.7.0 专业开发规范](docs/archive/APP-DEVELOPMENT-STANDARD-V0.7.0.md) / [App ZIP 1.0 契约](docs/APP-ZIP-1.0.md) | 历史兼容参考；不能覆盖 V1.2.x 新插件规则 |
| [质量规范](docs/QUALITY_STANDARD.md) / [AGENTS.md](AGENTS.md) | Performance First、PWA 推荐实践及工程约束 |

V1.2.1 专业开发规范、Plugin ZIP 2.0 契约、App Builder Skill、AGENTS.md 与快速指南统一采用新版开发流程。V0.7.0 文档仅供历史兼容参考；平台能力以实际代码和验证结果为准。

## 应用交付与平台发行

| 格式 | 用途 | 信任方式 |
| --- | --- | --- |
| Plugin ZIP 2.0（Static / Native） | V1.2.1 默认静态 AI 插件与 Next.js 全栈插件，支持按策略授权的有状态与轻 BaaS 能力 | 登录管理员审核确认，或受控远程 MCP 静态沙箱直发 |
| App ZIP 1.0 | V0.7.x 兼容无状态应用 | 管理员审核上传，旧包契约 |
| NPKG3 / NPKG2 | 签名发行及历史兼容 | 发行者签名及适用服务器策略 |
| Direct Deploy / OTA | OpenInfinite Core、Worker 等平台更新 | GitHub Release SLSA 构建来源证明或签名 Feed |

应用 ZIP 与平台部署 ZIP 不可混用。无签名 ZIP 不证明作者身份或代码安全；共享 Origin 仅适用于可信应用。不得在应用包中指定任意容器镜像、启动命令、宿主端口、网络或挂载目录。

## 平台部署与升级

默认生产目标：Linux AMD64（推荐 Ubuntu Server 24.04 LTS）/ Docker Compose / PostgreSQL / Traefik。Core、Installer Worker 与宿主 Updater 职责分离；历史 CloudBase 适配器及旧 deployment-worker 已移除。

- **全新服务器一键部署（推荐）**：准备域名 A 记录、80/443 端口及 `docker` / `python3` / `/usr/bin/gh`，执行两条命令即可完成 SLSA 验签拉取镜像、自动配置档位、启用插件直装（含 `ailab-node22-v1` 运行底座）与在线更新代理（详见 [自托管新机部署手册](infra/selfhost/README.md)）：
  ```bash
  sudo git clone --branch v1.2.1 --depth 1 https://github.com/xavier9802/ccvv-ailab.git /opt/next-platform
  sudo bash /opt/next-platform/infra/selfhost/scripts/ailab-host.sh init --version v1.2.1
  ```
- **已部署环境在线升级**：直接在管理后台 **系统更新 → 检查最新版本 → 确认升级**（基于宿主机本地 `gh` + 信任根校验 GitHub Release SLSA 来源证明，自动备份、零插件重启、失败自动回滚）；详见 [Updater 手册](infra/updater/README.md)。
- **故障恢复**：参考 [自托管新机部署手册](infra/selfhost/README.md)、[Updater 手册](infra/updater/README.md) 和 [安装器 Runbook](docs/INSTALLER-RUNBOOK.md)，切勿删除 `.env` 或执行 `docker compose down -v`。

### 发行状态（V1.2.1）

- [正式 GitHub Release v1.2.1](https://github.com/xavier9802/ccvv-ailab/releases/tag/v1.2.1) 已发布，包含不可变 `Core` / `Worker` / `Plugin Runtime (ailab-node22-v1)` 三镜像摘要、`ailab-release.json`（format 2）与 SLSA v1 来源证明文件（`ailab-release.attestation.jsonl`）；[发行工作流](https://github.com/xavier9802/ccvv-ailab/actions/runs/51078090310) 通过。
- GHCR 三大核心镜像（`ccvv-ailab-core`、`ccvv-ailab-worker`、`ailab-node22-v1`）均已公开可匿名拉取；且 `ailab-node22-v1` 跨常规版本复用完全相同的稳定底座摘要，不会增加老宿主机 Runtime 磁盘占用。
- [自托管镜像归档构建](https://github.com/xavier9802/ccvv-ailab/actions/workflows/ailab-v070-release.yml) 仅用于生成离线参考归档包，**不是在线升级包或 Direct Deploy ZIP**。
- 历史发行记录及版本演进参见 [CHANGELOG](CHANGELOG.md) 和 [Releases](https://github.com/xavier9802/ccvv-ailab/releases)。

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

**OpenInfinite**（CCVV 出品）为对外正式发布品牌；历史工程名 `ccvv-ailab` 与内部代号 `Next Platform` 仅作为仓库地址、GHCR 镜像与既有兼容协议标识保留。项目并非 Vercel / Next.js 官方产品，也非 nextjs/saas-starter 的完整 Fork。上游参考基线为 nextjs/saas-starter 提交 6e33e58b1e553a41fe22e6b941a7229a002de361；第三方归属以原始许可与 NOTICE 为准。

主仓代码、GitHub Releases 与 GHCR 核心镜像当前公开用于查看与自托管部署，但原创部分尚未选定或批准公开开源许可（保留所有权利；仓库可访问不等于授予开源二次分发授权）。请阅读 [LICENSE](LICENSE)、[NOTICE](NOTICE)、[THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md)、[COMPLIANCE.md](COMPLIANCE.md) 和 [TRADEMARK.md](TRADEMARK.md)。对外商业或开源再分发需权利人另行批准。

历史版本介绍可在 Git 提交记录及相应版本文档查阅。当前开发以 V1.2.1 实际代码、[专业开发规范](docs/APP-DEVELOPMENT-STANDARD-V0.8.0.md)、[Plugin ZIP 2.0 契约](docs/PLUGIN-ZIP-2.0.md) 与 [自托管新机部署手册](infra/selfhost/README.md) 为准；历史规范用于兼容参考。
