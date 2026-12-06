# V0.3 / 0.1.0-alpha 产品阶段修订（优先于下方原规格）

本轮按注册接入优先交付可部署候选；未完成安全验收的 managed 云写操作及真实 Worker 启动禁用。采用 `np_catalog_v1` + `np_catalog_audit_v1` 的有限规模目录模型，不迁移旧集合。平台本地账号替代尚未验收的 CloudBase Auth，禁止宣称已支持跨应用 SSO。实际产品范围及遗留事项见 `docs/release-v0.1.0-alpha.md`。现有原型仅供后续技术开发，不作为生产部署入口。

---

# Next.js 统一应用管理平台
## 产品与技术开发规格书 V0.2（NoSQL First）

**状态：DEV-000.2 开发规格 / 真实云能力已验证部分以 Spike 报告为准**  
**日期：2026-12-04**  
**项目代号：Next Platform（暂定）**  
**生产部署目标：腾讯云 CloudBase（复用现有 `wzlf` NoSQL 环境）**  
**适用对象：产品负责人、架构开发者、AI Coding Agent、测试与运维人员**

> V0.2 架构调整：首期默认数据库改为 CloudBase 原生 NoSQL 文档型数据库，取消专用 PostgreSQL 环境采购作为 M1 门禁；保留 CloudBase First 与 Repository 抽象，PostgreSQLProvider 仅为未来可选扩展。所有 NoSQL 能力以真实环境测试为准，官方文档或 Mock 通过不能替代验收。DEV-000.1 的云托管部署与运行验收已通过；DEV-000.2 的真实能力证据见 `docs/spikes/nosql-environment-snapshot.md`、`nosql-capability-report.md`、`nosql-access-boundary-report.md`、`nosql-to-pgdoc-migration.md`，决策见 `docs/adr/0013-nosql-first-and-data-gateway.md`；V0.0.3-alpha 代码重新部署为版本 002，部署与运行复验见 `docs/spikes/cloudbase-deployment-report.md` 与 `cloudbase-runtime-report.md`。

## 01. 产品定义与范围

### 1.1 产品定位

Next Platform 是面向个人及小团队的 Next.js 应用生态管理平台，借鉴 Discuz 插件生命周期、统一会员和菜单扩展机制，实现标准应用的集中安装、配置、授权、运行、升级、卸载及数据保留。CloudBase 提供云端基础设施；平台负责应用契约、业务治理和开发者体验。不重建通用 PaaS，不将具体业务写入平台核心。

核心用户：平台管理员（安装及资源授权）、应用开发者（开发、验证、打包）、应用管理员（管理业务）、普通用户（访问获授权应用）。首期仅允许可信开发者发行应用，不提供任意第三方代码执行或公开应用市场。

### 1.2 目标与非目标

| 优先级 | 范围 | 交付定义 |
|---|---|---|
| P0 / V0.0 | CloudBase 技术验证 | 真实测试环境完成自动部署、访问隔离、认证、数据库隔离和恢复验证 |
| P0 / V0.1 | 平台核心与 Notes 样板应用 | 标准包安装、启停、配置、升级、保留数据卸载、审计、基础 SDK 和 CLI |
| P1 / V0.2 | 业务应用接入 | 帮助中心等独立应用逐步迁移；声明式菜单与门户扩展、资源观测 |
| P2 | 生态增强 | AI Gateway、跨应用搜索、消息事件、多环境/多实例、静态和函数应用、应用市场 |

V0.1 仅自动托管 container 类型的 Next.js 应用，并支持外部应用的入口登记；外部应用不自动部署或假设已接入统一登录。静态及函数类型只保留协议扩展方向，不实现安装器。不开发 Kubernetes、自管 Docker 守护进程、第三方在线源码构建、动态注入 React 代码、公开应用市场、商业计费、多租户运营。未验证的功能不得伪造状态或显示为可用。

### 1.3 核心验收场景

管理员在后台选择经过签名的 Notes 应用包 → 上传与校验 → 授权能力和资源 → 异步安装 → 门户出现入口 → 用户登录、创建笔记与附件 → 配置生效 → 停用后直链无法访问业务 → 恢复使用 → 升级并保留数据 → 卸载保留数据 → 重新安装并恢复历史数据。独立模式须能通过本地 Provider 运行同一业务代码。

## 02. 架构决策与技术选型

### 2.1 架构宪章（ADR）

| ID | 决策 | 约束 |
|---|---|---|
| ADR-001 | CloudBase First | 以真实 CloudBase 环境为验收目标；不假设有主机权限或 Docker Socket |
| ADR-002 | 应用独立运行 | 每个受托管应用独立服务、版本及资源；更新应用无需重建主站 |
| ADR-003 | 契约优先 | Manifest、SDK API、状态机和接口先于业务实现 |
| ADR-004 | 云端无状态 | 容器本地文件仅临时使用；状态外置 |
| ADR-005 | 控制面隔离 | 云管理凭证仅存在于专用执行层；普通应用无管理权限 |
| ADR-006 | 数据独立 | 应用业务数据、平台元数据、发行包和配置分别管理 |
| ADR-007 | 预构建发行 | CI 构建可信镜像，安装只做资源编排，不执行包内任意安装脚本 |
| ADR-008 | 可靠任务 | 任务持久化、可重试、可对账，禁止依赖 Web 请求长期执行 |
| ADR-009 | 明确停用语义 | 禁止业务访问、后台任务停止；实例数量为独立观测值 |
| ADR-010 | 可移植性 | 云端 Provider 与业务接口分离；独立模式需实际测试 |
| ADR-011 | 安全默认 | 默认拒绝授权，禁止跨应用数据读写，敏感操作留审计 |
| ADR-012 | 成本可控 | 安装前查配额，资源策略由管理员确认；未知价格不伪造 |
| ADR-013 | NoSQL First | 首期默认 CloudBase 原生 NoSQL；`np_` 命名空间；不采购/新建 PG 作为 M1 门禁；PGProvider 仅未来可选 |
| ADR-014 | Data Gateway 唯一数据入口 | 普通应用不持有数据库管理凭证；应用身份、集合授权、租户范围与审计全部经服务端网关 |

