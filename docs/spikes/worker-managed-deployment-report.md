# DEV-000.3 · 真实自主部署闭环报告

日期：2026-12-04 | 目标版本：V0.0.4-alpha | 目标测试服务：`next-platform-poc-managed`

## 0. 本轮执行结果摘要（2026-12-04 14:05~14:10，真实云端）

用户已授权并明确选择「改用 WorkBuddy 工具通道」执行云端写操作，授权范围覆盖全部三项。据此：

- **层级① WorkBuddy 工具部署：真实完成 PASS**。`next-platform-poc-managed` 已真实创建并部署到版本 001（TaskId 2834294=finished，BuildId 2616262061，RunId `multi_tenant_1xZMQIVaB15jik`）。
- **层级②/③ 项目代码自主部署：仍 BLOCKED**。用户未选择凭证注入路径（选择的是工具通道），本机无任何云凭证。按用户选择，本轮**不**声称项目代码自主部署成功。
- **真实云端验收 PASS**：服务详情、构建/运行日志、HTTP 健康检查（health 200 / 首页 200 动态 request-id / 静态资源 200）全部通过；生产服务 `xavier-lab-v3`（版本 008，UpdateTime 12-01 12:34:36）与 `next-platform-poc`（版本 002，UpdateTime 12-04 11:48:05）复核完全未变。
- **真实云端响应驱动的二次缺陷发现**：用工具抓取真实 `DescribeCloudRunServerDetail` 原始响应，喂给项目 `CloudBaseDeploymentProvider.getStatus()`，发现 tcbr 返回 `FlowRatio:"100"`（字符串）被旧的 `Number.isFinite` 判为 null。已修复（`num()` 兼容数字字符串）并补回归单测，真实响应复验 PASS。该修复已纳入 BUG-001。**注意：这是"真实云端响应 + 项目代码解析"验证，不是项目代码自主发起云 API 调用。**

详细证据见下面各节。层级②/③的授权清单与执行条件保持不变。

## 1. 三种部署层级必须严格区分

用户明确要求区分以下三种部署，不得混淆：

| 层级 | 定义 | 本轮状态 | 证据 |
|---|---|---|---|
| ① WorkBuddy 工具部署 | 由 WorkBuddy 内置 `manageCloudRun deploy` 工具调用云端管理接口 | **本轮真实完成（DEV-000.3）** | `next-platform-poc-managed` 版本 001：TaskId 2834294=finished，BuildId 2616262061，RunId `multi_tenant_1xZMQIVaB15jik`，镜像 CCR `.../ca-irvimuli_next-platform-poc-managed:next-platform-poc-managed-001-20261204140543`。历史 `next-platform-poc` 版本 001/002 亦属此层。**不计入项目代码自主部署成果** |
| ② 本地 Worker 自主部署 | 由项目自身 `services/deployment-worker/index.mjs` 在本地运行，经正式 `CloudBaseDeploymentProvider` 用项目代码调用云端管理接口 | **代码就绪，真实执行 BLOCKED** | Worker 直调 Provider 链路已通过 5 项本地单测；真实云端执行需注入 CAM 临时凭证 + 受限写 grant |
| ③ 云端 Worker 自主部署 | Worker 部署到云端后，用环境内注入的受限身份自主部署目标服务 | **BLOCKED** | 需先完成②，且需云端 Worker 运行身份与写凭证注入通道 |
| ②/③ 的 Mock 层 | Fake Provider 驱动的分阶段部署 | **PASS（本地，非云端）** | `worker.test.mjs` 5/5：直调 `CreateCloudRunServer/DescribeServerManageTask/DescribeCloudRunServerDetail`，`runOnce/runLoop` 推进到 DONE |

**本轮未用 WorkBuddy 工具代替项目代码完成②或③。** 历史上通过 WorkBuddy 工具部署的是 `next-platform-poc`，与本轮目标服务 `next-platform-poc-managed` 不同，且写入动作不属于项目代码自主调用。

## 2. 已就绪的自主部署代码链路

标准 Manifest → NoSQL 任务持久化（`np_jobs`）→ 实例级租约（`instance:<instanceId>`）→ Deployment Worker → `CloudBaseDeploymentProvider` → 云端创建/部署 → 真实状态查询 → 版本校验 → HTTPS 健康检查 → NoSQL 状态提交。

- `services/deployment-worker/index.mjs`：`createDeploymentWorker` 组合正式 Provider + Engine + NoSQL；`createCloudBaseEffectAdapter` 把 `inspect/submit/status/health/ensure` 映射到 Provider 真实方法；`runOnce/runLoop` 驱动任务分阶段推进。
- `packages/providers/cloudbase-deployment.mjs`：官方 tcbr v2022-02-17 契约，TC3 签名 + 官方 SDK transport（`tencentcloud-sdk-nodejs-tcbr@4.1.353`），写操作受限 grant 闸门。
- 安全边界：凭证由受控执行层构造参数注入，不可枚举，不进 DTO、源码、镜像、日志；`input.extra` 不转发；镜像仓库白名单 + `@sha256:` 可信摘要强制。

