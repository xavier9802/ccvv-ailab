# DEV-000.1 / DEV-000.2 / DEV-000.3 · 验证状态总表（V0.0.4-alpha）

状态定义：**PASS**=真实测试通过 · **FAIL**=真实测试失败 · **BLOCKED**=权限/资源/环境限制 · **NOT_RUN**=尚未执行 · **部分**=有真实证据但覆盖不完整。  
严禁将 Mock 测试或本地等价验证标记为真实云端通过。本表覆盖 DEV-000.1 云托管基线、DEV-000.2 NoSQL First 改造与 DEV-000.3 缺陷修复与工程收敛。新增章节 I 为 DEV-000.3。

## A. 本地工程与构建（真实执行）

| ID | 项 | 状态 | 证据 |
|---|---|---|---|
| L-01 | Node 22.x / pnpm 10.11.0 工具链 | PASS | Node v22.23.1，pnpm 10.11.0 |
| L-02 | 依赖版本官方核实存在 | PASS | npm view 全部返回对应版本 |
| L-03 | 生成正式 pnpm-lock.yaml | PASS | lockfileVersion 9.0 |
| L-04 | `pnpm install --frozen-lockfile` | PASS | 安装可重复通过 |
| L-05 | `pnpm typecheck` | PASS | tsc --noEmit 无错误 |
| L-06 | `pnpm build`（standalone） | PASS | Next.js 16.5.0 编译 + TS 检查通过；V0.0.3-alpha 重新构建通过 |
| L-07 | Node 单元测试 | PASS | 49/49（含 Provider、Gateway、NoSQL 引擎与 Manifest 语义） |
| L-08 | Python JSON Schema 校验 | PASS | 16/16 |
| L-09 | LocalMock 生命周期演练 | PASS | 安装/停用/启用/卸载/重装，数据集 ID 一致 |
| L-10 | 依赖安全审计 | PASS | pnpm audit 官方源：无已知漏洞 |
| L-11 | 本地 standalone HTTP smoke | PASS | health / 静态资源 / SSR 动态 ID |
| L-12 | 本地 CSS/JS 静态资源 | PASS | 3/3 返回 200 |
| L-13 | Dockerfile 静态资源复制路径 | PASS | 云端构建实测通过（D-01 / D-07） |
| L-14 | 本机 pnpm stub 失效 | PASS | 受控 corepack shim 解决，工程配置未改 |

## B. CloudBase 环境勘察（真实只读）

| ID | 项 | 状态 | 证据 |
|---|---|---|---|
| E-01~E-10 | 环境/套餐/配额/已有服务/tcbr API/网关路由 | PASS | `cloudbase-environment-audit.md`；10/10 |
| E-11 | 当前环境后端判定 | PASS | `RuntimeMode=nosql`、`RuntimeBackends.postgresql=false`；`nosql-environment-snapshot.md` |
| E-12 | 现有 `xavier_cms_*` 集合只读快照 | PASS | 4 个集合、文档数/索引/权限已记录；未读取业务文档内容 |
| E-13 | 权限列表空结果解释 | PASS | 批量查询需显式 `resourceIds`；补传后返回 8 条权限记录 |

## C. 管理 API 能力矩阵

| ID | 项 | 状态 | 证据 |
|---|---|---|---|
| M-01 | 20 项能力 A/B/C 分类 | PASS | `cloudbase-api-capability-matrix.md` |
| M-02 | 产品 876/1243 归属澄清 | PASS | 统一 tcbr v2022-02-17 |
| M-03 | CAM 权限字符串核实 | 部分 | tcb:* 页面确认；tcbr:* 映射待子账号实测 |
| M-04 | 写 API 真实调用 | PASS（WorkBuddy 工具） | `manageCloudRun deploy` 两次成功；Provider 写闸门未用于本次部署 |

## D. 云托管部署（真实执行）