### 2.2 逻辑架构

```text
Browser / Portal / Admin
         │ HTTPS + Auth
         ▼
Platform Core (Next.js) ── Platform Data Gateway ── CloudBase NoSQL (np_*)
         │                  apps/releases/instances/jobs/audit/locks
         │ 事务写入任务（不对普通应用暴露管理员凭证）
         ▼
Deployment Worker / Cloud Function (CAM 最小权限)
         │ CloudBase management API / polling
         ├── CloudBase Run: app services / versions
         ├── HTTP Gateway / Custom domains
         ├── NoSQL collections / indexes / leases
         └── Object storage / trusted registry

App A / App B (independent Next.js containers)
         └── SDK: auth / database / storage / config
                   └── Scoped providers (CloudBase NoSQL / local)
                   └── 所有数据库请求必须经 Platform Data Gateway
```

核心服务不承担镜像构建；任务执行器可以采用云函数定时触发推进有界步骤，或经验证的独立 Worker 服务；不依赖常驻内存队列。首期选型需根据 V0.0 的时限、身份和网络测试确定。所有云端调用记录 RequestId（若返回）以及平台任务 ID，禁止记录密钥。

### 2.3 技术栈

| 层 | 基准 |
|---|---|
| Web | Next.js App Router、TypeScript strict、Node.js 受支持 LTS、pnpm lockfile |
| UI | Tailwind CSS、shadcn/ui、Lucide；应用 UI 可独立 |
| DB | CloudBase 原生 NoSQL 优先；`np_` 集合模型；Repository 抽象；PostgreSQLProvider 未来可选 |
| Auth | 优先 CloudBase Auth；跨域 SSO 方案需 PoC 决策；不得自造长期跨域 Token |
| Storage | CloudBase 云存储；发行包私有 Bucket；镜像使用经验证的可信镜像仓库 |
| Runtime | CloudBase Run；Next.js standalone 构建，运行监听 0.0.0.0 与配置 PORT |
| Management | CloudBase API / SDK 适配层、CAM 最小权限、CLS 或可用日志接口 |
| Test | Vitest、Playwright、JSON Schema 校验器、真实 CloudBase 集成测试 |
| Repo | pnpm workspace；必要时引入 Turborepo，首期不强制 |

版本不写死为未验证的最新版；V0.0 建立经过测试的 Node、Next.js、CloudBase SDK 版本锁及更新策略。Next.js standalone 必须复制 public 与 .next/static（或显式配置静态资源分发）；不得将敏感变量写入 NEXT_PUBLIC_* 或构建镜像层。多实例下禁用未验证的本地持久缓存，或采用共享缓存适配器。

## 03. CloudBase 前置验证与部署基线

### 3.1 环境和资源

V0.2 复用现有 `wzlf-d7g4e7sjb5570d346` NoSQL 环境；该环境 `RuntimeMode=nosql`、`RuntimeBackends.postgresql=false`，且承载 `xavier-lab-v3` 活跃业务。严禁修改既有 `xavier_cms_*` 集合与数据；平台仅使用 `np_` 命名空间。取消本轮专用 PostgreSQL 环境采购，PG 可行性调研仅作背景资料（见 `docs/spikes/pg-environment-feasibility.md`）。应用包不携带任何环境身份或秘密。

云托管服务/版本/实例分别对应平台的 Instance/部署记录/运行观测，平台 Release 与云版本并非一一等价（一次重试可产生多个部署记录）。优先独立子域名，网关路径模式延期至 Next.js basePath 构建与静态资源测试通过。DNS/证书准备如不能自动执行，必须显式呈现等待管理员操作状态。默认测试域名不能作为正式产品访问入口。

### 3.2 管理 API 映射（候选，非已验证）

参考腾讯云 CloudBase 产品 876 的云托管 API 文档；不要把独立云托管产品 1243 的同名 API 直接混用。实际请求域名、版本、参数、支持地域及授权资源范围以目标环境验证为准。

