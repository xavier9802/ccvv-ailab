# DEV-000.2 · 传统 NoSQL → pgdoc 迁移兼容性研究

日期：2026-12-04 | 性质：**只读研究 / 设计输入，未创建 PG 环境，未启用 pgdoc，未迁移任何数据**

## 1. 结论摘要

传统 CloudBase NoSQL 文档型数据库与 CloudBase PostgreSQL 的 `pgdoc` Document 插件在**客户端 API 形态上高度兼容**，但**数据不会自动搬迁**，权限模型、承载范围、部分能力和硬性上限存在实质差异。

对 Next Platform 的含义：

- `CloudBaseNoSQLProvider` 基于文档 API 实现，迁移到 pgdoc 后应用层 CRUD/事务代码可大体复用。
- 但 `ADMINONLY` / CUSTOM 安全规则不能原样映射到 pgdoc；必须继续依赖 Platform Data Gateway 的服务端授权，或改用 pgdoc 基础权限 + 服务端校验。
- 迁移必须按集合导出 EJSON/JSON、分批导入 `pgdoc_data`，并重建索引；不能指望开启插件后自动切换数据。
- **当前 `wzlf` 环境不能做pgdoc 切换实验**：它是遗留 NoSQL 环境且承载 `xavier-lab-v3` 与 `xavier_cms_*` 生产数据；pgdoc 启用是环境级接管，会影响该环境所有文档数据库 HTTP API 请求。

## 2. 官方迁移路径

```text
传统 NoSQL 集合
  --导出(EJSON/JSON，按集合)--> 中间文件
  --在目标 PG 环境启用 pgdoc--> 创建 pgdoc/pgdoc_catalog/pgdoc_data/pgdoc_core/pgdoc_internal schema
  --通过 Document 编辑器/API 分批导入(每批≤1000)--> pgdoc_data schema
  --抽样校验 + 重建索引 + 应用验证--> 切换
```

关键约束：

1. `pgdoc` **不会自动搬迁**文档型数据库既有数据。
2. 启用 pgdoc 是**环境级行为**：若环境同时启用文档型数据库，所有文档数据库 HTTP API 请求改由 PostgreSQL 承载；启用前必须导出备份并确认影响范围。
3. 导入数据实际落在 `pgdoc_data` schema，不是 PostgreSQL 的 `public` schema；不要直接删除或修改任何 `pgdoc*` schema、表、例程和类型。
4. 迁移期间建议暂停写入，保留原文档库数据作为回滚依据；确认业务正常后再决定是否下线旧数据。
5. 文档与 PostgreSQL 表不是天然一一对应；需先决定集合与字段的映射策略。对 Next Platform，建议保留文档形态导入 `pgdoc_data`，不要拆成 public 关系表。

## 3. 兼容性矩阵

| 维度 | 传统 NoSQL（当前实测） | pgdoc（官方资料） | 对 Next Platform 的影响 |
|---|---|---|---|
| 客户端入口 | 文档数据库 HTTP API；JS/Node SDK | **域名与路径不变**，复用文档数据库 HTTP API | `CloudBaseNoSQLProvider` 的 API 层可复用 |
| SDK | Node SDK 4.x 事务用平铺对象（实测） | 支持小程序 SDK、Web JS SDK、`wx-server-sdk` 2.x/4.x、Node SDK v3 `/admin`、Node SDK v4 gateway `/v1` | 需继续固定 Node SDK 4.x 平铺写法；小程序端仍按各自的 `data` 包装 |
| 事务 | 实测跨 `np_jobs`/`np_audit_logs` 提交/回滚 PASS | 支持 `startTransaction`/`commit`/`rollback`/`runTransaction`，会话最长 **10 秒** | 任务模型无需重写；云资源操作仍必须在事务外 |
| 索引 | 实测单字段唯一索引 PASS | 支持单字段、组合、地理位置、唯一；单集合最多 64 个（含 `_id`），复合最多 32 键；正则查询不能用索引 | Manifest 的索引声明可迁移；需导入后重建/校验 |
| 权限 | 实测 `ADMINONLY`；传统模式可用 CUSTOM 安全规则 | pgdoc **只支持基础权限，不支持安全规则**；按 `_openid` 判定归属；直连 PG 时按 GRANT/RLS | 不能把安全规则当迁移资产；Data Gateway 服务端授权必须保留 |
| 数据大小 | 传统 NoSQL 自身限制 | 单文档 16 MiB；单次批量写 25,000 条；单次查询默认 50 MiB，经云 API 10 MiB；单请求游标 4096 页；导入每批 1000 条 | 审计与任务文档很小，不受影响；批量导出/导入需分批 |
| 不支持能力 | — | 跨请求游标、timeseries、clustered、change stream | 平台当前不依赖这些能力；未来设计需避开 |
| `_id` 与类型 | 当前实测使用字符串/生成 ID | pgdoc 支持 16/24 位 `_id`；NaN/Infinity 按标准 EJSON 返回；普通字段 `$oid` 同时匹配原生 ObjectId 与旧嵌入对象 | 迁移后兼容性更好，但需在抽样校验中覆盖 |
| 实时/备份 | 传统模式可用 watch / documentdb 回档（视环境配置） | PG 模式无 documentdb 级备份回档与实时数据库 `watch()`；实时监听用 `app.realtime()` | 若未来依赖这些能力，需重新设计，不可用旧假设 |
| 承载范围 | 当前环境 NoSQL 与已有业务共用 | pgdoc 接管环境级所有文档 API 请求 | 切换必须在独立新环境或经严格授权的维护窗口执行 |

