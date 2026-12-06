# DEV-000.1 · CloudBase 管理能力验证矩阵

日期：2026-12-04 | 方法：官方文档核实 + WorkBuddy 内置工具只读实测 + `callCloudApi` 只读实测 | 结论：**程序化管理路径技术可行（tcbr v2022-02-17），但写操作因环境非空闲 + 费用未授权未实测。**

## 0. 核心区分（本报告最重要结论）

| 类别 | 含义 | 本次状态 |
|---|---|---|
| **A** | WorkBuddy 内置 CloudBase 工具可执行的操作（Agent 侧能力） | 已逐项核实，多数可用 |
| **B** | Next Platform 部署到 CloudBase 后，其服务端代码（Deployment Worker）通过腾讯云官方 SDK 直接调用的管理 API | **技术路径已证实存在**（tcbr v20220217 SDK 覆盖全语言），但**授权与真实写调用未验证** |
| **C** | 只能通过腾讯云控制台人工完成的操作 | 少数（如新购套餐、环境创建/销毁审批、自定义域名证书/备案） |

**绝不能因为 WorkBuddy（A）能执行某部署操作，就认定 Next Platform 自身（B）也能自动完成。** 本报告对每项分别标注。

## 1. 产品归属澄清（关键风险点）

- 腾讯云产品 **876**（云开发 CloudBase）的 API 概览页 `https://cloud.tencent.com/document/product/876/126824` 中，**所有云托管接口的链接都跳转到产品 1243**（微信云托管 / 独立云托管）的文档页。
- 实际请求域名统一为 **`tcbr.tencentcloudapi.com`**，API 版本 **`2022-02-17`**。
- WorkBuddy `callCloudApi` 工具明确说明：云托管统一走 `tcbr` service；旧 `tcb` 小租户接口 `CreateCloudBaseRunResource` 等**已禁用**。
- **结论**：云托管管理 API 归属 `tcbr`（产品 1243 域名 + 版本 2022-02-17），作用于云开发环境的云托管资源。DEV-000 原报告「不能混用未经验证接口」的担忧已澄清——**用 tcbr + 2022-02-17 是正确路径**，本次通过 `callCloudApi(service=tcbr, version=2022-02-17)` 实际调用 `DescribeCloudRunServers` / `DescribeEnvBaseInfo` 成功返回真实数据即为证据。

## 2. 管理能力矩阵

图例：A=WorkBuddy 工具；B=Next Platform 服务端 SDK；C=仅控制台。✅ 实测通过 / ⚙️ 工具或 API 存在但未实测（需授权）/ ⛔ 不支持或禁止。