| 平台能力 | 候选云端接口/实现 | 必验行为 |
|---|---|---|
| 发现环境/配额 | DescribeCloudRunEnvs、DescribeEnvBaseInfo、控制台/可用配额 API | 目标环境与权限一致；未知配额需人工确认 |
| 创建服务 | CreateCloudRunServer | 创建独立服务并持久化云端 ID |
| 部署版本 | UpdateCloudRunServer 或目标环境支持的部署接口 | 从批准镜像部署，获取版本和任务 ID |
| 获取部署进展 | DescribeServerManageTask、DescribeCloudRunDeployRecord、DescribeVersionDetail | 区分 API 接受与实际就绪 |
| 回滚 | SubmitServerRollback | 旧版本仍可用且数据库兼容 |
| 卸载 | DeleteCloudRunServer | 仅删除本实例关联的计算服务，验证数据仍保留 |
| 日志 | SearchClsLog、DescribeCloudRunProcessLog | 权限、分页、脱敏、限流 |
| 域名及访问控制 | HTTP 网关 / 服务访问配置 | 验证默认域名和所有其他入口均不绕过停用及授权 |
| PG / Storage | 受控管理端 API、数据库角色、存储权限 | 不能向应用泄露高权限凭据；验证角色与 Bucket 隔离 |

禁止假设停止版本实例即永久停用：应用可能因请求重新扩容。停用必须切断或阻断所有业务入口，并使后台任务暂停；云资源无法停止时应明确标识“访问已禁用，计算仍可能计费”。应用内部的业务访问门控也要失效关闭；如无法保证隔离，不允许上线该托管应用。

### 3.3 关键技术 Spike（阻断开发/上线）

| ID | 验证 | 通过证据 / 失败决策 |
|---|---|---|
| CB-01 | Next.js SSR、Server Action、静态资源、健康检查 | 自定义测试域名访问记录；重启后业务数据仍存在 |
| CB-02 | 自动创建、部署、查询、删除服务 | API 请求与任务记录；重试不产生孤儿服务；失败则仅做外部应用登记，暂停自动安装 |
| CB-03 | 镜像来源与 digest | 证明可部署可信仓库指定不可变镜像；若只能 tag，使用受控不可变 tag 并验证镜像身份，否则阻断发布 |
| CB-04 | NoSQL 集合隔离与 Data Gateway | 实测多文档事务、唯一索引、租约锁、异常恢复、集合 `ADMINONLY`；匿名/无管理凭证客户端无法直连读取或写入 `np_*` 与 `xavier_cms_*`；失败则记录安全阻塞，不得上线自动数据访问 |
| CB-05 | CloudBase Auth 跨域统一登录 | 两个应用首次登录、复用身份、权限撤销、登出和会话到期记录；失败则评估成熟 OIDC IdP，不自行发明协议 |
| CB-06 | 云存储隔离 | A 用户/服务不能读写 B 私有对象；临时 URL 到期、上传限制验证；失败则使用服务端受控存储代理 |
| CB-07 | CAM 与运行时凭证 | 普通容器无法创建、删除或更新云资源；检查平台自动注入的环境变量和请求头；若无法限制，使用独立环境或禁止不可信包 |
| CB-08 | 停用、启用、默认域名 | 所有入口返回拒绝业务访问；启用后正常；停用期间后台任务不运行 |
| CB-09 | 任务中断与恢复 | 模拟 API 成功但写库失败、超时、Worker 重启；对账恢复且无重复资源 |
| CB-10 | 升级回滚及数据恢复 | 兼容迁移与失败回滚；破坏性迁移走维护窗口；实测备份恢复 |
| CB-11 | 大文件上传 | 使用对象存储直传，断点恢复、权限及大小限制；Web 请求不转发包体 |
| CB-12 | 成本与配额 | 记录实际资源规格、冷启动、请求时限、服务数/实例数、费用和账单口径 |

V0.0 交付必须包含环境信息（脱敏）、测试日志、请求 ID、实际资源规格、结果与 ADR 更新。所有 CB 项初始状态为 NOT_RUN。未完成不能标记为通过。DEV-000.2 中 CB-04 已按 NoSQL 口径真实执行，证据见 `docs/spikes/nosql-capability-report.md` 与 `docs/spikes/nosql-access-boundary-report.md`；原 PG 口径的 CB-04 不再作为 M1 门禁。

## 04. App Manifest Specification 1.0（草案）

### 4.1 发行包标准

拟定 `.npkg` 为 ZIP 容器（自定义扩展名）；首期采用轻量包，即描述文件 + 可信仓库的不可变镜像引用，不在 CloudBase 内导入任意 image.tar 或执行构建。发行物通过 CI 预构建。离线镜像包和源码包后续另行定义。

```text
notes-1.0.0.npkg
├── manifest.json
├── assets/icon.png          # 可选；平台安全解码后展示
├── migrations/001_init.sql  # DB 能力启用时按需存在
├── checksums.json          # 路径 -> SHA-256 hex（不含自身与签名）
├── signature.json          # keyId, algorithm, signature (base64)
└── CHANGELOG.md            # 可选
```

checksums.json 按 RFC 8785 JSON Canonicalization Scheme 生成规范字节并以 Ed25519 签名；签名绑定 manifest、迁移及所有有效负载。信任公钥由平台管理员配置，不能由包自身提供信任根。解包前限制压缩文件大小、文件数、解压总大小、路径深度；拒绝绝对路径、路径穿越、符号链接、重复项、大小写冲突和未声明内容；拒绝不支持的 schema 版本。初始策略建议包 20 MiB、解压 50 MiB、最多 200 文件（平台自行定义，可调整，不是 CloudBase 官方限额）。上线前需验签、镜像扫描、批准仓库及发行者校验。

### 4.2 Manifest 字段与语义

随附 `schemas/app-manifest.schema.json` 和 `examples/notes.manifest.json` 为拟议的机器可校验草案；与本节共同构成开发契约。Schema 只负责结构校验，语义校验由 CLI 和服务端实现。

