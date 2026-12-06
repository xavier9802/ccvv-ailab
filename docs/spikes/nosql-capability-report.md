# DEV-000.2 · CloudBase NoSQL 真实能力测试报告

日期：2026-12-04 | 环境：`wzlf-d7g4e7sjb5570d346`（个人版、遗留 NoSQL、`ap-shanghai`） | 判定：**全部核心能力已在真实云端验证通过；无 Mock、无官方文档替代。**

## 0. 测试边界与资源变更

- 未修改、未覆盖、未删除任何 `xavier_cms_*` 业务集合或业务文档。
- 未创建新环境、未升级套餐、未扩大权限、未触碰 `xavier-lab-v3`。
- 新创建 4 个平台自有集合：`np_jobs`、`np_instances`、`np_locks`、`np_audit_logs`，权限均设为 `ADMINONLY`。
- 新创建临时事件云函数 `np-probe`（Nodejs20.19 / 256 MB / 60 s），源码在 `tests/cloudbase/functions/np-probe/`，运行时自动读取云函数鉴权信息，**源码与环境配置中无 secretId / secretKey / API Key**。
- 测试产生的平台文档保留在 `np_*` 集合中，便于复核；如后续需要清空，应由人工确认后只删测试文档，不删集合本身。

## 1. 集合与索引

| 集合 | 创建结果 | 权限 | 唯一索引 |
|---|---|---|---|
| `np_jobs` | PASS | `ADMINONLY` | `idx_np_jobs_jobId`、`idx_np_jobs_idempotencyKey` |
| `np_instances` | PASS | `ADMINONLY` | `idx_np_instances_instanceId` |
| `np_locks` | PASS | `ADMINONLY` | `_id`（文档主键） |
| `np_audit_logs` | PASS | `ADMINONLY` | `idx_np_audit_logs_eventId` |

索引列表实测返回 `Unique: true`。关键请求 ID：

- 创建集合：`d3990a2e-082b-473e-92cc-3e4a634d22a1`、`38001453-26a1-449f-a542-edd0e524d0fe`、`5fb94e36-301e-445b-a163-262bd6385acd`、`0ed09ebc-1497-489d-89e0-c44353e59a0f`
- 创建索引：`d344d6ad-d4e8-4ecd-9932-25ddaeebaa3a`、`07d02044-45d9-47a7-b76b-4ee7bcc6249f`、`814c1a01-cf42-46b7-a527-9a7c9057d5bf`
- 索引复核：`faf5552b-2afe-4689-80d9-37149438e7ba`、`d1baec30-3bae-4c8f-ae7b-426473cda119`、`a4a8cbbd-8ff6-4bdf-9d44-ff4396faec38`
- 权限复核：`cdfd3426-c3cd-443f-8efd-9e1b632fc5d2`

## 2. 唯一索引与幂等冲突（PASS）

### 2.1 管理端重复写入被真实阻断

先插入：

```json
{"jobId":"job-unique-probe-20261204-001","idempotencyKey":"idem-unique-probe-20261204-001"}
```

再用**不同 jobId、相同 idempotencyKey** 插入，云端返回真实错误：

```text
[PutItem] multiple write errors: [{write errors: [{E11000 duplicate key error collection: tnt-2op3mjtiu.np_jobs index: idx_np_jobs_idempotencyKey dup key: { idempotencyKey: "idem-unique-probe-20261204-001" }}]}, {<nil>}]
```

随后只读查询确认 `total=1`，没有产生第二条任务。

- 首次插入请求 ID：`6ba9bfe3-8fdc-4214-8bd2-2239dbbbfc0a`
- 冲突写入请求 ID：`7dd6f27a-1bc4-4a57-998b-2eb6e6b90807`
- 回读请求 ID：`3db8dd7d-171c-4854-b991-bdf6285af207`

### 2.2 并发幂等入队（PASS）

两个并行云函数请求使用相同 `idempotencyKey=idem-20261204-concurrent-a`：

| 调用 | 返回 |
|---|---|
| `a8c11bdd-3dc9-48e4-adfe-c42e3194f7d5` | `created=true`, `jobId=job-idem-20261204-concurrent-a` |
| `27ec382d-b9d0-4481-84a3-49599d01bcc2` | `created=false`, 同一 `jobId` |

回读 `d4df8abb-3171-4131-8ec0-5d42af6b5e66` 确认集合中只有一条该幂等键的任务。结论：任务入队可做到并发幂等，唯一索引是最后一道防线。

## 3. 数据持久化（PASS）

所有回读都通过**独立的 MCP 管理端调用**完成，与写入调用不共享内存或事务上下文：

- 唯一索引测试的文档在冲突写入后仍可回读，字段完整。
- 事务提交的 job 与 audit 两条文档在云函数返回后，用两次独立查询分别读到。
- 租约锁、恢复后的任务状态均在后续独立请求中读到最新值。

结论：NoSQL 文档在真实云端持久化，不是 Mock 或进程内状态。

## 4. 多文档事务（PASS）

### 4.1 提交