## 3. 本机云凭证核查（真实）

| 检查项 | 结果 |
|---|---|
| 环境变量 `TENCENTCLOUD_SECRET_ID/SECRET_KEY/TOKEN` | 未设置 |
| 环境变量 `CLOUDBASE_ENV_ID` | 未设置 |
| `~/.tccli/default.credential` | 不存在 |
| `~/.cloudbase/auth.json`、`~/.config/cloudbase/auth.json` | 不存在 |
| 工程内凭证文件 | 仅 `.env.example` 模板，无实际值 |
| 用户约束 | 不提供明文密钥 |

结论：`CloudBaseDeploymentProvider` 与 `CloudBaseNoSQLProvider` 的写方法默认拒绝闸门会正确拒绝一切写操作。这是设计的安全行为，不是缺陷。要执行真实自主部署，必须由受控执行层注入凭证。

## 4. 未发生的云端写操作（保护性声明）

- 未创建 `next-platform-poc-managed` 服务。
- 未覆盖 `next-platform-poc` 或生产服务 `xavier-lab-v3`。
- 未修改任何云托管配置、版本、域名或权限。
- 未签发 API Key、未创建 CAM 用户、未升级套餐、未输出任何密钥。

## 5. 目标资源配置（拟执行，未执行）

- 环境：`wzlf-d7g4e7sjb5570d346`，地域 `ap-shanghai`。
- 规格：0.25C / 0.5G，Min=0 / Max=1（缩容到零），Port 3000，EnvParams 不含密钥。
- 写授权范围：仅 `serverName=next-platform-poc-managed`；镜像白名单 + 可信摘要；费用仍受用户先前授权 `<0.1 元` 约束。

## 6. 一次性授权清单（需用户确认，不索取明文密钥）

要执行②本地 Worker 自主部署、③云端 Worker 自主部署与 L3 正式模块云端集成验收，需用户一次性授权以下事项。凭证请通过受控执行层/平台注入，**不要发送到聊天窗口**：

1. **专用部署身份**：授权一个专用 Deployment Worker 身份（CAM 子账号或等价角色），通过平台注入临时凭证（`secretId/secretKey/token`）。最小权限，仅覆盖目标环境。
2. **目标环境范围**：仅 `wzlf-d7g4e7sjb5570d346`（ap-shanghai），且仅限目标服务 `next-platform-poc-managed`。
3. **只读 API 权限**：`DescribeCloudRunServerDetail`、`DescribeServerManageTask`、`DescribeCloudRunProcessLog`、`DescribeCloudRunBuildLog`、`DescribeCloudRunServers`。
4. **受限写权限**：`CreateCloudRunServer`、`UpdateCloudRunServer`，仅在服务名、镜像 digest、资源规格、环境 ID 全部匹配时允许。
5. **受限写 grant token**：由运行时注入，字段 `envId/serverName/operation/taskId/imageUrl/resources/expiresAt/reason`；不进入聊天、源码或日志。
6. **NoSQL 数据面凭证**：一个仅能访问 `np_jobs/np_instances/np_locks/np_audit_logs` 的服务端数据库凭证，供正式 Provider 在服务端注入；**禁止**访问 `xavier_cms_*`。
7. **镜像仓库白名单**：授权可信仓库（如 `ccr.ccs.tencentyun.com`）及发行版本对应 `@sha256:` 摘要，或从已签名 Manifest 读取。
8. **资源与费用**：0.25C/0.5G、Min=0/Max=1，费用仍按 `<0.1 元` 上限执行；如需新增收费资源请先单独确认。
9. **受限测试身份（可选，用于补齐越权边界测试）**：授权签发一个受限客户端凭证，用于验证“持有有效凭证的业务应用是否越权”，不写入生产集合。

## 7. 授权后可执行的补测清单

授权到位后，按以下顺序真实执行并单独出报告：

1. 本地 Worker 自主部署 `next-platform-poc-managed`，走完整链路（②）。
2. 云端 Worker 自主部署（③）。
3. L3 正式模块云端集成验收（第 1 节矩阵全部项）。
4. 受限客户端凭证越权边界补测。
5. 云资源与成本复核。

本轮在这些授权到位前，相关项一律标注 **BLOCKED**。

## 8. 本轮层级①部署执行记录（真实，2026-12-04）

### 8.1 部署动作
- 工具：`manageCloudRun deploy`（层级①工具通道，非项目代码自主调用）。
- 部署目录：`/tmp/np-managed-deploy`（干净 staging，17 文件，仅含 web 构建所需文件；无 node_modules、无 .next、无凭证）。
- 目标：`next-platform-poc-managed`，container 型，源码构建。
- 配置：0.25C / 0.5G、Min=0 / Max=1、Port 3000、PUBLIC、EnvParams=`{}`、无 VpcConf、InternalAccess=close。
- 返回：BuildId 2616262061，TaskId 2834294，RunId `multi_tenant_1xZMQIVaB15jik`，deployAccepted=true。