| 字段 | 规则 |
|---|---|
| manifestVersion | 固定 1.0；破坏性协议变化升级主版本 |
| id | 反向域名标识，例如 com.xavier.notes；不可在升级中改变 |
| version | SemVer；正式 Release 发布后不可覆盖；同 ID/版本不同摘要拒绝 |
| compatibility | 声明平台与 SDK SemVer 范围，由 CLI 和平台统一校验 |
| runtime | container + nextjs + port + 健康路径 + stateless=true |
| artifact.image | 仓库路径@sha256:…；不允许 latest 或未批准仓库 |
| entrypoints | 前台/后台相对路径，禁止绝对 URL、协议、路径穿越 |
| capabilities | auth/database/storage/ai；区分 required / optional / none |
| database | V0.2 新增；`provider=cloudbase-nosql`、`schemaVersion`、集合声明逐项列出 `name/indexes`；`np_` 命名空间，禁止声明平台保留集合 |
| permissions | 应用内权限；平台以 appId 为命名空间，避免跨应用重名 |
| configuration | 通用配置声明；字段类型、默认值、是否秘密；秘密不得有默认值 |
| deployment | CloudBase 资源请求建议；管理员最终批准，适配器验证实际支持规格 |
| lifecycle | 迁移兼容策略、迁移路径、数据保留；无任意 shell hooks |

语义校验还应检查：minInstances ≤ maxInstances；权限引用存在；配置默认值与类型匹配；DB 为 none 时无迁移；DB 为 required 时必须声明 `database` 且 provider 只能是 `cloudbase-nosql`；集合名必须 `np_` 开头且不等于 `np_jobs/np_instances/np_locks/np_audit_logs`；每个集合至少一条索引；仅允许受支持的能力；包中迁移文件和校验表一致；健康路径不与私有业务数据混用。发布时 appId+version+packageDigest 唯一；所有具体环境值写入安装实例配置，而非发行包。

### 4.3 应用版本与实例

App（逻辑身份）→ Release（不可变包、镜像 digest、协议版本）→ Instance（环境、部署、域名、资源、授权、数据）。首期每个环境同一 App 最多一个 Instance；数据模型保留独立 ID，未来支持多实例。安装实例可有多个 Deployment 记录及 Migration 记录。数据集 ID 独立于运行服务，卸载后可继续存在；重新关联需核验同 appId、数据契约和所有者，不自动连接不相关数据集。

## 05. App Lifecycle Engine

### 5.1 任务模型

管理 API 仅提交任务，立即返回 202 + jobId。操作经 Platform Data Gateway 写入 CloudBase NoSQL `np_jobs`，同一事务写审计；Worker 按 lease 领取任务（事务锁/条件更新），每次仅处理有界步骤，持久化 checkpoint、重试次数、nextRunAt、云端资源 ID、RequestId。真实云资源操作必须在事务外执行。每个实例同时最多一个变更任务；同 idempotency key + 相同请求摘要返回原任务，不同摘要返回 409。外部云操作前写意图，异常后先查询实际资源、部署记录再决定重试；无法确定结果时 NEEDS_ATTENTION，禁止盲目创建/删除。使用指数退避加抖动，区分 429/5xx、权限错误及非法参数。租约超时允许恢复，不能假定 exactly-once。

| 状态维度 | 取值（首期） |
|---|---|
| desired_state | ENABLED / DISABLED / UNINSTALLED |
| observed_state | UNKNOWN / PROVISIONING / READY / DEGRADED / DISABLED / ABSENT |
| job.status | QUEUED / RUNNING / WAITING_PROVIDER / WAITING_INPUT / SUCCEEDED / FAILED / NEEDS_ATTENTION |
| deployment.status | PENDING / DEPLOYING / HEALTHY / FAILED / SUPERSEDED |

READY 表示最近就绪检查通过且访问开通；DISABLED 表示业务访问已阻断，不代表实例一定为零。UI 分开呈现期望、观测、版本和操作进展；过期观测标 UNKNOWN 并显示时间戳。

### 5.2 安装任务步骤

| 步骤 | 动作 | 成功条件 / 失败补偿 |
|---|---|---|
| 01 VALIDATE | 校验签名、协议、镜像和能力 | 不合格直接拒绝，无云端副作用 |
| 02 APPROVE | 管理员批准资源与能力、确认费用/配额 | 记录实际批准值及用户；未知规格等待输入 |
| 03 PROVISION | 创建受限 DB 角色、存储授权和数据集 | 记录资源归属；仅清理本任务新建且无业务数据的资源 |
| 04 MIGRATE | 执行签名 SQL 迁移 | 专用受限迁移角色、迁移锁、摘要与版本记录；失败停止部署 |
| 05 DEPLOY | 调用 Provider 创建服务和部署 | 持久化云端 ID，轮询实际状态；不开放业务流量 |
| 06 VERIFY | 健康检查、路由和授权检查 | 校验应用版本与 schema 兼容；失败不注册门户 |
| 07 ACTIVATE | 注册入口、授权、启用门控 | 探测实际可访问性；失败回到维护状态 |
| 08 COMPLETE | 更新 Release/Instance 状态及审计 | 全部步骤满足后才 SUCCEEDED |

`/api/health` 返回最少 `{status, appId, version}`；不泄露 DB URL、密钥、堆栈或用户信息。就绪检查应能检测必需依赖是否正常。监控探测不能无限唤醒低频应用；按云端状态及运维策略配置频率。