| ID | 项 | 状态 | 证据 |
|---|---|---|---|
| D-01 | DEV-000.1 部署 `next-platform-poc` 版本 001 | PASS | buildId 2616219231，DeployId 001，Status=normal，FlowRatio=100 |
| D-02 | 真实构建日志与运行日志 | PASS | `getDeployLog` / `getProcessLog` 查得 |
| D-03 | 服务版本/规格/访问地址 | PASS | 版本 001，0.25C/0.5G，Min=0/Max=1，Port 3000，EnvParams={} |
| D-04 | 镜像 digest | PASS | sha256:b99b29e8...，371 MB，CCR |
| D-05 | 生产服务 `xavier-lab-v3` 未受影响 | PASS | 全程只读查询该服务，未改配置/版本/域名 |
| D-06 | 目录排除与密钥边界 | PASS | 源码与部署目录无 secretId/secretKey/API Key；EnvParams={} |
| D-07 | DEV-000.2 V0.0.3-alpha 重新部署版本 002 | PASS | TaskId 2832888=finished，BuildId 2616227579，DeployId 002，Status=normal，FlowRatio=100 |
| D-08 | 版本 002 构建/发布日志 | PASS | `check_build_image : succ`、`check_eks_virtual_service : succ`，FailReason 为空 |
| D-09 | 版本 002 配置复核 | PASS | 在线版本 `next-platform-poc-002`，Min=0/Max=1，PUBLIC，无 VpcConf，EnvParams={} |

## E. 云端运行验收 CB-01 / CB-02（真实）

| ID | 项 | 状态 | 证据 |
|---|---|---|---|
| CB-01.1~CB-01.9 | 首页/静态资源/SSR/动态 ID/Server Action/health/冷启动/日志/官方脚本 | PASS | `cloudbase-runtime-report.md`；版本 001 全项通过 |
| CB-02.1~CB-02.4 | 运行状态/扩缩容/冷启动/网络访问 | PASS | Min=0/Max=1，冷启动 0.528s、恢复 0.17s，默认域名可达 |
| CB-02.5 | HTTP 请求限制 | 部分 | QPS 500、超时 60s、包体 20M（文档）；未压测 |
| CB-02.6 | 容器文件系统持久性 | 部分 | 无状态架构 + EnvParams={}；未做写入持久性实测 |
| CB-01-V2 | 版本 002 运行复验 | PASS | health 200、SSR request-id `b9ff3282-...`、官方 `http-smoke.mjs`=HTTP_CHECKS_PASSED |

## F. NoSQL First 真实验收（DEV-000.2）

