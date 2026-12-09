# CCVV AILAB V0.9.0 · 插件与应用开发入口

AILAB V0.9.0 默认采用 **Plugin ZIP 2.0（`ailab.json`）**：面向 Next.js standalone 应用的极简插件交付方案。开发者或 AI Agent 可在 **macOS / Windows / Linux** 上使用 `ailab init` / `ailab pack` 一键生成并打包 `.zip`，管理员在后台预览权限并确认后即可上线，无需发行者签名、无需手填服务器镜像摘要、不强制 SBOM 或 PWA。

## V0.9.0 新增能力

- **后台入口自动识别与覆盖**：`ailab pack` 自动探测 `/manage` 或 `/admin` 路由并写入 `adminPath`，管理员亦可在「应用管理」随时手工覆写。
- **一键统一身份认证（SSO）**：声明 `capabilities.auth: true` 或运行 `ailab init <slug> --with-auth`，安装时自动注入 OAuth2+PKCE 凭据至 `/run/ailab-auth/client.json` 并走内网交换 Token。
- **门户自定义图标**：支持在 `ailab.json` 声明 `icon`（内置 SVG 图标名、简短 Emoji 或相对图片路径 `/icon.svg`），并在门户首页直观展示。
- **团队插件源分发**：通过 `ailab release-manifest <plugin.zip> --repo <owner/repo> --out ailab-release.json` 生成 `format: 2` 发行描述，上传至 GitHub Release 即可在后台「应用市场」审核并一键在线安装/更新。
- **运维抽屉与保留数据治理**：统一提供脱敏实时容器日志、CPU/内存占用、非敏感配置回显与增量密钥轮换，以及卸载后孤儿数据库/目录存储的安全复用与二次确认销毁。

## 开发者文档

- [Plugin ZIP 2.0 快速指南（推荐）](./app-zip-guide.md)
- [极简 `ailab.json` 示例](./ailab.example.json)
- [Native Builder 3.0 与签名 NPKG3 指南](./native-builder-guide.md)
- [兼容 App ZIP 1.0 Manifest 示例](./app-zip-manifest.example.json)
- [Native Builder 输入 Manifest 示例](./native-builder-manifest.example.json)
- [V0.8.0+ 权威开发规范](https://github.com/xavier9802/ccvv-ailab/blob/main/docs/APP-DEVELOPMENT-STANDARD-V0.8.0.md)
- [Plugin ZIP 2.0 包契约](https://github.com/xavier9802/ccvv-ailab/blob/main/docs/PLUGIN-ZIP-2.0.md)
- [AI Agent Skill（ailab-app-builder）](https://github.com/xavier9802/ccvv-ailab/blob/main/.agents/skills/ailab-app-builder/SKILL.md)

## 核心原则

- 应用构建在外部开发机（macOS / Windows / Linux）或一次性容器完成；生产服务器绝不执行应用构建脚本。
- 运行镜像摘要、容器非 root 隔离、只读根文件系统、资源限额与路径范围由平台自动强制执行，应用包无权覆盖。
- 所有应用默认提供 `/api/health`（含数据库时提供 `/api/ready`）；PWA 与 SBOM 按需启用。