### 5.3 升级、回滚、卸载

升级前校验 appId、版本、权限差异、配置兼容及数据迁移计划；新增能力需重新批准。首期采用维护窗口升级，避免未验证的蓝绿流量策略：阻断写入/访问、备份、执行迁移、部署、健康检查、重新开放。迁移分 compatible / breaking 两类，兼容性声明不等于自动安全，需测试证明；迁移使用最小权限且仅对本应用对象操作。禁止发布自动执行任意 shell 的 hooks；SQL 也需可信发行者审核。

回滚仅当旧应用可读写当前 Schema 时允许切换程序版本。破坏性迁移必须人工选择修复或从明确备份恢复；恢复可能覆盖备份后的写入，须显示风险及备份时间。版本失败不得把旧版本无条件标为不可用。保留当前和至少一个已验证回滚发行物（具体保留天数结合成本配置）。

卸载默认保留业务库、文件和配置，撤销运行权限和入口，删除计算资源并记录数据集。永久删除数据独立操作，需二次确认、清单预览、权限与审计；不得误删平台或其他应用数据。存在未完成任务、活跃引用或未明确恢复策略时阻断危险操作。

### 5.4 Provider 接口（伪代码契约）

```ts
interface DeploymentProvider {
  discoverEnvironment(): Promise<EnvironmentInfo>;
  plan(input: DeploymentPlanInput): Promise<DeploymentPlan>;
  ensureService(input: ServiceIntent): Promise<CloudResourceRef>;
  deploy(input: DeployIntent): Promise<ProviderOperationRef>;
  inspect(ref: CloudResourceRef): Promise<ObservedState>;
  poll(op: ProviderOperationRef): Promise<OperationState>;
  setAccess(ref: CloudResourceRef, enabled: boolean): Promise<ProviderOperationRef>;
  rollback(input: RollbackIntent): Promise<ProviderOperationRef>;
  remove(ref: CloudResourceRef): Promise<ProviderOperationRef>;
  getLogs(input: LogQuery): Promise<LogPage>;
}
```

CloudBaseProvider 与 LocalMockProvider 首期实现。Mock 只用于测试，不得作为生产降级方案。所有方法返回可序列化 DTO，错误带 code、retryable、requestId（如有）；不返回含秘密的原始 SDK 响应。数据、存储、认证各自 Provider，不混入部署 Provider。

## 06. 数据模型、认证与安全

### 6.1 平台 NoSQL 集合模型（逻辑模型）

首期只落四类平台集合，均使用 `np_` 命名空间并设 `ADMINONLY`；业务应用数据集合由 Manifest 声明并由 Data Gateway 按租户范围代理。

| 集合 | 关键字段及约束 |
|---|---|
| `np_jobs` | `_id=jobId`，`jobId/jobId` 唯一索引，`idempotencyKey` 唯一索引，`instanceId/operation/status/desiredStatus/attempt/leaseOwner/leaseToken/leaseExpiresAt/payload/createdAt/updatedAt` |
| `np_instances` | `_id=instanceId`，`instanceId` 唯一索引，`appId/releaseId/desiredState/observedState/observedAt/serviceRef/datasetId` |
| `np_locks` | `_id=resourceId`，`owner/token/expiresAt/updatedAt`；租约过期或原 owner 可续期 |
| `np_audit_logs` | `_id=eventId`，`eventId` 唯一索引，`type/appId/jobId/actor/decision/reason/createdAt`；普通应用不可写 |

逻辑上仍需维护 apps / releases / datasets / config_values / capability_grants / app_grants / migrations 等元数据；V0.2 先以上述四集合承载生命周期关键路径，其余实体按同一 `np_` 规则扩展。所有时间 UTC，UI 本地化展示。业务数据及审计禁止随 Release 级联删除；实例级并发锁由 `np_locks` 与事务强制，不能只靠按钮禁用。

### 6.2 NoSQL 与文件隔离

首期不得向普通应用下发 CloudBase API Key、secretId/secretKey 或任何可管理数据库的管理凭证。所有集合设 `ADMINONLY`，普通应用只通过 Platform Data Gateway 访问：网关校验应用身份、集合授权、租户范围并写审计。实测无凭证直连 `GET/POST` 均被网关 401 拒绝（见越权报告）。若未来需要凭证化客户端直连，必须重新授权并按受限角色/API Key 做真实越权测试，不得仅依赖 `np_` 命名或前端规则。

附件按独立 Bucket 或验证过的前缀权限隔离；应用只能获取本实例作用域的对象标识和短时授权。私有文件下载前检查业务权限，上传限制类型/大小，禁止路径注入；不将真实医疗信息或生产用户数据写入测试日志、样板应用或模型调用。

### 6.3 用户认证与应用授权

统一身份优先使用 CloudBase Auth，跨独立域名的会话复用需 CB-05 验证，不能仅因同环境就认为自动 SSO。若采用 OIDC，使用成熟 IdP/SDK 和 Authorization Code + PKCE、state、nonce、严格 redirect URI，服务端校验 issuer、audience、签名、过期等。使用 host-only、HttpOnly、Secure Cookie，适当 SameSite 策略；不得把长效凭证放 URL/localStorage 或共享通配域 Cookie。CloudBase 原生流程须按官方验证接口实施，不假定其等于通用 OIDC Provider。

