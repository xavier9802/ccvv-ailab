# AILAB V0.7.0 应用开发与 ZIP 打包快速指南

**默认路线：App ZIP 1.0。** 适用于管理员直接审核安装的无状态 Next.js standalone 应用，不需要逐应用发行者签名。ZIP 不是免审核包；管理员仍须审查源码、依赖、权限、SBOM、许可证并确认信任。

完整专业规范：[CCVV AILAB 应用开发规范 V0.7.0](https://github.com/xavier9802/ccvv-ailab/blob/main/docs/APP-DEVELOPMENT-STANDARD-V0.7.0.md)。

## 适用范围

- Next.js standalone，Linux AMD64，Node.js 22 已批准共享运行时。
- basePath 固定为 /apps/your-slug，应用有自己的 PWA Manifest 和 Service Worker。
- 无状态应用；可选声明服务端配置变量，配置值由管理员通过加密入口录入。
- 不包含 PostgreSQL、持久化文件、数据库迁移或发行者能力授权。
- ZIP 不支持公开市场的已签名发行流程。

需要数据库、持久化文件或迁移时，使用签名 NPKG3；不要把业务数据放进容器临时目录。

## 构建前检查

- 使用受控、一次性的 Linux AMD64 / Node.js 22 / 非 root 构建环境。
- 工作区只保留一个锁文件：npm package-lock.json 或 pnpm pnpm-lock.yaml；pnpm 根 package.json 固定精确版本。
- Next 配置 output: standalone、正确的 basePath；Monorepo 设置工作区内的 outputFileTracingRoot。
- 应用目录提供 public/manifest.webmanifest、public/sw.js、本地 PWA 图标、licenses/。
- 准备真实 SPDX 2.2/2.3 SBOM。Builder 不会自动生成 SBOM，也不会代替许可证审核。
- runtimeDigest 必须从服务器只读信任策略中取得，不能使用示例中的全零摘要。

## 标准命令

从 AILAB 源码工具仓库根目录执行。OUT 必须是一个不存在的新目录。

~~~bash
node scripts/native-builder.mjs doctor "$WORKSPACE" "$PROJECT" "$NPKG3_MANIFEST"

node scripts/native-builder.mjs prepare \
  "$WORKSPACE" "$PROJECT" "$NPKG3_MANIFEST" \
  "$REVIEWED_SBOM" "$OUT" --build --install

node scripts/app-zip.mjs pack \
  "$OUT/stage" "$OUT/manifest.json" "$OUT/app.zip"

node scripts/app-zip.mjs inspect "$OUT/app.zip"
sha256sum "$OUT/app.zip"
~~~

doctor 只做静态预检；prepare 才会执行锁定依赖安装、真实 Next 构建和 standalone staging。--install 必须与 --build 一起使用。构建过程会执行项目脚本，不是沙箱；不得提供生产密钥、OTA 私钥或 Docker Socket。

## ZIP 结构与安全边界

~~~text
app.zip
├── manifest.json
├── payload/
├── licenses/
└── sbom.spdx.json
~~~

上限：压缩包 200 MiB、解压总量 384 MiB、单文件 96 MiB、最多 12,000 个条目。安装端还会校验路径、ZIP 结构、CRC、PWA、SPDX 和已批准运行时。

App ZIP 是 unsigned admin-admitted package：包摘要用于完整性识别，不代表发行者身份。管理员必须审核后上传。数据库、持久化存储、迁移和发行者能力仍使用签名 NPKG3。平台 Core/Worker OTA 与普通应用 ZIP 是两套独立机制。
