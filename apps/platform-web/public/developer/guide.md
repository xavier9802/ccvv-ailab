# OpenInfinite V1.2.1 · 插件与应用开发入口

OpenInfinite V1.2.1 默认采用 **Plugin ZIP 2.0（`ailab.json` / ABI `1.2.x` & `1.0.x`）** 双引擎交付方案：既支持 **0 内存静态 AI 插件 + 轻 BaaS + 内置远程 MCP 一句话直发**，也支持 **Next.js 全栈容器应用**。开发者或 AI Agent 可通过内置远程 `/api/mcp` 直接创建与迭代静态 AI 应用，或在 **macOS / Windows / Linux** 上使用 `ailab init` / `pack` / `verify` / `deploy` / `status` / `logs` 一键打包与部署。

## V1.2.1 核心能力

- **内置远程 Streamable HTTP MCP（`/api/mcp`）**：在后台「MCP 与开发」签发一次限权密钥（`oi_mcp_*`）并运行纯本地一条写入命令，即可让 Antigravity / Cursor / Claude Code 零本地路径闭环调用 `openinfinite_deploy_static`、`openinfinite_list_apps`、`openinfinite_status` 与 `openinfinite_logs`。
- **零内存静态 AI 插件与轻 BaaS（`runtime: "static"` + `/sdk/openinfinite.js`）**：0 MiB 增量常驻内存、零配置 Traefik SPA 回退；内置同域浏览器 AI 网关（`/api/ai/browser/v1/*`）、同域用户身份（`/api/app-sdk/me`）、按用户强隔离 JSON 轻数据（`/api/app-sdk/data`）与沙箱轻文件存储（`/api/app-sdk/files`）。
- **统一 AI 大模型网关（`capabilities.ai: true`）**：后台集中托管 OpenAI 兼容服务商与加密 API Key（独立加密密钥环，支持零停机重加密轮换），支持场景别名（`default`/`fast`/`strong`/`embedding`）、主备降级、SSE 流式透传与分应用每日预算。
- **统一身份认证与微信登录（`capabilities.auth: true`）**：支持 OAuth2+PKCE、微信公众号网页授权与开放平台扫码登录，并提供应用级 `forwardAuth` 登录门禁（`public` / `authenticated` / `granted` / `admin`）。
- **新服务器一键部署（`ailab-host.sh init`）**：新机通过两行命令完成 SLSA 验签拉取 `Core / Worker / Runtime (ailab-node22-v1)`、自动配置宿主档位与一键启用插件模式和系统更新代理。

## 开发者文档

- [Plugin ZIP 2.0 快速指南（推荐）](./app-zip-guide.md)
- [极简 `ailab.json` 示例](./ailab.example.json)
- [V1.2.1 权威开发规范](https://github.com/xavier9802/ccvv-ailab/blob/main/docs/APP-DEVELOPMENT-STANDARD-V0.8.0.md)
- [Plugin ZIP 2.0 包契约](https://github.com/xavier9802/ccvv-ailab/blob/main/docs/PLUGIN-ZIP-2.0.md)
- [AI Agent Skill（ailab-app-builder）](https://github.com/xavier9802/ccvv-ailab/blob/main/.agents/skills/ailab-app-builder/SKILL.md)
- [新服务器一键部署手册](https://github.com/xavier9802/ccvv-ailab/blob/main/infra/selfhost/README.md)
- [Native Builder 3.0 与签名 NPKG3 指南](./native-builder-guide.md)
- [兼容 App ZIP 1.0 Manifest 示例](./app-zip-manifest.example.json)

## 核心原则

- 轻量 AI 工具优先采用零内存静态插件 + `/sdk/openinfinite.js`；Next.js 重型全栈应用在外部开发机或一次性容器构建，生产服务器绝不执行应用构建脚本。
- 运行镜像摘要、容器非 root 隔离、只读根文件系统、资源限额、远程 MCP 作用域/限流/防覆盖与路径范围由平台自动强制执行，应用包与 Agent 均无权越界。
- 原生容器应用默认提供 `/api/health`（含数据库时提供 `/api/ready`）；PWA 与 SBOM 按需启用。