| 角色 | 权限 |
|---|---|
| platform.owner | 环境绑定、签名信任根、资源授权、敏感操作批准 |
| platform.admin | 安装、升级、启停、配置、查看本平台运维数据（按授权） |
| app.admin | 本应用内容与业务权限，不拥有平台部署权限 |
| app.user | 获授权应用的功能使用 |
| app.service | 当前实例专属机器身份，只访问获准公共服务 |

用户身份、应用访问权、业务动作权限、应用公共能力四者独立判断。每个服务端敏感请求检查授权，不能依赖门户菜单隐藏；权限撤销及登出传播的可接受时延在 PoC 实测并固化。外部应用只登记入口，不自动授予平台会话。所有控制面接口防 CSRF、请求体校验、速率限制、审计。

### 6.4 运行时安全与可观测

对云托管注入的凭证/headers 进行实测，严禁普通应用持有可管理其他云资源的身份；无法限制时按信任级别拆环境。秘密存储只通过服务端 secret reference，前端不回显原文，轮换可追踪。日志脱敏（Authorization、Cookie、连接串、个人信息）。监控记录部署成功率、安装耗时、失败阶段、应用可用性、资源用量和成本；指标来源与更新时间清晰。备份与恢复采用云端可用机制，实际 RPO/RTO 经恢复演练后确定，首期不承诺未测的 SLA。

## 07. Platform SDK / CLI / AI Coding Skill

### 7.1 SDK 首期模块

| 模块 | 接口职责 | 边界 |
|---|---|---|
| core | getRuntimeContext、appId、instanceId、版本 | 从受信运行环境获取，不信任浏览器传入 |
| auth | getCurrentUser、requirePermission | 服务端校验与授权；失败返回 401/403 |
| database | 经 Data Gateway 的受限 CRUD、事务、迁移工具 | 不暴露平台管理数据库或管理员凭证；迁移由执行器调度 |
| storage | upload、createDownloadUrl、delete | 仅当前实例命名空间；权限校验 |
| config | get、getSecret（server only） | 类型校验；配置修订号及刷新策略 |
| cli | init、validate、test、build、pack、inspect | 不绕过服务端校验；正式发布需要可信签名 |

SDK 采用 server-only 与 browser 分入口，应用通过 provider adapter 使用 CloudBase/Local 两种模式。Local 使用独立测试身份、PG 和本地测试存储；不伪装生产认证。平台模式读取实例注入的配置和受限身份。AI、事件和搜索仅定义扩展方向，不在 V0.1 提供虚假接口或假结果。

```ts
// 目标调用方式（不是已发布的 SDK）
const user = await auth.requirePermission('notes.write');
const db = await database.getConnection();
const limit = await config.get<number>('maxNotes');
const file = await storage.upload({ file, directory: 'attachments' });
```

所有返回值、错误类型、权限语义及输入限制应由 `packages/contracts` 提供。SDK SemVer 与 Manifest 协议分别演进；CI 使用真实兼容矩阵，不根据版本字符串假设兼容。

### 7.2 CLI 与发行流水线

拟定命令：`platform init notes` → `platform validate` → `platform test` → `platform build` → `platform pack` → `platform inspect notes-1.0.0.npkg`。`build` 在本地/CI 生成 standalone OCI 镜像并推送批准仓库，取得 digest；`pack` 使用真实 digest、校验和及签名，不将密钥打入包。正式 CI 使用受保护分支、锁依赖、测试和镜像扫描；签名密钥仅存在 CI/受控签名环境。工具未实现前，文档命令仅为契约。

### 7.3 AI Coding 开发规范

随附 AGENTS.md 可作为 AI Coding 项目级入口，后续封装成独立 Skill（SKILL.md + references + templates + schemas + scripts）。必须优先读取架构基线及 Schema；先实现真实最小链路，再开发 UI。生成代码后运行 lint/typecheck/unit/integration/e2e；不得自行变更 CloudBase 目标、放宽权限、凭空发明 API 或将 Mock 作为正式交付。新增协议字段需同时更新 Schema、类型、验证器、测试、文档和版本策略。

## 08. API 与前后台产品需求

### 8.1 管理 API（拟定 v1）

统一 `/api/platform/v1`，所有 ID 为平台内部 ID，不直接接受任意云资源 ID。错误结构 `{error:{code,message,requestId}}`，不泄漏内部堆栈；分页 `cursor/limit`，操作 ID 和状态查询统一；变更接口使用 Idempotency-Key（必要时 If-Match/配置 revision）。

| Method / path | 行为 |
|---|---|
| GET /apps | 应用目录，筛选及分页 |
| POST /uploads | 创建受限直传会话（对象存储） |
| POST /releases | 提交上传对象标识，校验并登记不可变发行版 |
| GET /releases/{id} | 查看 manifest、签名校验及兼容性结果 |
| POST /instances | 提交安装计划、授权与资源审批，返回 202 |
| GET /instances/{id} | 实际/期望状态、当前版本、资源与入口 |
| POST /instances/{id}/actions | enable/disable/upgrade/rollback/uninstall；返回 jobId |
| GET /jobs/{id} | 任务状态、当前步骤、失败原因、下一步建议 |
| GET /jobs/{id}/events | 脱敏任务事件分页 |
| GET/PATCH /instances/{id}/config | 类型化配置，秘密只显示已设置状态 |
| GET /instances/{id}/logs | 应用日志，受权限限制 |
| GET/POST /instances/{id}/grants | 应用权限与能力审批；新增敏感能力需专门授权 |
| GET /portal/apps | 当前用户可见且可访问的应用列表 |
| GET /audit | 审计日志（仅授权管理者） |