## 4. Next Platform 迁移适配建议

### 4.1 可迁移资产

- `np_jobs`、`np_instances`、`np_locks`、`np_audit_logs` 四个平台集合。
- Manifest 中声明的业务集合（如 `np_app_notes`）。
- 唯一索引定义：`idx_np_jobs_jobId`、`idx_np_jobs_idempotencyKey`、`idx_np_instances_instanceId`、`idx_np_audit_logs_eventId` 等。

### 4.2 不可直接迁移 / 必须重建

- 集合权限与安全规则：pgdoc 不支持 CUSTOM 安全规则；改用基础权限 + Data Gateway 服务端校验。
- 租约锁中的 `expiresAt` 依赖数值时间，类型可保留，但迁移期间必须暂停 Worker，避免双写。
- 审计集合的不可变语义仍需由网关和数据库权限共同保证，不能靠 pgdoc 自动提供。
- 索引需在导入后按 Manifest/平台声明重建并校验 `Unique` 状态。

### 4.3 建议迁移流程

1. **冻结写入**：暂停平台 Worker 与 Data Gateway 写请求，记录冻结时间点。
2. **按集合导出**：只导出 `np_*` 与已授权应用集合；使用 EJSON 保留 ObjectId/Date 类型；逐集合校验文档数。
3. **备份与隔离**：保留原始 NoSQL 数据作为回滚依据；不触碰 `xavier_cms_*`。
4. **目标环境启用 pgdoc**：必须在独立 PG 环境或经用户授权的维护窗口；确认环境级接管影响范围。
5. **分批导入**：每批不超过 1000 条，导入到 `pgdoc_data`；记录每批结果与抽样数据。
6. **重建索引**：按 Manifest 与平台集合声明创建单字段/唯一/复合索引。
7. **功能验证**：用同一套集成测试验证幂等、租约、事务提交/回滚、越权阻断；仅文档支持不算通过。
8. **切换与回滚预案**：切换流量后观察；若失败，回退到原 NoSQL 端点与备份。

## 5. 当前状态与门禁

- 当前环境未开通 PostgreSQL，`RuntimeBackends.postgresql=false`；未启用 pgdoc。
- 本轮**未执行真实迁移**，原因是无目标 PG 环境且用户已取消 PG 采购计划。
- 因此本报告是兼容性设计与迁移 Runbook 输入，**不是迁移验收**；任何“已兼容 pgdoc”的说法都必须等真实迁移测试后再标记。
- 后续若启用 pgdoc，必须重新执行 `docs/spikes/nosql-capability-report.md` 与 `docs/spikes/nosql-access-boundary-report.md` 中的全部真实测试。

## 6. 参考资料

- 使用 pgdoc：https://docs.cloudbase.net/database/postgresql/pg-doc-usage
- pgdoc Document 插件：https://docs.cloudbase.net/database/postgresql/pg-doc
- 数据迁移：https://docs.cloudbase.net/database/postgresql/pg-doc-migration
- Web v3 Database API 概述：https://docs.cloudbase.net/api-reference/webv3/database
