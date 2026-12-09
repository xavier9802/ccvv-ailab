# Native Builder 3.0 · AILAB V0.8.0 高级构建与签名 NPKG3 指南

> **提示**：日常个人/团队/AI 开发应用请优先使用更简单的 **Plugin ZIP 2.0（`ailab init` / `ailab pack`）**，见 [快速指南](./app-zip-guide.md)。本文档适用于需要严格外部 Linux 构建、SPDX 证据审核或公开应用市场 **签名 NPKG3** 发布的场景。

Native Builder 3.0 负责 Next.js 工程预检、锁定依赖安装、standalone 构建、应用目录 staging 和证据摘要。

## 01. 先选择交付路线

### Plugin ZIP 2.0（默认） / App ZIP 1.0（兼容）

适用：管理员直接审核安装的 Next.js standalone 应用（无状态及宿主机策略授权的有状态插件）。ZIP 不做发行者签名，由登录管理员在后台确认权限后导入。不能用于公开市场的签名发行。

### NPKG3（有状态/授权能力）

仅在确实需要数据库、持久化文件、迁移或发行者能力时使用。需要受信发行者密钥、逐应用授权和服务器策略。签名私钥必须留在独立、受控的签名环境。不要为了普通无状态应用引入这套复杂度。

## 02. 工程准备

- 工作区根目录只有一个锁文件：npm package-lock.json（v2/v3）或 pnpm pnpm-lock.yaml。
- pnpm 必须在根 package.json 固定精确 packageManager 版本；Builder 当前只支持 npm/pnpm。
- Next.js 构建脚本可用，output: standalone，basePath 与应用 slug 一致。
- Monorepo 的 outputFileTracingRoot 必须位于工作区内部。
- next.config.js / .mjs / .ts 只能存在一个。
- 应用目录包含 public/manifest.webmanifest、public/sw.js、PWA 图标和 licenses/。
- 准备真实、非空 SPDX 2.2/2.3 SBOM。Builder 只校验其结构，不会生成或批准 SBOM。
- NPKG3 输入 Manifest 的 platform 为 0.5.x；App ZIP packer 会将准备结果转换成 platform: 0.7.x 的 App ZIP Manifest。

## 03. 构建环境

必须使用一次性/可销毁的外部 Linux AMD64、Node.js 22、非 root 环境。不要在生产服务器编译。

doctor 不执行项目代码；prepare --build 会执行 npm run build 或 pnpm run build 及依赖中的项目代码，因此只对已审核源码运行。构建环境不得挂载生产凭证、平台 OTA 私钥或 Docker Socket。

## 04. 默认 App ZIP 构建

从 AILAB 源码工具仓库根目录执行。变量说明：

- WORKSPACE：应用工作区绝对路径。
- PROJECT：相对工作区的应用目录；独立项目使用 .
- NPKG3_MANIFEST：Native Builder 输入 Manifest（platform 0.5.x）。
- REVIEWED_SBOM：真实审核过的 SPDX 文件。
- OUT：尚不存在的新输出目录，且必须在工作区外。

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

--install 必须同时指定 --build。npm 使用 npm ci；pnpm 使用 pnpm install --frozen-lockfile。prepare 会生成 stage/、规范化 Manifest、review.json 和 reviewSha256。检查 review 摘要、实际文件、SBOM、许可证、PWA 和最终 ZIP。

App ZIP 当前上限：200 MiB 压缩包、384 MiB 解压总量、96 MiB 单文件、12,000 个条目。最终 ZIP 必须由 app-zip inspect 重新解析，并记录 package SHA-256 和 manifest SHA-256。

## 05. NPKG3 签名路线（仅有状态/授权应用）

只有在已获准的 NPKG3 发行场景才使用：

~~~bash
node scripts/native-builder.mjs seal \
  "$OUT" "$REVIEW_SHA256" "$TRUSTED_POLICY" \
  "$KEY_ID" "$PRIVATE_KEY" "$SIGNED_PACKAGE"
~~~

SIGNED_PACKAGE 必须是 OUT 目录之外的全新文件路径。示例 Manifest 中的全零 runtimeDigest 只是占位值，必须替换成服务器只读信任策略中的真实摘要。签名环境必须独立可信；私钥文件权限 0600 或更严格，且公钥、应用 ID、runtime digest 和 capabilities 必须与正式策略匹配。不得在普通 Agent 构建进程中暴露生产私钥。签名包须完整 inspect/extract 验证后再交管理员审核。

## 06. 安装与更新

- App ZIP：AILAB 管理后台 → 应用安装与发行中心，审核并确认后上传。
- NPKG3：按已批准发行者策略和现有签名安装流程导入。
- App ZIP 更新必须保持 app ID、slug、basePath、kind 不变并提升三段式版本；无状态更新会短暂中断访问，按安装中心的健康检查和上一版本回滚流程验收。
- 数据库/存储更新必须遵循 NPKG3 的 dataVersion、迁移、备份和回滚门禁。

## 07. 不可逾越的边界

Builder 不是沙箱；不支持任意源码无审核部署，不支持 Yarn/Bun，不替代真实 SBOM 生成与许可证审核，不会自动取得 runtime digest，不会自动授予发行者信任，也不生成 App ZIP 的发行者签名。生产主机不执行构建脚本。
