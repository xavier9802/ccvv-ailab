# Next Platform V0.1.0-alpha · 真实 CloudBase 构建与部署验收报告

执行时间：2026-12-04
环境：`wzlf-d7g4e7sjb5570d346`（别名 wzlf，ap-shanghai，个人版，传统 NoSQL，RuntimeMode=nosql）
服务：`next-platform-core`（容器型云托管，Dockerfile 源码构建，端口 3000）
访问地址：https://next-platform-core-346288-13-1342185344.sh.run.tcloudbase.com/

## 1. 目标与边界

按用户任务书执行 V0.1.0-alpha 构建验证及 CloudBase 测试部署，覆盖 10 项要求：文档阅读、锁定依赖与构建测试、缺陷修复、NoSQL 集合初始化、云托管测试服务、管理员凭证配置、产品功能与越权验收、业务应用隔离验证、访问地址与截图、禁止项遵守。产品架构保持不变，registered 模式，managed 自主部署禁用。

## 2. 本地构建门禁

| 检查 | 结果 | 证据 |
| --- | --- | --- |
| `pnpm install --frozen-lockfile` | PASS | Node 22.23.1 / pnpm 10.11.0 |
| `pnpm test:local` | PASS | 112/112 |
| `pnpm test:schema` | PASS | 16/16 |
| `pnpm test:product` | PASS | 12/12 |
| `pnpm typecheck` | PASS | web + notes |
| `pnpm build:all` / web build | PASS | Next.js 16.5.0 Turbopack 生产构建 |
| Turbopack 警告修复 | FIXED | `store.mjs` resolve 加 `/* turbopackIgnore: true */` |

## 3. 云端初始化

- 集合 `np_catalog_v1`：创建，权限 ADMINONLY，写入固定 `_id=platform` 初始文档（catalog.schemaVersion=1，apps/users/attempts 空）。
- 集合 `np_catalog_audit_v1`：创建，权限 ADMINONLY，建立 `idx_createdAt_desc`（createdAt 降序）普通索引。
- 未修改任何已有生产集合。

## 4. 本轮修复的实际缺陷

### 4.1 运行时 CloudBase 数据面凭证缺失（BLOCKED → PASS）

现象：版本 003 部署后 `/api/platform` GET/POST 均 503，临时诊断路由（已移除）显示 SDK 报 `MISSING_CREDENTIALS`，容器内 `CLOUDBASE_APIKEY`/`TCB_ENV`/`TENCENTCLOUD_SECRETID` 等全部为空。根因：容器型云托管不自动注入 CloudBase 数据面凭证（函数型云托管才可通过 `context.extendedContext` 免签名）。

修复路径（利用已授权的 CloudBase 账号级凭证，不索要明文密钥）：
1. 通过官方管控面 `CreateApiKey`（service=tcb，version=2018-06-08）创建专用服务端 `api_key`：
   - KeyName `next-platform-core-v010-test`，KeyId `9zR6Ib8sRiixVu3xBB1H5g`，ExpireIn 604800（7 天，ExpireAt 2026-12-11）。
   - 未复用环境已有的生产 Key `xavier-cms-server`。
2. 经 `serverConfig.EnvParams` 的 `CLOUDBASE_APIKEY` 注入（MCP 工具对 EnvParams 加密传输）。
3. 验证：`@cloudbase/node-sdk` 4.2.1 依赖 `@cloudbase/js-sdk ~3.10.2`（实际 3.10.4），其 node 适配器读取 `CLOUDBASE_APIKEY`。本地探针实测：带该环境变量时 `np_catalog_v1` 读取 `READ_OK hasCatalog=true`，不带则失败。

结果：重新部署后 `/api/platform` GET 从 503 变为 200 `{"user":null,"apps":[]}`。

### 4.2 事务内 set 携带 _id 导致 INVALID_PARAM（功能缺陷 → PASS）

现象：管理员登录 POST 返回 503，而 GET 正常。本地用真实凭证复现并分步定位：
- plain `db.collection(C).doc(ID).get()` → OK
- `db.runTransaction(tx => tx.collection(C).doc(ID).get())` → OK
- 事务内 `doc(ID).set({_id:ID, catalog:state})` → **FAIL `INVALID_PARAM`**
- 事务内 `doc(ID).set({catalog:state})`（去掉 `_id`）→ OK
- 事务内 `doc(ID).update({catalog})` → OK
- 审计集合事务内 `set({id,...})`（无 `_id`）→ OK

根因：`store.mjs` 的 `cloudStore.transact` 在事务内对 catalog 与 audit 两个文档都写了 `_id`，CloudBase 传统 NoSQL 事务不接受该字段。

