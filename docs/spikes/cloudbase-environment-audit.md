# DEV-000.1 · CloudBase 环境勘察报告

日期：2026-12-04 | 勘察方式：WorkBuddy 内置 CloudBase MCP 工具（账号级登录） | 结论：**发现 1 个可用环境，含活跃业务服务（非空闲测试环境）；用户已授权在此部署 PoC，部署与验收已完成（见 deployment/runtime 报告）。**

## 1. 可访问环境清单

| 项 | 值 |
|---|---|
| 环境 ID | `wzlf-d7g4e7sjb5570d346` |
| 别名 | `wzlf` |
| 地域 | `ap-shanghai`（上海） |
| 状态 | `NORMAL` |
| 环境类型 | `baas`（云开发） |
| 套餐 / 计费 | 个人版 `baas_personal` / 预付费 `PREPAYMENT`，自动续费开启，到期 2027-11-11 23:59:59 |
| 默认环境 | 否 |
| 创建时间 | 2026-11-11 00:18:57 |
| 连接凭证范围 | `credential_scope=account`（账号级，可查询该地域全部环境） |

账号下当前地域仅此 1 个环境；未发现其他空闲测试环境。

## 2. 资源与能力明细

| 能力 | 状态 | 说明 |
|---|---|---|
| 数据库模式 | **NoSQL 遗留模式**（`RuntimeMode=nosql`） | `RuntimeBackends`: postgresql=false, nosql=true, mysql=false。**未开通 PostgreSQL**。云函数底座为 SCF |
| 云托管 | **已开通**（`Status=normal`） | 可直接 `manageCloudRun deploy`，无需 initEnv |
| 云存储 | 已开通 | Bucket `777a-wzlf-...-1342185344`，状态 NORMAL，CDN 域名可用 |
| 静态托管 | 已开通 | 域名 `wzlf-...-1342185344.tcloudbaseapp.com`，路由已启用 |
| 身份认证 | 未启用 | `Auth.Status=0`, `AuthKind` 为空 |
| 日志服务 | 已配置 | CLS logset + topic，日志保留 7 天，按量计费 |
| 云函数 | 已开通 | SCF，支持 Nodejs24.11/22.21/20.19 等运行时 |

## 3. 已有云托管服务（关键风险）

| 服务名 | 状态 | 类型 | 端口 | 规格 | 实例数 | 访问 |
|---|---|---|---|---|---|---|
| `xavier-lab-v3` | normal（活跃） | container | 8000 | 0.5 CPU / 1 GB | Min=1 Max=1 | PUBLIC |

- 默认域名：`https://xavier-lab-v3-346288-13-1342185344.sh.run.tcloudbase.com`，实测 **HTTP 200**。
- 最新版本 `xavier-lab-v3-008`（2026-12-01 部署），镜像来自 CCR。
- 环境变量含 `CLOUDBASE_APIKEY`、`XAVIER_ADMIN_PASSWORD` 等敏感项（值已脱敏，未读取明文）。**判定为承载真实业务的活跃服务，非测试服务。**
- 本报告及后续操作**严禁修改、覆盖、删除或重启该服务**。

## 4. 配额与用量

| 指标 | 值 |
|---|---|
| 计费周期 | 2026-11-11 ~ 2026-12-11 |
| 积分总额 | 40000 |
| 已用积分 | 22759.22（约 56.9%） |
| 本月主要消耗 | SCF 13933.92、EKS（云托管）5574.79、COS 165.39、Gateway 24.44 |
| 环境 QPS 配额 | 500 |
| 超量计费 | `EnableOverrun=true`（超额度后按量计费） |

## 5. 当前连接的云资源管理权限

- `queryEnv` / `queryCloudRun` / `queryHosting` 等只读查询：**可用**（本次已实际调用并返回真实数据）。
- `manageCloudRun deploy` / `updateConfig`（写操作）：工具层面可用，但**本次未被用户明确授权执行**，且目标环境非空闲测试环境，故未执行。
- 破坏性操作（delete / 套餐变更 / 新建付费环境）：工具要求 `confirm` 二次确认，**本次不执行**。

## 6. 阻塞判定与费用预估

**阻塞 1：无空闲测试环境。** 唯一环境的 `xavier-lab-v3` 是活跃生产服务，K8s 服务配额未知是否还有余量。任务约束「禁止修改、覆盖或删除已上线业务应用」——部署新服务 `next-platform-poc` 不覆盖它，但共用同一环境。

**阻塞 2：部署会产生未经授权的费用。** 环境为预付费个人版且 `EnableOverrun=true`。参考同环境 `xavier-lab-v3` 的 0.5C/1G 规格，云托管按 CPU/内存/时长计费。PoC 若设 Min=0，空闲时理论上缩容到 0（需实测是否支持），费用接近 0 但冷启动不确定；若设 Min=1，则持续产生实例费用。**具体单价官方按量计费，本次不臆测金额。**

**阻塞 3：PG 模式缺失。** 该环境为 NoSQL 遗留模式，未开通 PostgreSQL。DEV-000.1 阶段的 Next.js PoC 不依赖数据库，不受影响；但后续 CB-04（PG 角色隔离）需另备 PG 环境。

## 7. 决策与结果

- 阶段二（本地构建修复）与阶段五（API 能力矩阵）为只读/本地工作，已完成。
- 用户已明确授权在 `wzlf` 环境部署 PoC（Min=0，费用<0.1 元，不触碰 `xavier-lab-v3`）。阶段三、四已于 2026-12-04 完成：`next-platform-poc` 独立新服务部署成功、CB-01/CB-02 验收 PASS、实测新增费用 0.83 资源点（≈0.00083 元）。
- 未执行任何对 `xavier-lab-v3` 的修改、覆盖或删除；未购买/升级套餐。

## 附：本次调用的真实 RequestId

- 环境详情查询：`1864e476-32c8-4489-a584-1da48532cc37`
- 用量查询：`00bd66df-f15f-4a18-ab8c-801b14de1939`
- 服务详情查询：`492b1609-ff37-45fe-9a21-aea175bb1e79`