安装计划包含 releaseId、environmentKey、requestedResources、grantedCapabilities、域名意图与 planRevision；必须在执行前再次检查配额与授权，避免预览后环境变化。外部应用 URL 必须限制 http(s) 并经管理员批准；不自动访问任意内部网络 URL，防 SSRF。

### 8.2 管理后台 IA

| 页面 | 首期能力 |
|---|---|
| 概览 | 应用总数、可用/异常数量、近期任务、配额与费用入口 |
| 应用管理 | 搜索、状态、版本、入口、启停、安装、升级、卸载 |
| 应用安装向导 | 包上传→签名和权限→资源计划→确认→任务进度 |
| 应用详情 | 配置、能力授权、运行记录、版本、日志、数据保留信息 |
| 任务中心 | 进度、等待操作、错误码、可重试动作、云端请求 ID |
| 用户与权限 | 平台角色、应用授权、业务权限映射 |
| 环境设置 | 环境标识、区域、域名、资源策略、签名公钥（秘密仅引用） |
| 审计 | 操作人、时间、对象、结果、请求 ID |
| 开发者中心 | 规范、Schema、样板、SDK/CLI 使用入口；未实现显示明确状态 |

门户按授权展示已启用应用；公开应用可独立访问但仍受停用门控。首期只实现声明式导航，不执行外部 React 或 JS；门户组件、搜索 provider 后续采用结构化数据协议，隔离加载失败和权限。

## 09. 工程结构与开发顺序

```text
next-platform/
├── apps/platform-web/          # Next.js portal + admin + control API
├── apps/notes/                 # 真实样板应用
├── services/deployment-worker/ # 有界任务执行、云端对账；nosql-engine.mjs
├── packages/contracts/         # DTO / JSON Schema / validation
├── packages/gateway/           # Platform Data Gateway（身份/集合授权/审计）
├── packages/sdk/               # core/auth/database/storage/config
├── packages/providers/         # cloudbase-nosql + cloudbase-deployment + local adapters
├── packages/cli/               # validate/build/pack/inspect
├── packages/ui/                # 可选设计系统
├── infra/cloudbase/            # 环境部署说明及配置模板
├── migrations/platform/        # 平台元数据迁移
├── tests/{unit,integration,e2e,cloudbase}/
├── docs/{adr,protocol,runbooks,spikes}/
└── AGENTS.md
```

| 阶段 | 开发任务 | 退出标准 |
|---|---|---|
| M0 | CloudBase PoC；确定 API、身份、数据、网络、费用 | CB-01~12 有证据结论；DEV-000.1 已通过部署/运行，DEV-000.2 已完成 NoSQL 能力证据 |
| M1 | contracts、NoSQL 集合/索引、Data Gateway、任务引擎、审计 | Manifest 正负样例校验，`np_` 集合与越权阻断真实测试通过 |
| M2 | Worker、云端 Provider、任务锁及恢复、部署链路 | 真实环境安装/启停/卸载，故障注入无重复资源 |
| M3 | SDK + Notes + CLI 发行 | 独立运行与托管运行；CRUD、附件、配置、授权通过 |
| M4 | 升级与数据恢复、后台和门户完整链路 | 维护窗口升级、回滚/恢复演练、操作审计 |
| M5 | 安全、成本、生产部署 Runbook | 全部 P0 验收通过，备份、DNS、权限、预算明确，才发布 V0.1 |

开发顺序以依赖和验收结果为准，不给出未评估的工期。先提交 PoC 和测试记录，再批准全面开发。禁止将真实部署密钥提交到 Git。CI 必须验证格式、类型、单测、Schema fixtures、安全扫描；真实云测试需单独凭证与环境，结束后清理测试资源并确认费用。

## 10. 验收矩阵与发布门禁

| ID | 场景 | 通过标准 |
|---|---|---|
| AT-01 | 包签名/完整性 | 篡改文件、错误签名、未知发行者、非法路径全部拒绝 |
| AT-02 | 协议兼容 | 无效字段、版本冲突、不支持 capability、资源超配额被拒绝或等待审批 |
| AT-03 | 重复安装 | 同请求幂等返回同任务；并发变更互斥；不存在重复服务 |
| AT-04 | 自动安装 | 真实云服务完成部署、健康检查和入口开通；非仅 API 返回成功 |
| AT-05 | 认证与授权 | 未登录/未授权请求被拒；两应用账号复用实测通过；权限撤销与会话到期可验证 |
| AT-06 | 数据隔离 | A 无法查询/修改 B 及平台数据；附件跨应用读写失败 |
| AT-07 | 配置 | 合法配置保存且应用读取正确；非法字段拒绝；秘密不出现在 UI/log |
| AT-08 | 停用/启用 | 所有直链不允许业务访问；后台任务暂停；启用后恢复 |
| AT-09 | 异常恢复 | Worker 中断/网络超时/云调用成功后写库失败，恢复对账正确 |
| AT-10 | 版本更新 | 数据保留、迁移记录一致、需要新增权限时重新审批 |
| AT-11 | 回滚/恢复 | 兼容迁移可回滚；破坏性迁移不盲目回滚；完成一次真实恢复演练 |
| AT-12 | 卸载/重装 | 默认数据保留；重装关联原 dataset；永久删除有独立审批 |
| AT-13 | 本地独立模式 | 不访问 CloudBase 管理 API 即可完成 Notes 基本功能 |
| AT-14 | 安全与日志 | 普通应用无法管理云资源，日志无秘密，审计覆盖敏感操作 |
| AT-15 | 成本与配额 | 记录真实用量、冷启动、实例和费用；未知费用不显示确定数值 |
| AT-16 | 发布与回收 | DNS/HTTPS/备份/回滚 Runbook 完整；测试资源清理可验证 |