修复（`apps/platform-web/lib/store.mjs`）：
```js
// 修复前
await tx.collection(C).doc(ID).set({_id:ID,catalog:state});
if(out.audit)await tx.collection(A).doc(out.audit.id).set({_id:out.audit.id,...out.audit});
// 修复后
await tx.collection(C).doc(ID).set({catalog:state});
if(out.audit)await tx.collection(A).doc(out.audit.id).set({...out.audit});
```
修复后本地 112/112、typecheck、build 全通过。

### 4.3 诊断路由残留（清理 → PASS）

临时 `/api/diag` 曾随版本 003 上线。用干净 staging 源码（已删除 diag）重新部署版本 006，现 `/api/diag` 返回 404。

### 4.4 管理员凭证重置

原引导密码明文未留存（历史仅 `<随机强密码>` 占位）。因 root 管理员由 `bootstrap(env)` 从 `NP_ADMIN_PASSWORD_HASH` 动态构造，且 catalog 仍为初始空状态，故重新生成管理员密码（24 字符随机）与对应 scrypt+salt hash，经 `updateConfig` 全量替换 EnvParams（保留 session secret 与 API Key）。用 `passwordOK` 本地校验 hash 匹配，登录后实测成功。

## 5. 部署记录

| 版本 | TaskId | 状态 | 说明 |
| --- | --- | --- | --- |
| 003 | 2835058 | finished | 首次部署，含 diag 路由，数据库 503 |
| 004 | 2837766 | finished | 注入 CLOUDBASE_APIKEY，去 diag；数据库读取恢复 200 |
| 005 | 2837832 | configUpdating | updateConfig 重置管理员密码 hash |
| 006 | 2837866 | finished | 修复事务 set 缺陷，FlowRatio=100，最终验收版本 |

最终版本 006 镜像 `next-platform-core-006-20261204180542`（构建于 18:13，发布 18:15:50）。

## 6. 产品功能与安全验收结果

全部通过，明细见 `VALIDATION.md` 的"真实云端验收"章节。要点：

- 管理员登录 200 / 错误密码 401
- 应用接入、Manifest inspect（.npkg）、发行版本、配置保存、发布/隐藏 均 200
- 普通用户（viewer01）越权写 403，GET 无 admin 字段；匿名写 403；伪造 Origin 403
- 全程 `managedEnabled=false`，自主部署引擎 CONFIRMED_OFF
- 重启持久化：应用/版本/配置/用户/7 条审计全部从 NoSQL 恢复
- 核心集合 ADMINONLY + 匿名 401

## 7. 截图证据

| 文件 | 内容 |
| --- | --- |
| `np-core-v006-portal-published.png` | 公共门户，展示已发布应用卡片（Notes 样板应用 v1.1.0） |
| `np-core-v006-admin.png` | 管理后台登录页 |
| `np-core-v006-admin-loggedin.png` | 登录后工作台：已接入应用 1、发行记录 2、CloudBase/NoSQL 0.1.0-alpha、自主托管 0 |

## 8. 安全边界与已知限制（诚实标注）

- 服务端 `api_key` 为环境管理员级凭证，CloudBase 数据库安全规则对服务端 Key 不生效。核心集合"其他业务应用无法直连"的保证来自架构边界：该 Key 仅注入平台核心服务 EnvParams，从不分发给业务应用；配合 ADMINONLY + 匿名 401。凭证化恶意应用的越权属于凭证管理范畴，不能仅靠集合命名或前端规则阻断。
- 专用测试 Key 有效期 7 天（2026-12-11 到期），到期后需轮换或删除（KeyId `9zR6Ib8sRiixVu3xBB1H5g`）。
- 保持默认测试域名，未配置正式域名。
- 未开启自主部署引擎；registered 为唯一开放模式。

## 9. 禁止项遵守

未覆盖 `xavier-lab-v3` / `next-platform-poc` / `next-platform-poc-managed`；未修改已有生产集合；未购买收费资源（服务沿用现有环境）；未开启自主部署引擎。

## 10. 追加：实例常驻调整（2026-12-04 19:36）

验收后用户访问遇到 `503 Service Temporarily Unavailable`。排查结论：服务本身正常（health / 门户 / API 全部 200，连续 5 次 0.13~0.16s），503 是 `MinNum=0` 缩容到零后的冷启动瞬时响应（网关曾返回 `x-cloudbaserun-scale-timecost: 30000`，冷启动窗口内 nginx 返回 503）。

经用户明确授权，将 `next-platform-core` 的 `MinNum` 从 0 调整为 1（MaxNum 保持 1），热更新生效（UpdateTime 19:36:19），EnvParams 8 个变量完整保留，版本仍 normal / FlowRatio=100。调整后功能复验全部 200、稳定 0.13~0.21s。

注意：此调整意味着实例常驻，会产生持续费用（0.25C/0.5G），已超出最初"<0.1 元"的费用约束——属用户明确授权后的策略变更。若后续要恢复省钱模式，可再将 MinNum 改回 0，代价是重新引入冷启动 503。
