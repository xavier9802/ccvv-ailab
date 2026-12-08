# Native Builder 3.0 · 通用 Next.js 应用打包

本工具运行在可信外部 Linux AMD64 / Node.js 22 非 root 构建环境，不安装在生产服务器。不自动执行陌生 Git 仓库，不自动授权发行者，不生成或上传签名私钥。签名端必须独立、可信且不会并发执行构建代码。

## 01. 准备项目

- npm package-lock.json（v2/v3）或 pnpm-lock.yaml；pnpm 必须在工作区根 package.json 固定 packageManager 精确版本。明确工作区根目录与应用相对路径，禁止混合锁文件。
- Next.js 构建脚本、output: standalone、basePath 与签名 Manifest 一致，例如 /apps/myapp；Monorepo tracing root 必须位于工作区内部。
- PWA manifest.webmanifest、sw.js、有效范围与本地 192/512 图标；licenses/ 和审核过的非空 SPDX SBOM。应用健康检查及业务权限仍由应用实现。
- Manifest 使用 NPKG3（platform: 0.5.x），runtimeDigest 必须来自平台批准的运行时。不要填示例摘要。

## 02. 只读诊断

在 AILAB 源码检出目录运行：

    node scripts/native-builder.mjs doctor /path/to/workspace apps/web manifest.json

独立项目使用 "." 作为第二参数。诊断不执行 next.config 或 package scripts；发现缺项时按项目实际情况修正，不会覆盖现有源码。

## 03. 自动构建及打包准备

在一次性可信构建机运行，不提供签名私钥或生产凭证：

    node scripts/native-builder.mjs prepare /path/to/workspace apps/web manifest.json reviewed-sbom.json /tmp/ailab-prepared --build --install

--install 自动执行 npm ci 或 pnpm install --frozen-lockfile；--build 使用声明的构建脚本，要求无旧 .next 产物。已完成构建可省略两个参数。CLI 不替代沙箱或依赖审计；第三方源码必须先审核，构建机不能挂载生产凭证。构建可能联网，私有依赖和额外构建变量需要在自有受控流程处理。

输出 stage/、manifest.json、review.json 与 reviewSha256。检查实际制品、SBOM、许可证、敏感信息、健康/PWA 及 review.json 摘要。审核必须绑定准备阶段输出的精确 SHA-256，不能只审核包名称。该报告不是 GitHub attestation，也不声称自动生成真实 SBOM。

## 04. 在独立签名环境封装

    node scripts/native-builder.mjs seal /tmp/ailab-prepared REVIEW_SHA256 trusted-policy.json publisher-id /secure/publisher.pem /tmp/myapp.npkg

密钥权限 0600 或更严格，必须与批准的发行者公钥一致；策略明确授权应用 ID、运行时及声明权限。重新核对审核摘要、文件索引、SBOM 与 Manifest；签名后进行完整解包校验，输出 NPKG3 与 SHA-256，禁止覆盖已有制品。策略和审核摘要由可信来源提供，不能从待构建项目自动信任。将签名 NPKG3 上传 AILAB 应用安装中心；现有安装安全、主机容量及健康检查照常执行。

## 边界

支持满足上述约束的 Next.js standalone 项目。不是任意源码一键无适配部署；不自动重写 Next 配置，不支持 Yarn/Bun、远程构建服务、任意 ORM 迁移或生产机编译。npm 与 pnpm 的具体验证范围以 CI 记录为准。


## ZIP-first shortcut (AILAB V0.7.0)
For a stateless administrator-managed app, prepare the stage as above, then run:

    node scripts/app-zip.mjs pack /tmp/ailab-prepared/stage /tmp/ailab-prepared/manifest.json /tmp/myapp.zip
    node scripts/app-zip.mjs inspect /tmp/myapp.zip

Upload the reviewed ZIP in AILAB Admin → 应用安装与发行中心. This is an unsigned admin-admitted package, not a publisher signature. Database, storage and migration profiles must continue using signed NPKG3.