| ID | 项 | 状态 | 证据 |
|---|---|---|---|
| N-01 | 复用现有 NoSQL 环境，不采购 PG | PASS | `wzlf-d7g4e7sjb5570d346`，未新建环境/套餐 |
| N-02 | 仅创建 `np_` 平台集合 | PASS | `np_jobs`、`np_instances`、`np_locks`、`np_audit_logs`；`xavier_cms_*` 未改动 |
| N-03 | 集合权限 `ADMINONLY` | PASS | 请求 ID `cdfd3426-...`、`9966f18f-...` |
| N-04 | 唯一索引创建与复核 | PASS | `idx_np_jobs_jobId`、`idx_np_jobs_idempotencyKey`、`idx_np_instances_instanceId`、`idx_np_audit_logs_eventId`；`Unique=true` |
| N-05 | 唯一索引冲突真实阻断 | PASS | E11000 duplicate key；重复幂等键未产生第二条任务 |
| N-06 | 并发幂等入队 | PASS | 两个并行调用同键：created=true/false，集合仅 1 条 |
| N-07 | 数据持久化 | PASS | 所有结果由独立管理端请求回读，非进程内状态 |
| N-08 | 跨集合多文档事务提交 | PASS | `np_jobs` + `np_audit_logs` 同事务写入并独立回读 |
| N-09 | 跨集合多文档事务回滚 | PASS | 主动抛错后两集合 `total=0` |
| N-10 | 租约锁并发互斥 | PASS | worker-a 获取，worker-b 返回 `LOCK_HELD`，无双写 |
| N-11 | 过期租约异常恢复 | PASS | RUNNING→NEEDS_ATTENTION，写入 `previousStatus/recoveryReason` 与审计事件 |
| N-12 | 事务 API 形态踩坑修复 | PASS | Node SDK 4.2.1 事务 `add/update` 使用平铺对象；异常文档已删除后重测 |
| N-13 | 匿名客户端读取平台集合 | PASS | HTTP 401 `MISSING_CREDENTIALS`，未落库 |
| N-14 | 匿名客户端读取既有业务集合 | PASS | HTTP 401 `MISSING_CREDENTIALS` |
| N-15 | 匿名客户端写入平台集合 | PASS | HTTP 401；独立回读确认探针文档未写入 |
| N-16 | Web SDK 无凭证直连 | PASS | `@cloudbase/js-sdk` 3.10.2 返回 `MISSING_CREDENTIALS` |
| N-17 | 凭证化客户端越权测试 | BLOCKED | 未签发 API Key / 客户端凭证，避免扩大权限；需用户授权后补测 |
| N-18 | pgdoc 迁移兼容性研究 | PASS（研究） | `nosql-to-pgdoc-migration.md`；未执行真实迁移，不标记迁移验收 |

## G. 实现与契约（本地测试；非替代云端验收）

| ID | 项 | 状态 | 证据 |
|---|---|---|---|
| G-01 | `CloudBaseNoSQLProvider` | PASS | 仅允许 `np_*`；集合管理写需显式授权；事务/租约/恢复方法单测通过 |
| G-02 | `PlatformDataGateway` | PASS | 默认拒绝、令牌不落明文、应用/集合/租户范围校验、审计写入 |
| G-03 | `NoSQLDeploymentEngine` | PASS | 幂等提交、并发冲突、effect 在事务外、失败转 NEEDS_ATTENTION、过期租约恢复 |
| G-04 | Manifest V0.2 | PASS | `database.provider/schemaVersion/collections/indexes`；保留集合与非法 provider 被拒绝 |
| G-05 | 规格书与 ADR | PASS | `DEVELOPMENT.md` V0.2；`docs/adr/0013-nosql-first-and-data-gateway.md` |
| G-06 | 单测覆盖 | PASS | Node 49/49 + Schema 16/16；真实云能力另见 F |

## H. 自动部署闭环与范围外项

| ID | 项 | 状态 | 说明 |
|---|---|---|---|
| A-01 | `CloudBaseDeploymentProvider` 实现 | PASS | 真实 tcbr 适配器，非 Mock |
| A-02 | 写操作默认拒绝闸门 | PASS | 单测验证无云调用 |
| A-03 | 重复任务不建重复资源（Mock 层） | PASS | 幂等键 + 互斥单测 |
| A-04 | 真实自动部署闭环 10 步 | 部分 | 步骤均完成，但部署写动作由 WorkBuddy 工具执行；Provider 端到端写链路仍需专用 Worker 授权 |
| CB-03 | 不可变镜像 digest 云端验证 | NOT_RUN | Provider 强制 digest（单测），云端两次均为源码构建 |
| CB-04 | 原 PG 独立角色 / Schema | 取消 | 用户已取消 PG 采购；NoSQL 口径见 F |
| CB-05 | 统一登录 SSO | NOT_RUN | 本阶段未开发 |
| CB-06 | 云存储隔离 | NOT_RUN | 本阶段未开发 |
| CB-07 | CAM / 运行时凭证隔离 | 部分 | EnvParams={} 实测；凭证化客户端越权未测 |
| CB-08 | 停用/启用全入口 | NOT_RUN | 已发现网关 5 路由均无鉴权，需后续处理 |
| CB-09 | 完整任务中断恢复（云 API 对账） | 部分 | 过期租约恢复已真实通过；API 成功但写库失败/Worker 重启对账未做 |
| CB-10 | 升级回滚与数据恢复 | NOT_RUN | 未部署多版本回滚演练 |
| CB-11 | 大文件直传 | NOT_RUN | 未开发 |
| CB-12 | 成本配额实测 | PASS | DEV-000.1 新增 0.83 点 ≈ 0.00083 元；DEV-000.2 未精确归因 |

