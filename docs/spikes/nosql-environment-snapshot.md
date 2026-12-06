# DEV-000.2 · 现有 CloudBase NoSQL 环境只读快照

时间：2026-12-04 | 环境：`wzlf-d7g4e7sjb5570d346`（别名 `wzlf`） | 方式：WorkBuddy 内置 CloudBase MCP 真实只读调用

## 1. 环境后端判定

| 项 | 实测值 |
|---|---|
| `RuntimeMode` | `nosql` |
| `RuntimeBackends` | `postgresql=false, nosql=true, mysql=false` |
| 数据库实例 | `tnt-2op3mjtiu`，状态 `RUNNING`，地域 `ap-shanghai` |
| 套餐 | 个人版 `baas_personal`，预付费，自动续费，到期 2027-11-11 23:59:59 |
| 云函数底座 | `scf`，默认 Node.js `Nodejs20.19` |
| 静态域名路由 | 已启用 |
| 结论 | 当前环境是遗留 NoSQL CloudBase 后端，**未开通 PostgreSQL**；DEV-000.2 按 NoSQL First 复用该环境 |

真实请求 ID：`43c960ce-ba20-4bf6-94c7-56957375f310`。

## 2. 集合清单（只读）

| 集合 | 文档数 | 数据大小 | 索引数 | 权限 |
|---|---:|---:|---:|---|
| `xavier_cms_login_limits` | 0 | 0 B | 2 | `ADMINONLY` |
| `xavier_cms_projects` | 4 | 8,486 B | 2 | `ADMINONLY` |
| `xavier_cms_sessions` | 1 | 199 B | 2 | `ADMINONLY` |
| `xavier_cms_settings` | 2 | 166 B | 2 | `ADMINONLY` |

- 集合总数：**4**。
- 当前**不存在**任何 `np_` 命名空间集合。
- `xavier_cms_projects` 的索引为 `_id_` 与 `_openid_1`，均为非唯一索引；`_openid_1` 自 2026-11-30 17:17:37 +08:00 起统计。
- **本次及后续测试均不修改、不删除、不读取业务文档内容**；上述集合仅作为只读快照记录。

真实请求 ID：集合列表 `6d25356d-ff45-4262-a0f9-fc86f842cfec`；集合详情 `be958e5c-c0c1-43b6-b2f0-8db3a308c29a`；索引列表 `e4de62b6-7a98-4cb3-b7fb-8277-a542f382a84a`。

## 3. 权限查询矛盾的解释

此前调用 `queryPermissions(action=listResourcePermissions, resourceType=noSqlDatabase)` 未传 `resourceIds`，返回：

```json
{"permissions":[],"total":0,"emptyReason":"NO_RESOURCE","rawError":"[DescribeResourcePermission] resources.empty"}
```

这**不是**“环境没有 NoSQL 资源”，而是该接口在此实现下要求显式资源列表。补传 `resourceIds` 后真实返回 8 条：

- 四个 `xavier_cms_*` 集合：`ADMINONLY`
- `np_jobs` / `np_instances` / `np_locks` / `np_audit_logs`：默认 `PRIVATE`

但 `checkCollection(np_jobs)` 实测 `exists=false`。因此 `np_*` 的 `PRIVATE` 只是**未创建集合时的默认权限视图**，不代表集合已存在，也不代表已写入任何数据。

真实请求 ID：批量权限 `9966f18f-f9da-4e14-a96b-3cad7bcf2001`；`np_jobs` 权限 `effd1cdc-aabf-4c8f-a929-c802aea247ff`；集合检查 `6e092c52-ec4a-4b4b-8277-a542f382a84a`。

## 4. 命名空间与隔离结论

1. `np_` 命名空间空闲，可安全用于 Next Platform 自身集合。
2. 现有业务集合均为 `ADMINONLY`，不应被平台普通应用身份访问。
3. 后续创建的 `np_*` 集合应保持服务端/管理端可控，普通业务应用不得直接持有数据库管理员凭证；数据访问必须经 Platform Data Gateway。
4. 本快照仅覆盖结构与权限，不把官方文档或 Mock 当作能力验收。事务、唯一索引、持久化、并发锁、越权阻断均需在后续 spike 中实测。
