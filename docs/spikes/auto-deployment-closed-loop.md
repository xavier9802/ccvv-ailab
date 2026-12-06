# DEV-000.1 / DEV-000.2 · 应用自动部署最小闭环报告

日期：2026-12-04 | 结论：**Provider 代码闭环已实现并通过 49 项本地测试；真实云托管部署版本 001 / 002 均由 WorkBuddy 工具完成并通过云端验收（见 deployment/runtime 报告）。Provider 的只读 API 契约经 callCloudApi 真实环境验证；写操作未在 Provider 中执行（部署走 WorkBuddy 工具，凭证不进入应用侧）。DEV-000.2 已将任务持久化改为 NoSQL 事务/幂等/租约模型并真实测试。未使用 Mock 冒充真实云验收。**

## 1. 实现内容（基于现有 packages/providers 扩展，未另起炉灶）

新增 `packages/providers/cloudbase-deployment.mjs`，实现 `CloudBaseDeploymentProvider`，对齐 DEV-000.1 目标接口：

| 目标接口 | 实现方法 | 映射的真实 tcbr API | 状态 |
|---|---|---|---|
| `discover()` | `discover()` | `DescribeEnvBaseInfo` (tcbr 2022-02-17) | ✅ 契约实现 + 单测；真实 API 已由 callCloudApi 只读验证可用 |
| — | `listServices()` | `DescribeCloudRunServers` | ✅ 契约实现；真实 API 已只读验证返回数据 |
| `createService()` | `createService()` | `CreateCloudRunServer` | ⚙️ 契约实现（强制镜像 digest），写操作闸门默认拒绝 |
| `deploy()` | `deploy()` | `UpdateCloudRunServer` | ⚙️ 契约实现，写操作闸门默认拒绝 |
| `getOperationStatus()` | `getOperationStatus()` | `DescribeServerManageTask` | ✅ 契约实现 + 单测 |
| `getStatus()` | `getStatus()` | `DescribeCloudRunServerDetail` | ✅ 契约实现 + 单测 |
| `getLogs()` | `getLogs()` | `DescribeCloudRunProcessLog` | ✅ 契约实现 + 单测 |
| —（扩展） | `rollback()` | `SubmitServerRollback` | ⚙️ 契约实现，闸门默认拒绝 |
| —（扩展） | `deleteService()` | `DeleteCloudRunServer` | ⚙️ 契约实现，需 confirm=yes + 闸门 |

### 安全设计（对应架构原则）
- **默认拒绝**：所有写方法在无 `writeAuthToken` 且未调用 `authorizeWrites(token, reason)` 时抛出 `AUTHORIZATION_REQUIRED`，且**不发起任何云 API 调用**（单测验证 calls.length===0）。
- **凭证隔离**：secretId/secretKey 通过构造参数从受控执行层注入，定义为不可枚举属性，不进入 DTO、不写日志、不进源码。
- **不可变镜像**：`createService`/`deploy` 强制 `@sha256:` 64 位 digest，拒绝 `latest` 与占位符（CB-03）。
- **错误脱敏**：API 错误只暴露 Code/Message/RequestId/action，不回传原始响应。
- **TC3 签名**：内置 TC3-HMAC-SHA256 签名器，无第三方依赖，host 固定 `tcbr.tencentcloudapi.com`，版本固定 `2022-02-17`。

### 测试
- 新增 `tests/unit/cloudbase-provider.test.mjs`（10 项）：覆盖授权闸门、凭证脱敏、镜像 digest 强制、只读 API 参数装配、错误脱敏、配置项编码。
- 全部注入 `fake transport`，**不访问真实云 API**。
- DEV-000.1 阶段全套 `node --test` 为 29/29 PASS；DEV-000.2 最终全套为 **49/49 PASS**。

## 2. 自动部署闭环的 10 个步骤 vs 实际状态

