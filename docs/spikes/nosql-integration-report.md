# DEV-000.3 · 正式 NoSQL 模块集成测试报告

日期：2026-12-04 | 目标版本：V0.0.4-alpha

本报告严格区分测试层级，禁止探针证据、本地测试冒充正式模块云端验收：

- **L1 本地单元测试**：FakeDB 驱动的正式模块，验证代码逻辑与并发语义（真实执行，非云端）。
- **L2 真实云端探针能力证据**：V0.0.3 使用独立探针云函数 `np-probe` 对 CloudBase 原生能力的实测（`nosql-capability-report.md`）。**探针仅证明底层能力存在，不能替代正式模块集成验收。**
- **L3 正式模块云端集成验收**：用 `CloudBaseNoSQLProvider` + `NoSQLDeploymentEngine` + `PlatformDataGateway` 直接连真实 CloudBase NoSQL 执行。**本轮状态 BLOCKED**（需项目自身代码注入数据库管理凭证，本机无凭证）。

## 1. 测试矩阵

| 验收项 | L1 本地正式模块 | L2 云端探针 | L3 正式模块云端 | 说明 |
|---|---|---|---|---|
| 正式 `createJob` 事务（事务内仅 `doc`） | PASS | 关联 PASS | BLOCKED | L1：FakeDB 事务 `where` 抛错，正式代码全走 `doc(_id)`；L2：V0.0.3 已证真实事务可用 |
| 相同幂等键并发创建 | PASS（真 `Promise.all`） | PASS | BLOCKED | L1：两个并行调用一个 `created=true`、一个 `false` |
| 不同幂等键操作同一实例 | PASS | PASS | BLOCKED | L1：第二个调用触发 `INSTANCE_ACTIVE_JOB` 冲突 |
| 幂等键对应不同 payload | PASS | NOT_RUN | BLOCKED | L1：完整 `requestHash` 不同则拒绝 `IDEMPOTENCY_CONFLICT` |
| 租约续期 `renewLease` | PASS | PASS | BLOCKED | L1：fencing token 单调递增、续期后有效期延长 |
| 过期执行令牌拒绝提交 | PASS | PASS | BLOCKED | L1：过期 token/fencing 不匹配时 `STALE_LEASE`，不能覆盖新结果 |
| Worker 重启后任务恢复 | PASS | 部分 | BLOCKED | L1：`recover` 先 `inspect` 真实资源，确认存在也只进 `NEEDS_ATTENTION` |
| 云端操作成功但数据库提交失败对账 | PASS（模拟） | NOT_RUN | BLOCKED | L1：模拟提交失败后状态不被误标成功；真实云端写中断需凭证 |
| 普通应用访问平台核心集合阻断 | PASS | PASS | BLOCKED | L1：`np_jobs/np_instances/np_locks/np_audit_logs` 禁授权禁访问；L2：匿名 401 |
| 普通应用访问其他应用业务集合阻断 | PASS | 部分 | BLOCKED | L1：跨 scope 拒绝；L2：匿名 401；**凭证化客户端越权未测（需授权签发受限凭证）** |

## 2. L1 本地正式模块测试结果（真实执行）

命令：`pnpm test:local`（98/98 PASS）、`pnpm test:worker`（5/5 PASS）、`pnpm test:schema`（16/16 PASS）。

- `tests/unit/nosql-provider.test.mjs`（15 项）：事务内 `where` 抛错、确定性幂等 ID、完整 `requestHash` 冲突、真并行同键/同实例互斥、租约续期、相同 owner 不同 token 拒绝、fencing 单调、过期 token 不能完成、活跃指针释放、`recoverExpiredLeases` resolutions、`listJobs/listAudit` 分页、非 `np_` 集合拒绝、schema 写授权。
- `tests/unit/nosql-engine.test.mjs`（15 项）：异步 effect 延迟完成后才成功、异步失败/超时/迟到结果、分阶段 `ACCEPTED→status→version→health→success`、未知状态/版本不符/健康检查失败不成功、`instance:` 租约资源、crash 后保留 RUNNING 与租约、recover 前 inspect。
- `tests/unit/data-gateway.test.mjs`（18 项）：平台核心集合禁授权/禁访问、跨应用业务集合阻断、令牌过期/撤销/轮换、字段/运算符白名单、归属字段不可改、原子归属校验、审计脱敏、分页限制。
- `tests/unit/worker.test.mjs`（5 项）：官方 SDK 模块加载与 transport 适配、无凭证拒绝启动、Worker 直调 `CreateCloudRunServer/DescribeServerManageTask/DescribeCloudRunServerDetail`、`runOnce/runLoop` 分阶段推进、`ResourceNotFound` 不误判存在。

## 3. L2 云端探针能力证据（继承 V0.0.3，非本轮正式模块）

以下为 V0.0.3 真实云端探针结论，本轮未重新执行，作为底层能力背景，**不作为 DEV-000.3 正式模块验收结论**：

- 4 个 `np_*` 集合均 `ADMINONLY`，唯一索引 `Unique=true`；唯一索引冲突返回 E11000。
- 跨集合多文档事务提交/回滚真实通过；并发幂等 `created=true/false`；租约互斥 `LOCK_HELD`；过期租约恢复转 `NEEDS_ATTENTION`。
- 匿名 HTTP 与 Web SDK 无凭证读写 `np_*`、`xavier_cms_*` 均被 401 `MISSING_CREDENTIALS` 阻断。

证据文件：`docs/spikes/nosql-capability-report.md`、`docs/spikes/nosql-access-boundary-report.md`、`docs/spikes/nosql-environment-snapshot.md`。

## 4. L3 阻塞原因（真实、非代码缺陷）

`CloudBaseNoSQLProvider` 的事务客户端由执行层注入（`createTrustedClient`），需 CloudBase 数据库管理凭证。本机核查结果：

- 环境变量：无 `TENCENTCLOUD_SECRET_ID/SECRET_KEY/TOKEN`、无 `CLOUDBASE_ENV_ID`。
- CLI 凭证文件：`~/.tccli`、`~/.cloudbase`、`~/.config/cloudbase` 均不存在。
- 工程内仅 `.env.example` 模板，无实际凭证。
- 用户约束：不提供明文密钥。

因此 L3 不能在本地真实执行。按用户要求，未用 WorkBuddy 内置工具的数据库写能力代替正式 Provider 完成该验收。

## 5. 结论与边界

- 正式模块的**代码正确性**已在 L1 充分验证（98 本地测试真实通过），BUG-009/010/011/012/014 的修复在本地层成立。
- 正式模块的**真实云端集成**为 BLOCKED，不是 FAIL，也不是 PASS。需在一次性授权后补测（见 `worker-managed-deployment-report.md` 第 6 节）。
- 本轮未创建/修改生产集合 `xavier_cms_*`，未触碰 `xavier-lab-v3`，未输出任何凭证。