初始状态全部 NOT_RUN；测试记录必须含预期、实际、环境、证据、执行时间及结果。P0 失败则阻断发行。没有实际云环境时只能交付本地开发与 Mock 结果，不能宣称 CloudBase 自动安装已完成。实际性能阈值在 M0 根据冷启动和业务需求确认，不编造指标。

## 11. 成本与运营策略

首期保持一个平台服务及少量测试/业务服务。云托管按量计算成本不等于云开发环境套餐费用；检查环境套餐、CPU/内存、实例时长、网关/流量、PG、存储、日志、镜像仓库、构建及 AI 等独立账单项。管理员设最大应用数、最大实例数和资源审批阈值，安装前校验，超限拒绝或等待人工批准；云平台实际计费以账单为准。

估算公式：月成本 = 环境固定费用 + Σ(实际 CPU 计费量×单价 + 内存计费量×单价) + 数据库/存储/流量/日志/镜像等实际收费项。不得将未确认的单价和套餐额度写死。最低实例设为 0 只是候选策略，需验证目标服务支持、冷启动以及定时任务的影响；生产核心服务可按响应需求设为 1。不得让探活频率无意中维持实例常驻。资源预算告警不能等同于云端硬性限额；费用停机策略需管理员明确批准。

## 12. 风险、待决策项及首个任务

| 风险/待决策 | 状态 | 处理 |
|---|---|---|
| CloudBase 环境类型、地域、套餐及预算 | 待提供 | M0 读取真实资源并记录 |
| 自动镜像部署、网关和资源限制 | 待验证 | CB-02/03/08/12；失败不得承诺一键安装 |
| NoSQL 越权边界与 CloudBase 运行时凭证 | 部分验证 | CB-04/07；匿名直连已阻断；凭证化客户端越权需另行授权补测；普通应用永不持有管理凭证 |
| CloudBase Auth 跨域 SSO | 待验证 | CB-05；成熟 OIDC 备选 |
| 备份恢复能力与数据库迁移 | 待验证 | CB-10；不承诺无损回滚 |
| 包签名与镜像仓库方案 | 拟定 | Ed25519/JCS、不可变 digest，V0.0 核验实际发布路径 |
| Notes 样板、项目代号与 UI 细节 | 拟定 | 作为最小验证场景，可在不改变契约前提下调整 |

**已完成 DEV-000.1 / DEV-000.2。** DEV-000.1 完成真实云托管部署与运行验收；DEV-000.2 完成 NoSQL First 改造：真实集合/索引、事务、幂等、租约、异常恢复、越权边界证据，以及 `CloudBaseNoSQLProvider` / `PlatformDataGateway` / `NoSQLDeploymentEngine` 实现与单测。当前交付为 V0.0.3-alpha。下一任务应聚焦 M1 剩余实体、SDK/CLI 与样板应用接入，不得把未测能力标记为通过。

## 13. 官方技术参考

以下资料于 2026-12-04 检索，说明候选能力；不替代目标环境实测。后续实现时需复核接口版本、权限和配额。

- Next.js standalone 输出：https://nextjs.org/docs/app/api-reference/config/next-config-js/output
- Next.js 自托管：https://nextjs.org/docs/app/guides/self-hosting
- CloudBase 云托管 API 概览（产品 876）：https://cloud.tencent.com/document/product/876/126824
- CloudBase 部署方式：https://docs.cloudbase.net/run/deploy/deploy/introduce
- CloudBase 服务开发说明：https://docs.cloudbase.net/run/develop/developing-guide
- CloudBase 使用限制：https://docs.cloudbase.net/run/limitation
- CloudBase PG 模式：https://docs.cloudbase.net/quick-start/pg-overview
- CloudBase PG 连接：https://docs.cloudbase.net/database/postgresql/connecting-to-postgresql
- CloudBase PG 授权模型：https://docs.cloudbase.net/database/postgresql/authorization-model
- CloudBase 身份认证：https://docs.cloudbase.net/authentication-v2/auth/introduce
- CloudBase HTTP 网关：https://docs.cloudbase.net/service/introduce
- CloudBase 自定义域名：https://docs.cloudbase.net/run/deploy/networking/custom-domains
- 腾讯云 CAM 云开发权限：https://cloud.tencent.com/document/product/598/98174

---

版本记录：V0.1（2026-12-04）首次编制；CloudBase First 基线，三大核心机制、PoC 门禁与开发验收。文档版本不等于平台发布版本，Manifest 1.0 为草案协议号。

## 0.2.0-alpha ADR
本阶段采用人工网关配置、平台记录与人工验收；业务应用子路径构建，契约唯一实现。见 docs/ecosystem-v1.md。
