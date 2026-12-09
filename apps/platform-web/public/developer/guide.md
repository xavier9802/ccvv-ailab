# CCVV AILAB V0.8.0 · 插件与应用开发入口

AILAB V0.8.0 默认采用 **Plugin ZIP 2.0（`ailab.json`）**：面向 Next.js standalone 应用的极简插件交付方案。开发者或 AI Agent 可在 **macOS / Windows / Linux** 上使用 `ailab init` / `ailab pack` 一键生成并打包 `.zip`，管理员在后台预览权限并确认后即可上线，无需发行者签名、无需手填服务器镜像摘要、不强制 SBOM 或 PWA。

## 开发者文档

- [Plugin ZIP 2.0 快速指南（推荐）](./app-zip-guide.md)
- [极简 `ailab.json` 示例](./ailab.example.json)
- [Native Builder 3.0 与签名 NPKG3 指南](./native-builder-guide.md)
- [兼容 App ZIP 1.0 Manifest 示例](./app-zip-manifest.example.json)
- [Native Builder 输入 Manifest 示例](./native-builder-manifest.example.json)
- [V0.8.0 权威开发规范](https://github.com/xavier9802/ccvv-ailab/blob/main/docs/APP-DEVELOPMENT-STANDARD-V0.8.0.md)
- [Plugin ZIP 2.0 包契约](https://github.com/xavier9802/ccvv-ailab/blob/main/docs/PLUGIN-ZIP-2.0.md)
- [AI Agent Skill（ailab-app-builder）](https://github.com/xavier9802/ccvv-ailab/blob/main/.agents/skills/ailab-app-builder/SKILL.md)

## 如何选择包格式

- **个人/团队/内部自托管应用（默认）**：**Plugin ZIP 2.0（`ailab.json`）**，免签名，管理员审核直装；当宿主机开启 `allowAdminUnsignedStateful: true` 时也支持独立 PostgreSQL 数据库与持久化存储（配额卷或目录级自动存储 `allowAdminUnsignedStorageDirectory: true`）。
- **公开应用市场 / 多方发行者供应链场景**：**签名 NPKG3**，需独立发行者私钥签名与宿主机逐应用白名单策略。
- **历史应用兼容**：完整保留 **App ZIP 1.0** 与 **NPKG2** 支持。
- **AILAB 平台自身升级**：使用 Deployment Center Direct Deploy / 宿主 Updater，与业务应用包完全隔离。

## 核心原则

- 应用构建在外部开发机（macOS / Windows / Linux）或一次性容器完成；生产服务器绝不执行应用构建脚本。
- 运行镜像摘要、容器非 root 隔离、只读根文件系统、资源限额与路径范围由平台自动强制执行，应用包无权覆盖。
- 所有应用默认提供 `/api/health`（含数据库时提供 `/api/ready`）；PWA 与 SBOM 按需启用。
