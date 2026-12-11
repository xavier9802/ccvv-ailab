# CCVV AILAB V1.0.2 · 插件与应用开发入口

AILAB V1.0.2 默认采用 **Plugin ZIP 2.0（`ailab.json` / ABI `1.0.x`）**：面向 Next.js standalone 应用的极简插件交付方案。开发者或 AI Agent 可在 **macOS / Windows / Linux** 上使用 `ailab init` / `ailab pack` / `ailab verify` / `ailab deploy` 一键生成、自检、打包并推送 `.zip`，管理员在后台预览权限并确认后即可上线，无需发行者签名、无需手填服务器镜像摘要、不强制 SBOM 或 PWA。

## V1.0.x 核心能力

- **统一 AI 大模型网关（`capabilities.ai: true`）**：后台集中托管 OpenAI 兼容服务商与加密 API Key，支持场景别名（`default`/`fast`/`strong`/`embedding`）、主备降级、SSE 流式透传与分应用每日预算；应用容器只读挂载 `/run/ailab-ai/client.json`（`AILAB_AI_FILE`）。
- **统一身份认证与微信登录（`capabilities.auth: true`）**：安装时自动注入 OAuth2+PKCE 凭据至 `/run/ailab-auth/client.json` 并走内网换票；平台配置微信公众号网页授权或开放平台扫码登录后，所有认证插件自动继承微信登录与头像。
- **后台入口、门户图标与可见范围**：`ailab pack` 自动探测 `/manage` 或 `/admin` 写入 `adminPath`；支持自定义 `icon`、门户应用可见范围（公开 / 仅登录 / 仅管理员）与免重启在线调整容器配额。
- **CLI 验证与单应用一键推送**：支持 `ailab init --full`、`ailab verify <zip>` 本地 standalone 探针自检、`ailab deploy`（单应用限权令牌推送升级）与 `ailab release-manifest`（`format: 2` 团队插件源分发）。
- **新服务器一键部署（`ailab-host.sh init`）**：新机通过两行命令完成 SLSA 验签拉取 `Core / Worker / Runtime (ailab-node22-v1)`、自动配置宿主档位与一键启用插件模式和系统更新代理。

## 开发者文档

- [Plugin ZIP 2.0 快速指南（推荐）](./app-zip-guide.md)
- [极简 `ailab.json` 示例](./ailab.example.json)
- [V1.0.2 权威开发规范](https://github.com/xavier9802/ccvv-ailab/blob/main/docs/APP-DEVELOPMENT-STANDARD-V0.8.0.md)
- [Plugin ZIP 2.0 包契约](https://github.com/xavier9802/ccvv-ailab/blob/main/docs/PLUGIN-ZIP-2.0.md)
- [AI Agent Skill（ailab-app-builder）](https://github.com/xavier9802/ccvv-ailab/blob/main/.agents/skills/ailab-app-builder/SKILL.md)
- [新服务器一键部署手册](https://github.com/xavier9802/ccvv-ailab/blob/main/infra/selfhost/README.md)
- [Native Builder 3.0 与签名 NPKG3 指南](./native-builder-guide.md)
- [兼容 App ZIP 1.0 Manifest 示例](./app-zip-manifest.example.json)

## 核心原则

- 应用构建在外部开发机（macOS / Windows / Linux）或一次性容器完成；生产服务器绝不执行应用构建脚本。
- 运行镜像摘要、容器非 root 隔离、只读根文件系统、资源限额与路径范围由平台自动强制执行，应用包无权覆盖。
- 所有应用默认提供 `/api/health`（含数据库时提供 `/api/ready`）；PWA 与 SBOM 按需启用。
