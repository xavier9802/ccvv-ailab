# ADR-013 / ADR-014 · NoSQL First 与 Platform Data Gateway

- 状态：Accepted（DEV-000.2）
- 日期：2026-12-04
- 相关任务：DEV-000.2，交付版本 V0.0.3-alpha
- 对应规格：DEVELOPMENT.md 决策表 ADR-013（NoSQL First）与 ADR-014（Data Gateway 唯一数据入口）

## 背景

DEV-000.1 已确认当前唯一可用 CloudBase 环境 `wzlf-d7g4e7sjb5570d346` 是遗留 NoSQL 后端（`RuntimeMode=nosql`，`RuntimeBackends.postgresql=false`），且承载活跃业务 `xavier-lab-v3` 和 `xavier_cms_*` 集合。新建 PG 环境会带来额外套餐费用，并把 M1 门禁卡在环境采购上。

原规格以 CloudBase PG 模式、独立 Schema/角色和数据代理为主。用户随后明确要求架构调整为 NoSQL First，取消本轮 PG 采购，复用现有 NoSQL 环境，并禁止修改既有业务集合。

## 决策

1. 首期默认数据库为 CloudBase 原生 NoSQL 文档型数据库；保留 Repository 抽象，`CloudBaseNoSQLProvider` 为首期实现，`PostgreSQLProvider` 仅作为未来可选扩展。
2. 平台自有数据使用 `np_` 命名空间，首期集合：`np_jobs`、`np_instances`、`np_locks`、`np_audit_logs`；权限全部 `ADMINONLY`。现有 `xavier_cms_*` 集合只读快照，禁止修改。
3. 用多文档事务持久化任务状态与审计；用唯一索引保证幂等键与实例标识唯一；用租约锁处理并发；用过期租约恢复处理 Worker 异常。真实云资源操作必须在事务外。
4. 引入 `PlatformDataGateway` 作为普通应用访问数据库的唯一入口。普通应用不持有 CloudBase API Key / secretId / secretKey；网关执行应用身份验证、集合授权、租户范围校验和审计。
5. Manifest 增加 `database` 声明：`provider=cloudbase-nosql`、`schemaVersion`、集合与索引列表；平台保留集合不可由应用声明。
6. 所有能力以真实云端测试为验收依据；Mock 与官方文档说明只能辅助设计，不能作为通过证据。

## 真实证据

- 集合、唯一索引与权限创建/复核：`docs/spikes/nosql-capability-report.md`
- 跨集合事务提交与回滚、并发幂等、租约锁、异常恢复：同上
- 匿名直连读写被 401 阻断：`docs/spikes/nosql-access-boundary-report.md`
- 环境后端与现有集合快照：`docs/spikes/nosql-environment-snapshot.md`
- PG 可行性与成本背景：`docs/spikes/pg-environment-feasibility.md`

## 后果

### 正面

- 不新增付费环境，M1 不再被 PG 采购阻塞。
- 复用现有环境，DEV-000.1 的云托管服务与 DEV-000.2 的 NoSQL 能力处于同一真实环境。
- 事务、幂等、租约和审计模型已有真实证据，不是纸面设计。
- 普通应用默认无数据库管理权限，安全边界清晰。

### 代价与约束

- 传统 NoSQL 与未来 pgdoc/PG 在索引、事务 API、权限模型和数据迁移上存在差异，需保留迁移适配层（见后续迁移兼容性报告）。
- `ADMINONLY` 能阻断无凭证客户端，但若管理凭证泄露给业务应用，边界会失效；凭证管理成为硬性安全要求。
- 事务有时间与操作限制，不能包裹耗时云资源调用；任务引擎必须采用“云操作 + 事务状态提交”的分段模式。
- 凭证化客户端的越权测试未完成，因为签发 API Key 会扩大权限；该项记录为残留风险，需另行授权补测。