### 8.2 构建与发布（真实日志）
- 构建日志：ZIP 检出 17 文件成功；`create_build_image : creating` → `check_build_image : succ`（14:07:09）。
- 发布任务：TaskId 2834294 = **finished**；CreateVersion finished（182s）、ReleaseVersion finished（3s）、FailReason 空。
- 运行日志：`create_eks_virtual_service : creating` → `check_eks_virtual_service : succ`（14:07:10）。
- 版本：`next-platform-poc-managed-001`，Status=**normal**，FlowRatio=**100**，HasTraffic=true，RequestId `bb53fd26-...`。
- 镜像：`ccr.ccs.tencentyun.com/tcb-100040808735-kkis/ca-irvimuli_next-platform-poc-managed:next-platform-poc-managed-001-20261204140543`。

### 8.3 HTTP 验收（真实请求）
| 项 | 结果 |
|---|---|
| `/api/health` | HTTP 200，0.438s，`{"status":"ok","scope":"liveness"}` |
| `/` 首页 | HTTP 200，0.384s，9475 bytes，动态 request-id `4b88e96d-169a-4af4-8a21-8ac57a11ebb7` |
| `/mark.svg` 静态资源 | HTTP 200 |

注：health 响应体 `service` 字段为源码硬编码的 `next-platform-poc`（非本服务名），属应用内容层面的小瑕疵，不影响部署链路验收；如实记录，未掩盖。

### 8.4 安全与隔离复核（真实查询）
| 服务 | 部署前 | 部署后 | 结论 |
|---|---|---|---|
| `xavier-lab-v3` | 版本 008 / UpdateTime 2026-12-01 12:34:36 / 0.5C1G Min1 | 版本 008 / UpdateTime 2026-12-01 12:34:36 / 0.5C1G Min1 | 完全未变 |
| `next-platform-poc` | 版本 002 / UpdateTime 2026-12-04 11:48:05 | 版本 002 / UpdateTime 2026-12-04 11:48:05 | 完全未变 |
| `next-platform-poc-managed` | 不存在 | 新建版本 001 / normal / FlowRatio 100 | 本轮唯一新增 |

- 未修改任何既有服务配置/版本/域名/权限；未新建环境/套餐；未签发凭证；未输出密钥。
- EnvParams=`{}`，部署包与镜像无明文凭证。

### 8.5 真实云端响应驱动的缺陷发现（BUG-001 二次修复）
用 `callCloudApi(tcbr, DescribeCloudRunServerDetail)` 抓取 `next-platform-poc-managed` 的原始响应（RequestId `877332de-...`），以只读 transport 喂给项目 `CloudBaseDeploymentProvider.getStatus()`：
- 首次解析：serviceStatus=UNKNOWN、domain=null、config 全 null —— 经核查是测试 transport 包了多余的 `{data:...}` 层，**非实现缺陷**；修正为 `{Response: real}` 后重新验证。
- 二次解析：`flowRatio=null` —— **真实实现缺陷**：真实 tcbr 返回 `FlowRatio:"100"`（字符串），旧 `Number.isFinite` 判定失败。
- 修复：`num()` 兼容数字字符串，`flowRatio: num(v?.FlowRatio)`；补回归单测 `getStatus parses string FlowRatio from real tcbr response`。
- 复验：真实响应解析全字段 PASS（serviceStatus/domain/version/flowRatio=100/config/requestId）；全量回归 99/99 + 5/5 + 16/16 + typecheck + build 全绿。
- **层级标注**：此项为「真实云端响应 + 项目代码解析」验证，介于 L1 与 L3 之间；仍不构成项目代码自主发起云 API 调用的证明。

### 8.6 成本
- 本轮新增：1 个云托管服务 + 1 版本 + 1 镜像；Min=0（无请求时缩容到零，不产生计算费）。
- `queryEnv usage`：当前计费周期（11-11~12-11）总用量 23034.28 / 40000 点，EKS 5758.59、Gateway 25.47。用量接口只提供模块/日粒度，**不能把差值精确归因到本轮部署**，故不编造精确数字；已知新增项均在用户授权的 `<0.1 元` 边界内。

### 8.7 本轮结论（严格层级）
- 层级①（WorkBuddy 工具部署）：**真实 PASS**，目标服务 `next-platform-poc-managed` 已上线并通过 HTTP 验收。
- 层级②/③（项目代码自主部署）：**BLOCKED**，需凭证注入路径；本轮用户选择工具通道，未主张此项。
- 正式 Provider 官方契约解析：借真实云端响应验证并修复了 1 个真实缺陷（字符串 FlowRatio），验证层级为「真实响应 + 项目代码」，非自主云 API 调用。
- L3 正式模块云端集成验收（NoSQL 事务/并发/租约/越权）：仍 **BLOCKED**，需数据库管理凭证。