| # | 能力 | 官方接口 / 工具 | 产品/版本 | 类别 | CAM 权限（待最终确认） | 异步 | 实际验证 |
|---|---|---|---|---|---|---|---|
| 1 | 查询环境信息 | `DescribeEnvs`(tcb) / `queryEnv` | tcb 2018-06-08 | A+B | `tcb:DescribeEnvs` | 否 | ✅ A 实测；B callCloudApi 实测（见注1） |
| 2 | 查询云托管环境 | `DescribeCloudRunEnvs` / `DescribeEnvBaseInfo` | tcbr 2022-02-17 | A+B | `tcbr:*`（映射待确认） | 否 | ✅ B 实测返回真实数据 |
| 3 | 查询云托管服务列表 | `DescribeCloudRunServers` / `queryCloudRun list` | tcbr 2022-02-17 | A+B | `tcbr:DescribeCloudRunServers` | 否 | ✅ A、B 均实测 |
| 4 | 查询服务详情 | `DescribeCloudRunServerDetail` / `queryCloudRun detail` | tcbr 2022-02-17 | A+B | 映射待确认 | 否 | ✅ A 实测 |
| 5 | 创建云托管服务 | `CreateCloudRunServer` / `manageCloudRun deploy` | tcbr 2022-02-17 | A+B | `tcbr:CreateCloudRunServer` | 返回 TaskId | ⚙️ 接口/工具存在；写操作未授权未执行 |
| 6 | 从源码部署 | `DeployType=package` + `DescribeCloudBaseBuildService`（上传链接）/ `manageCloudRun deploy targetPath` | tcbr 2022-02-17 | A+B | 同上 + 构建服务权限 | 返回 BuildId/TaskId | ⚙️ 接口存在；本次未执行 |
| 7 | 从可信镜像部署 | `DeployType=image` + `ImageUrl` / `manageCloudRun deploy imageUrl` | tcbr 2022-02-17 | A+B | 同上 | 是 | ⚙️ 接口存在（官方示例用 nginx 镜像）；未执行 |
| 8 | 创建新版本 / 更新服务 | `UpdateCloudRunServer` | tcbr 2022-02-17 | A+B | `tcbr:UpdateCloudRunServer` | 返回 TaskId | ⚙️ 接口存在；未执行 |
| 9 | 查询构建进度 | `DescribeCloudRunBuildLog` / `getDeployLog` | tcbr / tcb | A+B | 映射待确认 | 轮询 | ⚙️ 工具可用；本次 PoC 未触发源码构建 |
| 10 | 查询部署/任务进度 | `DescribeServerManageTask` / `getManageTask`；`DescribeCloudRunDeployRecord` | tcbr 2022-02-17 | A+B | `tcb:DescribeServerManageTask`（页面确认） | 轮询 | ⚙️ 接口存在；未对写任务实测 |
| 11 | 查询运行状态 | `DescribeCloudRunServerDetail` / `queryCloudRun detail` | tcbr 2022-02-17 | A+B | 同 #4 | 否 | ✅ A 实测（Status=normal，版本 008） |
| 12 | 修改环境变量 / 扩缩容 | `UpdateCloudRunServer` Items / `manageCloudRun updateConfig` | tcbr 2022-02-17 | A+B | `tcbr:UpdateCloudRunServer` | 返回 TaskId | ⚙️ 接口/工具存在；未执行 |
| 13 | 启用/停用应用 | 无独立「启停」API；通过网关 `enableRoute/disableRoute` + 版本切换（MinNum=0 仅缩容不等于停用） | CloudBase 网关 | A+B | 网关写权限 | 否 | ⚙️ 网关工具存在；⚠️ 关键：缩容到 0 不等于停用，需切断全部入口（见 CB-08） |
| 14 | 管理访问入口 | `CreateHTTPServiceRoute` 等 / `manageGateway` + `queryGateway` | tcb 网关 | A+B | 网关写权限 | 否 | ✅ A 只读实测（列出 5 条路由）；写操作未执行 |
| 15 | 查询运行日志 | `DescribeCloudRunProcessLog` / `getProcessLog`；`SearchClsLog` | tcbr 2022-02-17 / tcb | A+B | `tcb:SearchClsLog`（页面确认） | 否 | ⚙️ 工具可用；本次未取日志正文 |
| 16 | 回滚历史版本 | `SubmitServerRollback` / `manageCloudRun traffic rollback` | tcbr 2022-02-17 | A+B | 映射待确认 | 任务 | ⚙️ 接口/工具存在；未执行（破坏性，需授权） |
| 17 | 删除服务 | `DeleteCloudRunServer` / `manageCloudRun delete` | tcbr 2022-02-17 | A+B | `tcbr:DeleteCloudRunServer` | 任务 | ⚙️ 接口/工具存在；禁止执行（破坏性） |
| 18 | 查询配额与用量 | `DescribeQuotaData` / `queryEnv usage`；`DescribeEnvAccountCircle` | tcb | A+B | `tcb:DescribeQuotaData` | 否 | ✅ A 实测（积分 40000/已用 22759.22） |
| 19 | 创建/变更环境、套餐 | `CreateEnv`/`ModifyEnv` / `manageEnv create/modifyPlan` | tcb | A+C | 计费权限 | — | ⚙️ 工具支持但需 confirm + 费用授权；本次禁止 |
| 20 | 自定义域名证书/备案 | 证书购买、ICP 备案 | SSL/域名产品 | C | 控制台 | — | ⛔ 无管理 API 覆盖完整流程；需人工 |

