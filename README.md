# CCVV AILAB · Self-Hosted Lite

**对外品牌：CCVV AILAB；内部开发代号：Next Platform。**

本仓库用于管理 CCVV AILAB 平台 Core 源码。当前工程基线为 V5 Blue Orbit / Update Engine / Release Toolkit 集成候选工程；它不是已完成生产验收的正式 V5.0 版本。

## 工程范围

- Next.js / React / TypeScript 平台主程序
- PostgreSQL 数据存储
- Docker Compose 自托管部署
- Traefik 统一入口与 HTTPS
- NPKG V2 应用安装协议
- 独立应用 Worker 与运行时管理
- AILAB Update Engine 在线升级能力
- CCVV Release Toolkit 发行工具链
- Blue Orbit 蓝白品牌视觉

## 开始前必读

1. `DEVELOPMENT.md`
2. `infra/selfhost/README.md`
3. `docs/INSTALLER-RUNBOOK.md`
4. `infra/updater/README.md`
5. `infra/release-toolkit/README.md`
6. `docs/QUALITY_STANDARD.md`
7. `COMPLIANCE.md`
8. `VALIDATION.md`

## 本地开发

要求 Node.js 22.16+、pnpm 10.11.0、Python 3.11+。

```bash
corepack enable
corepack prepare pnpm@10.11.0 --activate
pnpm install --frozen-lockfile
pnpm typecheck
pnpm build
pnpm test:local
pnpm test:selfhost
pnpm test:installer
pnpm test:updater
pnpm test:release
pnpm test:schema
pnpm test:license
pnpm license:check
```

请根据当前环境安装 `requirements-dev.txt` 中的 Python 测试依赖。生产服务器不执行源码构建。

## 发行架构

- 本仓库保持 Private。
- Core、Worker、Base Runtime 镜像发布至同一 GitHub owner 下的私有 GHCR packages。
- 公开发行仓库只托管经审核、经 Ed25519 签名的发行清单和必要的公开版本说明。
- 发行私钥必须保存在独立受控的离线签名环境，不得提交到 GitHub、WorkBuddy 日志或生产服务器。
- 生产服务器只使用最小权限的 GHCR 只读凭证。
- 正式发行必须先完成 CI、SBOM、许可证、安全、性能、PWA、升级与回滚验收。

## 重要限制

当前为集成开发候选工程。源码内的测试记录不等同于真实生产验收。完整 Next.js 构建、Docker/OCI 发布、GHCR 拉取、GitHub Pages 真实发布、systemd 升级、PostgreSQL 备份恢复、2GB 服务器性能及真实浏览器/PWA 验收，必须在对应环境实际执行并留存证据。

所有验收项必须如实标记为 PASS、FAIL、BLOCKED、NOT_RUN 或 NOT_IMPLEMENTED。不得用模拟测试冒充生产环境测试。

## 品牌与许可

UI 视觉基准为 Blue Orbit 蓝白体系。请遵守 `BRAND_SYSTEM.md`、`TRADEMARK.md`、`LICENSE`、`NOTICE` 和 `THIRD_PARTY_LICENSES.md`。仓库保持私有，不代表授予第三方使用品牌或商标的权利。