## I. DEV-000.3 缺陷修复与工程收敛（V0.0.4-alpha）

状态严格区分本地测试与真实云端。本地测试均为真实执行，非 Mock 冒充云端。

| ID | 项 | 状态 | 证据 |
|---|---|---|---|
| V3-01 | 架构冻结（CloudBase First / NoSQL First / App Router / Manifest+.npkg / Repository / Gateway / 独立 Worker / Provider） | PASS | 本轮未按用户要求新增产品功能、未研究 PostgreSQL、未改生产服务 |
| V3-02 | BUG-001 `DescribeCloudRunServerDetail` 官方字段解析 | PASS（本地） | Provider 单测含 `BaseInfo/ServerConfig/OnlineVersionInfos` |
| V3-03 | BUG-002 `DescribeServerManageTask` 补 `ServerName` | PASS（本地） | 单测断言强制 ServerName |
| V3-04 | BUG-003 日志接口 `RunId` + 字符串数组 + 构建/运行日志分离 | PASS（本地） | 单测含脱敏与 kind 区分 |
| V3-05 | BUG-004 TC3 临时凭证 token / 超时 / 重试 / 脱敏 | PASS（本地） | 单测含 `x-tc-token`、超时重试、脱敏 |
| V3-06 | BUG-005 受限写授权逐维闸门 | PASS（本地） | 单测逐维度拒绝；`extra` 不转发 |
| V3-07 | BUG-006 Provider 与独立 Worker 连接 | PASS（本地） | `worker.test.mjs` 5/5 直调 Provider 方法 |
| V3-08 | BUG-007 镜像仓库白名单 + 可信摘要 | PASS（本地） | digest 不匹配/非白名单拒绝 |
| V3-09 | BUG-008 版本统一 `0.0.4-alpha` | PASS | 全工程 grep 核对 |
| V3-10 | BUG-009 异步 effect `await` + 分阶段推进 + 版本/健康检查 | PASS（本地） | `nosql-engine.test.mjs`：延迟/失败/超时/迟到完成、未知状态/版本不符/健康检查失败 |
| V3-11 | BUG-010 事务内仅 `doc` + 确定性幂等 ID + 完整 requestHash | PASS（本地） | `nosql-provider.test.mjs`：事务 where 抛错、真并行同键/同实例冲突、requestHash 冲突 |
| V3-12 | BUG-011 实例级互斥 + 租约/fencing + 续期 + 过期拒绝 | PASS（本地） | 真 `Promise.all` 并发、续期、相同 owner 异 token 拒绝、过期 token 不能提交 |
| V3-13 | BUG-012 Data Gateway 平台核心集合禁授权/禁访问 + 字段/运算符白名单 + 归属不可改 + 令牌轮换 | PASS（本地） | `data-gateway.test.mjs` 18/18 |
| V3-14 | BUG-013 SDK 纳入运行模块 + 独立 Worker 工程 + frozen install | PASS | `pnpm install --frozen-lockfile` / typecheck / build / SDK 加载通过 |
| V3-15 | BUG-014 幂等摘要/字段白名单/分页/审计异常/脱敏/超时边界/云端标识持久化 | PASS（本地） | 对应单测全通过 |
| V3-16 | 本地全量测试 | PASS | test:local 99/99、test:worker 5/5、test:schema 16/16、typecheck、build |
| V3-17 | 正式 NoSQL 模块云端集成验收（L3） | BLOCKED | 需项目自身代码注入数据库凭证，本机无凭证；证据 `nosql-integration-report.md` |
| V3-18 | 层级① WorkBuddy 工具部署 `next-platform-poc-managed` | PASS | TaskId 2834294=finished，版本 001 normal/FlowRatio=100，HTTP health/首页/静态资源全 200；证据 `worker-managed-deployment-report.md` 第 8 节 |
| V3-18b | 层级②/③ 项目代码自主部署（本地 Worker / 云端 Worker） | BLOCKED | 用户选择工具通道，未注入凭证；本机无云凭证，不主张此项 |
| V3-18c | 真实云端响应驱动的 BUG-001 二次修复（字符串 FlowRatio） | PASS | 真实 `DescribeCloudRunServerDetail` 响应喂给 Provider.getStatus，发现并修复 `flowRatio:null`，补回归单测，复验全字段 PASS；层级=真实响应+项目代码解析（非自主云 API 调用） |
| V3-19 | 受限客户端凭证越权 / 环境级身份泄漏验证 | BLOCKED | 需授权签发受限测试身份；证据 `runtime-credential-isolation-report.md` |
| V3-20 | 真实云端写操作保护 | PASS | 仅新建 `next-platform-poc-managed`；`next-platform-poc`（版本002）与 `xavier-lab-v3`（版本008）复核完全未变；未输出密钥 |

