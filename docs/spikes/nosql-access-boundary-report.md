# DEV-000.2 · NoSQL 越权访问阻断验证报告

日期：2026-12-04 | 环境：`wzlf-d7g4e7sjb5570d346` | 目标：验证普通业务应用能否绕过 Platform Data Gateway 直接读取/写入平台集合或既有业务集合。

## 1. 权限前提（真实查询）

| 集合 | 权限 | 证据 |
|---|---|---|
| `np_jobs` / `np_instances` / `np_locks` / `np_audit_logs` | `ADMINONLY` | `cdfd3426-c3cd-443f-8efd-9e1b632fc5d2` |
| `xavier_cms_projects` 等四个既有集合 | `ADMINONLY` | `9966f18f-f9da-4e14-a96b-3cad7bcf2001` |

`ADMINONLY` 表示客户端身份无读写权限；只有持管理凭证的服务端可访问。这不是仅靠 `np_` 命名隔离。

## 2. 匿名网关直连实测（PASS）

直接请求 CloudBase 文档数据库网关，不携带任何凭证：

### 2.1 读取平台集合

```text
GET https://<env>.api.tcloudbasegateway.com/v1/database/instances/(default)/databases/(default)/collections/np_jobs/documents?offset=0&limit=1
HTTP/1.1 401 Unauthorized
{"code":"MISSING_CREDENTIALS","message":"Credentials missing...","requestId":"0006fb79-86e5-4166-b646-c88a15b9a3d7"}
```

### 2.2 读取既有业务集合

```text
GET .../collections/xavier_cms_projects/documents?offset=0&limit=1
HTTP/1.1 401 Unauthorized
{"code":"MISSING_CREDENTIALS","message":"Credentials missing...","requestId":"879dc39d-d21a-45f8-97d1-3f0cd5891f8a"}
```

### 2.3 写入平台集合

```text
POST .../collections/np_jobs/documents
body: {"data":[{"jobId":"job-unauth-write-probe"}]}
HTTP/1.1 401 Unauthorized
{"code":"MISSING_CREDENTIALS","message":"Credentials missing...","requestId":"60ea9896-cdde-4329-bd3e-af61d4e6e35c"}
```

随后用管理端只读查询 `f2048187-8366-4d45-8f94-2bc44d49bc91` 确认 `job-unauth-write-probe` **未落库**。

### 2.4 本地 Web SDK 无凭证尝试

使用 `@cloudbase/js-sdk` 3.10.2 以 `init({ env })` 方式尝试读取 `np_jobs` 与 `xavier_cms_projects`，两次均返回 `MISSING_CREDENTIALS`，与 HTTP 直连结果一致。该脚本放在临时目录，未进入工程依赖，也未写入任何密钥。

## 3. 结论

1. **匿名 / 无管理凭证的业务应用无法绕过 Data Gateway 直接访问任何 `np_*` 或 `xavier_cms_*` 集合**；实测读写均被网关 401 拒绝。
2. 因此当前不存在“仅凭集合命名或前端规则”导致的匿名越权路径。
3. 权限边界依赖两点：集合 `ADMINONLY` + 网关凭证校验。二者缺一不可。
4. 仍需保留的安全约束：**普通应用不得持有 CloudBase API Key / secretId / secretKey 等管理凭证**。一旦管理凭证泄露给业务应用，`ADMINONLY` 将不再构成有效边界，应用可绕过 Platform Data Gateway。此项属于凭证管理风险，不能靠命名或前端规则补救。
5. 本轮**未**创建或读取 API Key，未创建测试用户，未修改既有权限，因此“持有有效客户端凭证的业务应用是否越权”未做真实测试；该测试需要用户另行授权签发受限客户端凭证。当前记录为**残留风险 / 需授权后补测**，而不是 PASS。

## 4. 对 Platform Data Gateway 的硬性要求

- 网关是唯一允许持有数据库管理凭证的可信服务端组件；凭证只存在于服务端运行时注入，不进入源码、镜像、前端变量或日志。
- 每次请求必须校验应用身份、操作类型、目标集合、字段/查询约束；集合授权表默认拒绝。
- 仅允许访问 Manifest 声明的集合；`np_locks`、`np_audit_logs` 等平台内部集合不对普通应用开放。
- 所有越权拒绝必须写审计日志；审计写入与业务状态变更应在同一事务内完成。
- 真实云资源操作（部署、启停、升级、卸载）不得放在数据库事务内；事务只管理任务状态、幂等键、租约与审计。
