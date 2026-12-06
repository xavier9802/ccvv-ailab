# Next Platform 0.1.0-alpha · 验证记录

本轮独立执行环境：Node.js v22.16.0。由 V0.0.4 工程包直接演进。未连接腾讯云账户，未操作云资源。

| 检查 | 结果 | 证据 / 说明 |
| --- | --- | --- |
| Node.js 单元/集成测试 | PARTIAL | 112 项，111 PASS，1 FAIL（缺少 `tencentcloud-sdk-nodejs-tcbr`；环境无法安装依赖） |
| 新增产品业务测试 | PASS | 12/12，直接调用真实 API handler + 本地持久化 Repository；含 SDK 形状的模拟 NoSQL 测试，不是云端实测 |
| 新增 Engine 幂等回归 | PASS | 完整请求发生变化时拒绝复用旧任务 |
| JSON Schema | PASS | 16/16，Python jsonschema |
| TS/TSX 语法转译 | PASS | 12 文件无语法转译错误，不等于完整 TypeScript typecheck |
| 锁文件 importer 对照 | PASS | 5 个工作区依赖声明匹配；未执行 pnpm frozen install |
| 示例 .npkg 解包 | PASS | 实际 ZIP 文件使用 parser 读取 Manifest，并校验 CRC |
| npm 访问 | BLOCKED | EAI_AGAIN registry.npmjs.org；Corepack 不能下载 pnpm |
| 完整 typecheck、Next.js build、Docker 构建 | NOT_RUN | npm/依赖阻塞 |
| 浏览器页面运行截图 / E2E | NOT_RUN | 未构建 Next.js |
| CloudBase NoSQL 集成、权限隔离、HTTPS、生产认证 | NOT_RUN | 本版未连接真实环境 |
| 自主云端部署 | BLOCKED | 主站无云写操作，Worker CLI 禁用；旧实现仍处于隔离技术验证状态 |
| 正式业务 SSO / Data Gateway / 云存储 | NOT_RUN | 尚未作为产品能力接入 |

历史的真实云端测试结果仅见 `docs/spikes` 和 `docs/history/VALIDATION-v0.0.4.md`，不得视为本版测试通过。

## 发布门禁

先在联网构建环境完成全部依赖安装、typecheck、两个 Next.js 构建和自动化测试。再使用专用授权测试服务完成 CloudBase NoSQL 真实事务、数据隔离、运行时身份、重启持久化及管理员/普通用户越权测试。真实自主部署尚未通过全部安全门禁，禁止开启。

---

## 真实云端验收（V0.1.0-alpha · 本轮追加执行）

本轮在真实 CloudBase 环境 `wzlf-d7g4e7sjb5570d346`（ap-shanghai，个人版 NoSQL）完成构建与云端部署验收。上表为上传包原始状态（NOT_RUN），本节为实际执行结果，两者并存不互相覆盖。完整报告见 `docs/spikes/v010-cloudbase-acceptance.md`。

### 本地构建门禁（PASS）

| 检查 | 结果 | 证据 |
| --- | --- | --- |
| 锁定依赖安装 | PASS | `pnpm install --frozen-lockfile`，Node 22.23.1 / pnpm 10.11.0 |
| Node 单元/集成测试 | PASS | 112/112 |
| JSON Schema | PASS | 16/16 |
| 产品业务测试 | PASS | 12/12 |
| 完整 TypeScript typecheck | PASS | web + notes 两个工作区 `tsc --noEmit` |
| Next.js 构建 | PASS | web/apps 生产构建，路由表无 `/api/diag` |
| Turbopack 静态分析警告 | FIXED | `store.mjs` 的 `resolve()` 加 `/* turbopackIgnore: true */` |

### 本轮修复的实际缺陷（不改变产品架构）

1. **运行时凭证缺失**：容器型云托管不自动注入 CloudBase 数据面凭证，SDK 报 `MISSING_CREDENTIALS`。通过 CloudBase 官方 `CreateApiKey` 创建专用服务端 `api_key`（KeyId `9zR6Ib8sRiixVu3xBB1H5g`，7 天有效期），经 `serverConfig.EnvParams` 的 `CLOUDBASE_APIKEY` 注入；`@cloudbase/node-sdk` 4.2.1 依赖的 js-sdk node 适配器自动读取该变量。未复用生产 `xavier-cms-server` Key。
2. **事务写缺陷**：`cloudStore.transact` 在事务内 `doc().set({_id, ...})` 因 `_id` 字段触发 `INVALID_PARAM`（本地事务探针分步定位：plain get OK / txn get OK / txn set 带 `_id` FAIL / 去掉 `_id` OK）。修复为事务内 `set({catalog:state})` 与 `set({...out.audit})`，去掉 `_id`，112/112 回归通过。
3. **临时诊断路由**：线上 003 版本含 `/api/diag`，已用干净源码重新部署 006 版本移除（`/api/diag` 现返回 404）。