云函数 `txnCommit` 在 `db.runTransaction` 中跨 `np_jobs` 与 `np_audit_logs` 各写一条文档：

```text
invoke RequestId: 2228a06b-b484-4e48-91c3-3f0ca7f8ce98
RetMsg: {"ok":true,"action":"txnCommit","result":{"committed":true,"jobId":"job-txn-commit-20261204-002","eventId":"evt-txn-commit-20261204-002"}}
```

独立回读：

- `np_jobs` 查询 `219acc1c-eebf-450d-b4f1-9f0f7e772c14`：命中 1 条，字段为平铺结构。
- `np_audit_logs` 查询 `3fe37f12-74ad-4f41-ba51-c07ccb57b502`：命中 1 条，字段为平铺结构。

### 4.2 回滚

云函数 `txnRollback` 在写入两条文档后主动抛错：

```text
invoke RequestId: 279f1990-b025-4820-a649-3735e8cc95cf
RetMsg: {"ok":true,"action":"txnRollback","rolledBack":true,"error":"INTENTIONAL_ROLLBACK"}
```

独立回读：

- `np_jobs` 查询 `02ae8d65-83c4-4953-b81f-0ec969bb0dd5`：`total=0`
- `np_audit_logs` 查询 `ada5fc79-7bfd-4f9e-930c-a2520bb8bb50`：`total=0`

结论：跨集合多文档事务提交与回滚均真实生效。

### 4.3 实测踩坑（已修复）

`@cloudbase/node-sdk` 4.2.1（基于 js-sdk v3）的 `transaction.collection().add()/update()` 接受**平铺对象**，不是旧版 `{ data: {...} }` 包装。首次按旧版文档写法提交后，事务返回成功但文档内容变成嵌套 `data` 字段；已删除两条异常测试文档并改为平铺写法，重测通过。该差异已固化在探针源码注释中，后续 Provider 必须采用平铺写法。

## 5. 并发锁 / 租约锁（PASS）

预置 `np_locks` 文档 `_id=lease-probe-20261204`，`expiresAt=0`。两个并行 `leaseAcquire` 请求：

| owner | token | 返回 |
|---|---|---|
| `worker-a` | `token-a-20261204` | `acquired=true`，`expiresAt=1796355218468` |
| `worker-b` | `token-b-20261204` | `acquired=false`, `reason=LOCK_HELD` |

请求 ID：`0657a2c4-d1d2-4d83-a1dc-d915704c7f6e`、`606319c5-c062-4990-9147-f62bd4d6e6e1`。

独立回读 `712ff71e-9229-4143-9601-e76bbdaeb2b1` 确认锁最终归属 `worker-a` / `token-a-20261204`。结论：租约锁在真实并发调用下只放行一个 worker，另一调用被明确拒绝，没有出现双写。

## 6. 异常恢复（PASS）

预置一个 `status=RUNNING`、`leaseExpiresAt=1796350000000`（已过期）的卡死任务。调用 `recoverStuck`：

```text
invoke RequestId: c2f00a6a-9da7-45f7-a636-aea39e567654
RetMsg: {"ok":true,"action":"recoverStuck","recovered":[{"jobId":"job-stuck-probe-20261204","status":"NEEDS_ATTENTION"}]}
```

独立回读：

- `np_jobs` 查询 `f0214263-f3c2-42db-95ca-4777811cd75c`：状态变为 `NEEDS_ATTENTION`，新增 `previousStatus=RUNNING`、`recoveryReason=LEASE_EXPIRED`。
- `np_audit_logs` 查询 `1bd5106e-df96-460a-b737-ea271e6f0698`：新增对应恢复审计事件。

结论：租约过期后的异常任务可被事务化恢复，并留下审计记录。

## 7. 费用与生产安全

- 调用 `queryEnv(usage)` 的当前计费周期总用量：`22820.18 / 40000` 资源点；`SCF=13933.92`、`EKS=5635.09`、`FLEXDB=28.78`、`Gateway=25.10`、`CLS=29.93`。请求 ID `c09f8389-d589-4223-b580-124c28074792`。
- 与 DEV-000.1 勘察基线相比，聚合用量有变化，但接口只提供模块/日粒度，**不能把差值精确归因到本次 NoSQL 测试**；本次未购买新资源，未升级套餐，云函数按既有 SCF 配额运行。
- 未读取或输出任何密钥；`xavier-lab-v3` 与 `forecastIngest` 均未改动。

## 8. 能力边界（来自实测 + 官方约束）

- 事务只能在服务端 Node SDK 中运行；浏览器普通应用不得持有数据库管理员凭证。
- 事务内禁止耗时云资源操作；部署/启停等真实云 API 调用必须在事务外执行，事务只持久化状态、幂等键、租约与审计。
- 官方文档声明事务执行不超过 10 秒，且事务内仅支持 `doc` 操作、不支持 `where`；本次未把这两条当Mock结论，后续 Provider 实现按最保守约束设计。
- 集合权限已设 `ADMINONLY`，但普通应用能否绕过 Data Gateway 直接访问其他集合仍需单独实测（见任务 #11）。