| # | 步骤 | 状态 |
|---|---|---|
| 1 | 读取标准 Manifest | ✅ 已有 notes.manifest.json + schema 校验 16/16 |
| 2 | 校验身份/版本/运行要求 | ✅ semanticErrors + artifactErrors 单测通过 |
| 3 | 检查环境配额及授权 | ✅ 已勘察（积分 22759/40000）；授权闸门已实现 |
| 4 | 创建部署任务 | ✅ LocalEngine 任务模型 + 幂等/互斥单测通过 |
| 5 | 调用 CloudBase 管理接口 | ✅ 真实部署由 WorkBuddy `manageCloudRun deploy` 完成（用户授权）；Provider 写方法仍默认拒绝，未用于本次部署 |
| 6 | 获取真实部署状态 | ✅ getDeployLog/getProcessLog/queryCloudRun detail 取得真实状态（normal/FlowRatio 100） |
| 7 | 执行健康检查 | ✅ 云端 http-smoke PASS + health 200 + Server Action 回显 |
| 8 | 返回访问地址与实例信息 | ✅ 默认域名 2 个 + 版本/规格/实例配置全部取得 |
| 9 | 持久化任务记录 | ✅ DEV-000.1 LocalEngine fileStore（单进程 PoC）；DEV-000.2 `NoSQLDeploymentEngine` 已在真实 NoSQL 测试事务/幂等/租约/恢复 |
| 10 | 重复任务不创建重复资源 | ✅ 幂等键 + 实例互斥单测通过（Mock 层） |

## 3. 授权与执行路径（已闭环）

用户已明确授权：在 `wzlf` 环境以 Min=0/Max=1、0.25C/0.5G、仅默认域名、无业务数据部署 PoC，费用<0.1 元，不触碰 `xavier-lab-v3`。实际采用 WorkBuddy `manageCloudRun deploy`（A 类能力）完成部署，产出阶段三/四全部真实证据。

**为何不通过 Provider 执行写操作**：Provider 的写方法需注入 CAM 凭证（TC3 签名）。本次授权给的是 WorkBuddy 内置工具通道，并未授权在应用侧持有云管理凭证。按 ADR-005「普通业务应用不得持有云管理凭证」及最小权限原则，保留 Provider 写闸门默认拒绝是正确边界，不应为完成闭环而绕过。

## 4. 下一阶段（进入 M1 前需验证）

- 在专用 Deployment Worker 身份下，用最小权限 CAM 子账号实测 Provider 的 `authorizeWrites` → `createService` → `getOperationStatus` 全链路（需单独授权子账号与凭证注入方式）。
- CB-03 镜像 digest 部署、CB-09 真实云操作中断对账、CAM 最小权限边界。

## 5. DEV-000.2 V0.0.3-alpha 补充

- 任务持久化从本地文件/PG 设想改为 `np_jobs` / `np_instances` / `np_locks` / `np_audit_logs` 的 NoSQL 事务模型；云资源操作严格放在事务外。
- 真实云端已验证：唯一索引冲突、并发幂等入队、跨集合事务提交/回滚、租约互斥、过期租约恢复、匿名越权阻断。
- Manifest V0.2 增加 `database` 声明，`PlatformDataGateway` 成为普通应用访问数据的唯一入口。
- 代码重新部署为 `next-platform-poc-002`（TaskId 2832888，BuildId 2616227579），状态 normal / FlowRatio=100，官方 HTTP 冒烟 PASS。
- 仍未完成：Provider 端到端写链路（需专用 Worker 凭证）、digest 镜像云端部署、完整云 API 中断对账、凭证化客户端越权测试。

## 6. 明确禁止的行为声明

- 未使用 Mock Provider 冒充真实 CloudBase Provider：`CloudBaseDeploymentProvider` 是真实 tcbr 适配器，写操作因授权拒绝而非用 Mock 替代。
- 未将任何 Mock 测试结果标记为真实云端通过。
- 未通过应用侧 Provider 执行云资源写操作；真实部署由已授权 WorkBuddy 工具完成。
- 未修改或删除 `xavier-lab-v3`、`xavier_cms_*` 集合与业务数据；未新建环境或升级套餐。