### 真实云端产品功能与安全验收（PASS）

服务：`next-platform-core`，版本 `next-platform-core-006`，地址 `https://next-platform-core-346288-13-1342185344.sh.run.tcloudbase.com/`，TaskId 2837866 finished / FlowRatio=100。

| 检查 | 结果 | 证据 |
| --- | --- | --- |
| 门户访问 `/` | PASS | HTTP 200，真实截图 `np-core-v006-portal-published.png` |
| 管理后台 `/admin` | PASS | HTTP 200 登录页，登录后工作台截图 `np-core-v006-admin-loggedin.png` |
| 管理员登录 | PASS | 正确密码 200+Set-Cookie；错误密码 401 `LOGIN_FAILED_OR_RATE_LIMITED` |
| 应用接入 register | PASS | 200，应用 `com.xavier.notes` 入库，releases=1 |
| Manifest 导入 inspect | PASS | `.npkg` 解包成功，返回 manifest.id=com.xavier.notes、trust=UNVERIFIED |
| 发行版本 release | PASS | 200，v1.0.0→v1.1.0，releases=2 |
| 配置保存 config | PASS | 200，`{"siteName":"验收站","maxNotes":50}`；非法键 400 `UNKNOWN_CONFIG` |
| 发布/隐藏 visibility | PASS | 发布后公开列表出现应用，隐藏后消失 |
| 普通用户越权阻断 | PASS | viewer 账号 POST register 403 FORBIDDEN；viewer GET 无 admin 字段 |
| 匿名写阻断 | PASS | 匿名 POST register 403 FORBIDDEN |
| 跨域来源阻断 | PASS | 伪造 Origin 返回 403 ORIGIN_REJECTED |
| 自主部署引擎 | CONFIRMED_OFF | 全程 `managedEnabled=false` |
| 重启持久化 | PASS | 配置变更触发实例重启后，应用/版本/配置/用户/7 条审计全部从 NoSQL 恢复 |
| 核心集合隔离 | PASS | `np_catalog_v1`、`np_catalog_audit_v1` 均 ADMINONLY；匿名 HTTP API 读写均 401 MISSING_CREDENTIALS |
| 生产服务未受影响 | PASS | 未触碰 `xavier-lab-v3` / `next-platform-poc` / `next-platform-poc-managed`；未修改已有生产集合；未购买收费资源 |

### 已知安全边界（诚实标注）

服务端 `api_key` 是环境管理员级凭证，CloudBase 数据库安全规则对服务端 Key 不生效（官方文档明确）。因此"其他业务应用无法直连核心集合"的保证来自架构边界——**该 Key 仅注入平台核心服务的 EnvParams，从不分发给业务应用**；配合集合 ADMINONLY 与匿名 401 形成纵深。真正的"凭证化恶意应用越权"仍取决于凭证不外泄，不能仅靠集合命名或前端规则阻断。本项如实记录为"架构边界 + 匿名实测 PASS，服务端管理员凭证越权属凭证管理范畴"。

## V0.2.0-alpha 本轮独立验证（与上方历史 V0.1.0 证据分开）

- PASS：118 个 Node 测试中 117 个通过（新增路由测试 6/6），旧产品测试 12/12。
- BLOCKED：1 项真实 Tencent Cloud TCBR SDK 模块加载；当前环境未安装依赖，`ERR_MODULE_NOT_FOUND`。不删除或跳过该测试。
- PASS：Python JSON Schema 16/16；Starter 契约测试 3/3；18 个 TS/TSX 语法转译检查，非完整类型检查。
- PASS：平台 / DevKit / Starter 共享契约字节一致，Starter .npkg 由平台实际解包。
- NOT_RUN：pnpm 冻结安装、完整 TypeScript 检查、Next.js 构建、容器构建及浏览器运行。环境不能解析 GitHub/npm 网络地址，未独立验证依赖可获取性。
- NOT_RUN：新版本 CloudBase 部署、真实统一域名网关和端到端路径验证；未调用用户云账户。OPERATOR_CONFIRMED 仅人工记录。
- BLOCKED：云端自主网关写入、自主部署、跨应用 SSO、业务数据隔离。默认不开放。
- 决策：沿用既有 catalog 集合，在 app 文档内增加 route；无需新增集合，不改变历史数据。新 Starter 是平台样板衍生版本，非官方仓库完整 fork，不包含 Stripe、Postgres、团队账号模块及已验收的业务 NoSQL。
