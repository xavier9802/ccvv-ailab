# DEV-000.1 / DEV-000.2 · CloudBase 云托管部署报告

日期：2026-12-04 | 结论：**PASS — 已在 `wzlf` 环境真实部署 `next-platform-poc`（DEV-000.1 版本 001；DEV-000.2 V0.0.3-alpha 重新部署版本 002），构建与部署成功，服务正常提供访问。用户已明确授权（Min=0，费用<0.1 元，不触碰 `xavier-lab-v3`）。**

## 1. 实际部署信息（真实，非模拟）

| 项 | 实际值 |
|---|---|
| 环境 | `wzlf-d7g4e7sjb5570d346`（上海/个人版） |
| 服务名 | `next-platform-poc`（独立新服务，未触碰 `xavier-lab-v3`） |
| 部署方式 | 源码构建（targetPath=干净部署目录，工程根 Dockerfile） |
| 部署时间 | 2026-12-04 10:50:59 |
| BuildId | 2616219231 |
| RunId | `multi_tenant_1xZJNybStP0u1r` |
| TaskId | 2832201 |
| DeployId / 版本 | 001 / `next-platform-poc-001` |
| 部署状态 | `normal`，FlowRatio=100，HasTraffic=true |
| 镜像 | `ccr.ccs.tencentyun.com/tcb-100040808735-kkis/ca-irvimuli_next-platform-poc:next-platform-poc-001-20261204105101` |
| 镜像 digest | `sha256:b99b29e8ebdece39b01c99a2759ba3eaa9d8b446010b04963686c875349823e0` |
| 镜像大小 | 371 MB |
| 资源规格 | 0.25 CPU / 0.5 GB（实测确认） |
| 实例数 | Min=0 / Max=1（实测确认） |
| 端口 | 3000，监听 0.0.0.0 |
| 环境变量 | `{}`（空，无任何密钥） |
| 访问类型 | PUBLIC，仅默认域名，未配置自定义域名 |

## 2. 真实构建日志要点（buildId 2616219231）

```
10:51:10 ZIP 包检出（干净目录 336KB，无 node_modules/.next）
10:51:11 登录 CCR 镜像仓库成功
10:51:13 FROM node:22-bookworm-slim@sha256:be979e55...
10:51:21 RUN corepack enable && corepack prepare pnpm@10.11.0 --activate  DONE 2.7s
10:51:24 RUN pnpm install --frozen-lockfile  （29 包，25.8s）
10:51:50 RUN pnpm --filter @next-platform/web build
        ▲ Next.js 16.5.0 (Turbopack) ✓ Compiled successfully in 1562ms
        ✓ TypeScript 1707ms，Route: ƒ / , ○ /_not-found , ƒ /api/health
10:51:56 COPY standalone + .next/static + public（runner 阶段）
10:52:25 镜像推送成功，digest sha256:b99b29e8...
10:52:32 check_build_image : succ
10:52:33 create_eks_virtual_service : creating → check_eks_virtual_service : succ
```

## 3. 访问地址（真实可达）

- 默认域名：`https://next-platform-poc-346288-13-1342185344.sh.run.tcloudbase.com/`
- 备用域名：`https://next-platform-poc-wzlf-d7g4e7sjb5570d346-1342185344.ap-shanghai.run.wxcloudrun.com/`
- 控制台：`https://tcb.cloud.tencent.com/dev?envId=wzlf-d7g4e7sjb5570d346#/platform-run/service/detail?serverName=next-platform-poc&tabId=overview&envId=wzlf-d7g4e7sjb5570d346`

> 注：默认测试域名在浏览器中会显示腾讯云的「页面访问提示」合规确认页（需点「确定访问」），curl/API 请求直达应用不受影响。这是云托管默认测试域名的平台行为，非应用故障；正式域名需另行配置（本 PoC 不配置）。

## 4. 部署前置处理

- 为避免上传 429 MB 的 node_modules/.next，创建干净部署目录 `deploy-staging/`（336 KB，仅源码 + lockfile + Dockerfile），部署成功后可删除。
- Dockerfile 未做任何修改；lockfile 无镜像源硬编码，云端 `pnpm install` 正常解析官方源。
- 未上传任何本地密钥、环境变量文件或 node_modules。

## 5. 成本（实测）

部署前后同计费周期对比：EKS 5574.79→5575.10（+0.31 点），Gateway 24.44→24.96（+0.52 点），总用量 22759.22→22760.05（**+0.83 资源点 ≈ 0.00083 元**）。详见 cost-report.md。

## 6. DEV-000.2 重新部署（V0.0.3-alpha，真实执行）

| 项 | 实际值 |
|---|---|
| 部署时间 | 2026-12-04 11:48:04 任务创建，11:50:17 发布完成 |
| 服务 | `next-platform-poc`（复用 DEV-000.1 服务，未新建服务） |
| TaskId / 状态 | 2832888 / `finished`（CreateVersion finished，ReleaseVersion finished） |
| DeployId / 版本 | 002 / `next-platform-poc-002` |
| BuildId / RunId | 2616227579 / `multi_tenant_1xZKHEhXh8I6gE` |
| 部署状态 | `normal`，FlowRatio=100，HasTraffic=true，IsReleasing=false |
| 镜像 | `ccr.ccs.tencentyun.com/tcb-100040808735-kkis/ca-irvimuli_next-platform-poc:next-platform-poc-002-20261204114809` |
| 资源规格 | 0.25 CPU / 0.5 GB，Min=0 / Max=1，Port=3000，PUBLIC |
| 环境变量 | `{}`（空，无密钥）；`VpcConf` 为空 |
| 构建日志 | `check_build_image : succ`（11:49:19），`check_eks_virtual_service : succ`（11:49:20），FailReason 为空 |

说明：本次源码 ZIP 的上传清单包含本地 `.next` 缓存条目；`.dockerignore` 已配置 `**/.next`，Docker 构建阶段不会把本地缓存作为有效构建产物，且 Dockerfile 会重新执行 `pnpm build`。云端最终状态与 HTTP 冒烟均正常。后续如追求更小上传包，可沿用 DEV-000.1 的干净 `deploy-staging/` 目录，而不是从含构建缓存的工程根直接上传。

复验：`queryCloudRun detail` 显示在线版本为 `next-platform-poc-002`、FlowRatio=100；`getManageTask` 显示任务 finished；官方 `tests/cloudbase/http-smoke.mjs` 对新版本返回 `HTTP_CHECKS_PASSED`。未触碰 `xavier-lab-v3`，未新增服务、环境或套餐。