## 汇总

- **PASS**：本地 14 项、环境 13 组/项、矩阵 3 项、部署 9 项、CB-01/02 主要项、NoSQL 真实验收 18 项（其中 1 项为研究 PASS）、实现契约 6 项、成本 1 项；DEV-000.3 新增本地修复与构建 15 项 + 层级①真实部署 1 项 + 真实响应驱动缺陷修复 1 项 + 保护 1 项。
- **部分**：M-03（tcbr CAM 映射）、CB-02.5/6、A-04（Provider 写链路凭证边界）、CB-07、CB-09。
- **BLOCKED**：N-17（凭证化客户端越权）；DEV-000.3 的 V3-17（NoSQL 正式模块云端集成）、V3-18b（项目代码自主部署②③）、V3-19（受限凭证越权）——均需凭证注入路径，本轮用户选择工具通道，本机无云凭证。
- **取消 / NOT_RUN**：原 PG 口径 CB-04 已取消；CB-03、CB-05、CB-06、CB-08、CB-10、CB-11 等未执行。
- **FAIL**：0 项未解决失败。
- **新增云资源**：DEV-000.1 新增 1 个云托管服务 + 1 版本 + 1 镜像；DEV-000.2 新增 1 个版本 + 1 镜像、4 个 `np_*` 集合、1 个临时探针云函数 `np-probe`。DEV-000.3 新增 1 个云托管服务 `next-platform-poc-managed` + 版本 001 + 1 镜像（经用户授权、层级①工具部署，0.25C/0.5G、Min=0/Max=1）。未新建环境/套餐，未触碰 `xavier-lab-v3` 与 `next-platform-poc`，未输出任何密钥。
- **部分**：M-03（tcbr CAM 映射）、CB-02.5/6、A-04（Provider 写链路凭证边界）、CB-07、CB-09。
- **BLOCKED**：N-17（凭证化客户端越权，需授权签发受限凭证）。
- **取消 / NOT_RUN**：原 PG 口径 CB-04 已取消；CB-03、CB-05、CB-06、CB-08、CB-10、CB-11 等未执行。
- **FAIL**：0 项未解决失败。
- **新增云资源**：DEV-000.1 新增 1 个云托管服务 + 1 版本 + 1 镜像；DEV-000.2 新增 1 个版本 + 1 镜像、4 个 `np_*` 集合、1 个临时探针云函数 `np-probe`。未新增环境/套餐，未触碰 `xavier-lab-v3`，未输出任何密钥。
