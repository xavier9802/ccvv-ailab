# CCVV AILAB V0.7.0 · Native App 开发入口

AILAB V0.7.0 默认采用 **App ZIP 1.0**：面向无状态 Next.js standalone 应用，管理员审核后直接上传，不需要逐应用发行者签名。

## 开发者文档

- [App ZIP 1.0 快速指南](./app-zip-guide.md)
- [Native Builder 3.0 构建指南](./native-builder-guide.md)
- [App ZIP Manifest 示例](./app-zip-manifest.example.json)
- [Native Builder 输入 Manifest 示例](./native-builder-manifest.example.json)
- [V0.7.0 完整专业开发规范](https://github.com/xavier9802/ccvv-ailab/blob/main/docs/APP-DEVELOPMENT-STANDARD-V0.7.0.md)

## 如何选择包格式

- 普通无状态 Next.js 应用：App ZIP 1.0，管理员审核导入。
- PostgreSQL、持久化文件、迁移或发行者能力：签名 NPKG3，需单独的信任策略和能力授权。
- AILAB Core/Worker 升级：使用部署中心 Direct Deploy，不属于应用安装包。

## 核心原则

构建必须在外部 Linux AMD64 / Node.js 22 / 非 root 环境完成；生产服务器不执行项目构建脚本。所有应用默认提供 app-scoped PWA 和 /api/health。真实 SBOM、许可证审核、运行时摘要和生产安装验收不可用 fixture 或占位值代替。
