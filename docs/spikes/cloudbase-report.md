# DEV-000 · CloudBase 技术验证报告 V0.0.1-alpha

日期：2026-12-04（UTC） | 结论：**M0 阻塞，未获得真实云环境及预算授权；本地子任务部分完成。**

## 实际完成

- 沿用 V0.1 原始开发文档、Manifest JSON Schema、Notes 示例，无协议字段变更。
- 搭建 pnpm workspace 骨架、Next.js App Router 技术验证页（SSR 请求 ID、静态图标、Server Action 回显、健康接口）源码与 standalone Dockerfile。直接依赖版本固定为候选值，未生成 pnpm-lock.yaml。
- JSON Schema 校验采用当前环境已安装的 Python jsonschema；补充缩放、迁移与镜像来源的语义校验模块。正式 CLI、SemVer 兼容判断、包签名及完整安装包校验尚未实现。
- LocalMockProvider + 单进程文件存储的本地任务执行器。模拟安装/启停/卸载/重装、幂等冲突、任务互斥、中断后对账；不支持真实事务锁、多 Worker、升级、回滚、业务数据存储或人工解除 NEEDS_ATTENTION。
- CloudBase 只读环境发现适配器：通过本地 TCCLI 调用已查证的 `tcb DescribeEnvs`（2018-06-08，指定 EnvId）；无云端变更接口。测试只覆盖模拟 CLI 返回及失败处理。
- Next.js HTTP smoke 脚本、真实云验证手册、日志留档。

## 测试结果

| 测试 | 实际 | 证据 |
|---|---|---|
| Node.js 本地自动测试 | PASS 19/19 | local-node-tests.txt |
| Python Draft 2020-12 Schema 校验 | PASS 12/12（10 个非法输入、Schema 自检、合法示例） | local-schema-tests.txt |
| LocalMock 生命周期演练 | PASS（5 次操作、相同模拟数据集 ID） | local-demo.txt |
| MJS 语法检查 | PASS | `find . -name '*.mjs' -print0 \| xargs -0 -n1 node --check` |
| TS/TSX 转译语法检查 | PASS 5 文件；TypeScript 5.8.3 | source-syntax.txt |
| 真实 Node loopback 健康接口测试 | PASS；包含在 19 项测试中；复用健康响应模块，不是 Next.js server | local-node-tests.txt |
| npm registry 访问 | FAIL EAI_AGAIN | npm-registry.txt |
| pnpm 安装、锁文件、Next.js typecheck/build、浏览器测试、Docker 构建 | NOT_RUN | 当前环境无依赖、pnpm、Docker；npm DNS 失败 |
| CloudBase 只读发现 | NOT_RUN（缺少环境 ID / profile） | cloud-discovery.txt |
| CloudBase 写操作 | NOT_RUN；未实现、未授权 | 无 RequestId，未创建收费资源 |

环境：Node 22.16.0，npm 10.9.2，Python jsonschema 4.26.0；全局 TypeScript 5.8.3。工程候选 Next 16.5.0（官方发行页确认），React/React DOM 19.3.1（候选）与 TypeScript 5.9.3，未完成 npm 依赖解析及安全审查，不能视为测试通过的版本锁。

## CB-01 ~ CB-12 真实云验收

| ID | 状态 | 缺失证据 / 下一步 |
|---|---|---|
| CB-01 SSR/Server Actions/静态资源 | NOT_RUN | 真实 Next 构建、云托管、测试域名、重启持久性 |
| CB-02 自动创建部署查询删除 | NOT_RUN | 环境权限、产品 API 归属、真实请求 ID、资源对账 |
| CB-03 不可变镜像 | NOT_RUN | 目标仓库与 digest 部署支持 |
| CB-04 PG 权限隔离 | NOT_RUN | A/B/平台角色、Schema、连接与跨访问失败证据 |
| CB-05 统一登录 | NOT_RUN | 两个真实应用会话、撤权、登出 |
| CB-06 存储隔离 | NOT_RUN | A/B 存储权限及短时授权实测 |
| CB-07 CAM/注入凭证 | NOT_RUN | 普通应用云管理权限被拒绝 |
| CB-08 停用/启用 | NOT_RUN | 所有实际业务入口和后台任务阻断；Mock access 字段不是云端证据 |
| CB-09 任务中断恢复 | NOT_RUN | 本地模拟通过；真实数据库事务、云操作重试与对账待测 |
| CB-10 升级回滚与数据恢复 | NOT_RUN | 真实备份、迁移及恢复 |
| CB-11 大文件直传 | NOT_RUN | 实际存储上传、续传、授权 |
| CB-12 成本配额 | NOT_RUN | 目标环境规格、实际冷启动、用量与账单 |

## 发现与决策

- CloudBase 官方 Next.js 部署指南采用 standalone + 云托管。项目按独立应用结构准备镜像；Next.js 16.5 的实际兼容性需要验证，指南明确示例为 14/15。未假定 16.5 已通过云端兼容。
- 产品 876 的 API 概览中 DescribeCloudRunServers 链接跳转到产品 1243 的文档。目标环境支持的接口归属、域名、参数与 CAM 授权必须先核实。**暂不开发具有真实写权限的 CloudBase DeploymentProvider**；仅实施明确属于 876 的只读 DescribeEnvs 探针。
- 使用 Node 内置测试框架和 Python JSON Schema 作为当前离线测试工具，暂替原计划 Vitest 等依赖。未更改生产技术目标；后续联网后恢复标准 Node 工具链并锁定依赖。
- M0 不做正式管理后台、SDK、包发行、业务 Notes、真实认证及云数据库迁移。工程中的本地 Provider 不是正式托管层。
- 需用户提供测试环境 ID、地域、环境模式、套餐/预算以及在本地受控配置的最小权限身份；不要求在聊天中发送密钥。确认后先只读发现，按独立审批计划测试创建资源。

## 参考

- https://github.com/vercel/next.js/releases/tag/v16.5.0
- https://docs.cloudbase.net/recipes/deploy-nextjs-to-cloudbase-run
- https://cloud.tencent.com/document/product/876/126824
- https://cloud.tencent.com/document/api/876/34820
- https://cloud.tencent.com/document/api/1243/75710
- https://cloud.tencent.com/document/product/440/129328