注1：`DescribeCloudRunEnvs` 经 callCloudApi 返回的 `Status=UNAVAILABLE`，但 `queryEnv info` 与 `DescribeEnvBaseInfo` 均返回 `normal`；`DescribeCloudRunServers` 也返回真实服务。判断为该接口在 tcbr 侧的状态字段与 tcb 环境状态口径不同，不影响管理 API 可用性。此差异记录在案，实装时以 `DescribeEnvBaseInfo` 为准。

## 3. CAM 权限说明

- CAM 页面 `https://cloud.tencent.com/document/product/598/98174` 明确给出的云开发权限简称为 `tcb`，可直接确认的有：`tcb:DescribeEnvs`、`tcb:DescribeServerManageTask`、`tcb:SearchClsLog`、`tcb:DescribeCloudBaseRunServers`、`tcb:CreateCloudBaseRunServer`、`tcb:DeleteCloudBaseRunServer`。
- 产品 1243/tcbr 的 API 文档本身**未在页面列出精确 CAM action 字符串**。基于命名惯例推测为 `tcbr:<Action>`，但**必须在 CAM 控制台/API Explorer 用目标子账号实测确认**后才能固化为最小权限策略。
- **本次不扩大任何权限**，未创建子账号、未修改策略。

## 4. 对 Next Platform 自动部署闭环的可行性判定

- **可行**：`CreateCloudRunServer` / `UpdateCloudRunServer` / `DescribeServerManageTask` / `SubmitServerRollback` / `DeleteCloudRunServer` 均为标准腾讯云 API 3.0，官方提供 Node.js/Python/Go 等 SDK（`tcbr/v20220217`）。Next Platform 的 Deployment Worker 可在服务端持最小权限 CAM 凭证调用，实现 Provider 抽象。
- **必备条件**：① 专用 Worker 身份（非普通业务应用）持有 tcbr 最小权限；② 独立测试环境授权；③ 费用批准；④ 镜像来自可信仓库（digest 不可变）；⑤ 任务持久化与幂等对账。
- **不可行 / 需人工**：新购/升级套餐、环境创建销毁审批、自定义域名证书与备案。
- **关键安全约束**：普通业务应用容器**不得**持有上述 CAM 凭证（AGENTS.md ADR-005）。SDK 调用必须只在平台专用执行层发生。

## 5. 未验证项（不得标记为 PASS）

- 任何写操作（创建/更新/删除/回滚/启停）的真实 API 调用与 RequestId。
- CAM 最小权限集的实际边界（哪个权限恰好够用）。
- 异步任务 `TaskId` 的完成判定与失败对账。
- 镜像 digest 部署支持（CB-03）。
- 从源码部署的构建产物身份与可信仓库校验。

以上均因「环境非空闲 + 费用未授权」BLOCKED，详见 cloudbase-environment-audit.md。

## 参考

- API 概览（876）：https://cloud.tencent.com/document/product/876/126824
- CreateCloudRunServer（1243）：https://cloud.tencent.com/document/api/1243/75712
- UpdateCloudRunServer（1243）：https://cloud.tencent.com/document/api/1243/75709
- CAM 云开发权限：https://cloud.tencent.com/document/product/598/98174
- CloudBase API Reference（callCloudApi 索引）：https://docs.cloudbase.net/ai/cloudbase-ai-toolkit/api-reference.md
- SDK Node.js tcbr：https://github.com/TencentCloud/tencentcloud-sdk-nodejs/blob/master/src/services/tcbr/v20220217/tcbr_client.ts
